import { createHash } from "node:crypto"
import { createServer } from "node:http"
import { setTimeout as delay } from "node:timers/promises"
import type { Link } from "@medusajs/framework/modules-sdk"
import type { MedusaContainer } from "@medusajs/framework/types"
import { ContainerRegistrationKeys, Modules, ModulesSdkUtils, ProductStatus } from "@medusajs/framework/utils"
import { medusaIntegrationTestRunner } from "@medusajs/test-utils"
import { createProductsWorkflow, updateProductsWorkflow, updateProductVariantsWorkflow } from "@medusajs/medusa/core-flows"
import { externalId, initialHandle } from "../../src/integrations/lrk-catalog/projection"
import type { LrkListing } from "../../src/integrations/lrk-catalog/source"
import { importVlblPilot } from "../../src/integrations/lrk-catalog/vlbl-pilot"
import importVlbl from "../../src/scripts/import-lrk-vlbl-pilot"
import seedStore from "../../src/scripts/seed"
import { SITE_SETTING_MODULE } from "../../src/modules/site-setting"
import type SiteSettingModuleService from "../../src/modules/site-setting/service"

jest.setTimeout(180_000)

type Pg = ReturnType<typeof ModulesSdkUtils.createPgConnection>
const listingId = "synthetic-vlbl-pilot"
const sha = (text: string) => createHash("sha256").update(text).digest("hex")
const groups = [
  ["Bărbați", ["XS", "S", "M", "L", "XL", "XXL", "3XL"]],
  ["Femei", ["XS", "S", "M", "L", "XL", "XXL"]],
  ["Copii", ["4", "6", "8", "10", "12"]],
] as const
const listing: LrkListing = {
  id: listingId, title: "Tricou VLBL", published: true, type: "design",
  variants: groups.flatMap(([gender, sizes]) => sizes.flatMap(size =>
    ["Alb", "Negru"].map(color => {
      const code = [gender, size, color].join("-")
      return {
        id: sha(code), productId: code, code, model: "Tricou", gender, size, color,
        material: "Bumbac", personalizationFields: [], contentVersion: sha("public-" + code),
      }
    })
  )),
}
const manifest = JSON.stringify(listing)
const otherListing = { ...listing, id: "another-published-lrk-listing", title: "Alt produs LRK" }
const replaceFirst = (values: Partial<LrkListing["variants"][number]>) => ({
  ...listing, variants: [{ ...listing.variants[0], ...values }, ...listing.variants.slice(1)],
})

async function databaseSnapshot(pg: Pg) {
  const { rows } = await pg.raw<{ rows: { tablename: string }[] }>(`
    SELECT tablename FROM pg_tables WHERE schemaname = current_schema()
    AND tablename ~ '^(product|price|image|site_setting|fulfillment_shipping_profile|sales_channel)'
    ORDER BY tablename
  `)
  return Object.fromEntries(await Promise.all(rows.map(async ({ tablename }) => [
    tablename, (await pg.raw("SELECT to_jsonb(t) AS row FROM ?? AS t ORDER BY to_jsonb(t)::text", [tablename])).rows,
  ])))
}

async function waitForCatalogGuard(pg: Pg) {
  for (let attempt = 0; attempt < 60; attempt++) {
    const { rows } = await pg.raw(`
      SELECT 1 FROM pg_locks WHERE relation = 'product'::regclass
      AND mode = 'ShareRowExclusiveLock' AND NOT granted
    `)
    if (rows.length) return
    await delay(25)
  }
  throw new Error("The import did not wait for the concurrent PostgreSQL transaction.")
}

async function withMockLrk(test: (useListing: (row?: LrkListing) => void, requests: object[]) => Promise<void>) {
  const token = "synthetic-token-for-vlbl-tests-only-0000"
  const requests: object[] = []
  let active: LrkListing | undefined = listing
  const server = createServer((request, response) => {
    requests.push({ ifNoneMatch: request.headers["if-none-match"] })
    if (request.url !== "/website-integration/v1/catalog" ||
      request.headers.authorization !== `Bearer ${token}`) {
      response.writeHead(401).end()
      return
    }
    response.writeHead(200, { "Content-Type": "application/json", ETag: '"simulated-revision"' })
      .end(JSON.stringify({ revision: "synthetic", listings: active ? [otherListing, active] : [otherListing] }))
  })
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve))
  const endpoint = server.address()
  if (!endpoint || typeof endpoint === "string") throw new Error("Missing mock LRK address.")
  const env = {
    LRK_MANAGEMENT_URL: `http://127.0.0.1:${endpoint.port}`,
    LRK_WEBSITE_INTEGRATION_TOKEN: token,
    LRK_CATALOG_AUTO_SYNC: "false",
  }
  const saved = Object.fromEntries(Object.keys(env).map(key => [key, process.env[key]]))
  Object.assign(process.env, env)
  try {
    await test(row => { active = row }, requests)
  } finally {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
    await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()))
  }
}

async function setup(container: MedusaContainer) {
  await seedStore({ container, args: [] })
  const db = container.resolve<Pg>(ContainerRegistrationKeys.PG_CONNECTION)
  const products = container.resolve(Modules.PRODUCT)
  const settings = container.resolve<SiteSettingModuleService>(SITE_SETTING_MODULE)
  await settings.createSiteSettings({ key: "lrk_catalog_etag_v1", value: "unrelated-checkpoint" })
  return { db, products }
}

medusaIntegrationTestRunner({
  inApp: true,
  testSuite: ({ getContainer, api }) => {
    it("refuses bad manifests and exports without altering any scoped database rows", async () => {
      const container = getContainer()
      const { db } = await setup(container)
      const before = await databaseSnapshot(db)
      await withMockLrk(async (select, requests) => {
        for (const args of [[], [listingId], ["", "approved.json"], [listingId, "approved.json", "extra"]]) {
          await expect(importVlbl({ container, args })).rejects.toThrow("Use import-lrk-vlbl-pilot")
        }
        await expect(importVlblPilot(container, "wrong-id", manifest)).rejects.toThrow("approved manifest")
        await expect(importVlblPilot(container, listingId, "{")).rejects.toThrow("valid JSON")
        await expect(importVlblPilot(container, listingId, JSON.stringify(replaceFirst({ gender: "Copii" }))))
          .rejects.toThrow("unique variants")
        process.env.LRK_CATALOG_AUTO_SYNC = "true"
        await expect(importVlblPilot(container, listingId, manifest)).rejects.toThrow("Disable automatic")
        process.env.LRK_CATALOG_AUTO_SYNC = "false"
        expect(requests).toHaveLength(0)

        const refusals = [
          undefined, { ...listing, published: false, variants: [] },
          { ...listing, title: "Un alt tricou" }, { ...listing, title: " Tricou VLBL " },
          { ...listing, variants: listing.variants.slice(1) },
          { ...listing, variants: [...listing.variants, { ...listing.variants[0], id: sha("new-variant") }] },
          replaceFirst({ id: sha("replacement-at-36") }), replaceFirst({ code: "changed" }),
          replaceFirst({ contentVersion: sha("changed") }), replaceFirst({ size: "changed" }),
          replaceFirst({ productId: "different-source-id" }),
        ]
        for (const row of refusals) {
          select(row)
          await expect(importVlblPilot(container, listingId, manifest)).rejects.toThrow("differs")
          expect(await databaseSnapshot(db)).toEqual(before)
        }
        expect(requests).toEqual(refusals.map(() => ({ ifNoneMatch: undefined })))
      })
    })

    it("rechecks committed admin writes and refuses ambiguous, colliding or non-draft products", async () => {
      const container = getContainer()
      const { db, products } = await setup(container)
      const before = await databaseSnapshot(db)
      await withMockLrk(async () => {
        const admin = await db.transaction()
        try {
          await admin("product").insert({ id: "test_admin_race", title: "Tricou VLBL", handle: "admin-race" })
          const running = expect(importVlblPilot(container, listingId, manifest)).rejects.toThrow("collides")
          await waitForCatalogGuard(db)
          await admin.commit()
          await running
        } finally {
          if (!admin.isCompleted()) await admin.rollback()
        }
        expect(await db("product").select("id").where({ external_id: externalId(listingId) })).toEqual([])
        await db("product").where({ id: "test_admin_race" }).delete()
        expect(await databaseSnapshot(db)).toEqual(before)

        const valid = { title: listing.title, external_id: externalId(listingId) }
        const published = await products.createProducts({ ...valid, handle: "test-vlbl-published", status: ProductStatus.PUBLISHED })
        let unchanged = await databaseSnapshot(db)
        await expect(importVlblPilot(container, listingId, manifest)).rejects.toThrow("not a Draft")
        expect(await databaseSnapshot(db)).toEqual(unchanged)
        await products.updateProducts(published.id, { status: ProductStatus.PROPOSED })
        unchanged = await databaseSnapshot(db)
        await expect(importVlblPilot(container, listingId, manifest)).rejects.toThrow("not a Draft")
        expect(await databaseSnapshot(db)).toEqual(unchanged)
        await products.updateProducts(published.id, { status: ProductStatus.DRAFT })
        unchanged = await databaseSnapshot(db)
        await expect(importVlblPilot(container, listingId, manifest)).rejects.toThrow("different LRK variants")
        expect(await databaseSnapshot(db)).toEqual(unchanged)
        await products.createProducts({ ...valid, handle: "test-vlbl-second-id" })
        unchanged = await databaseSnapshot(db)
        await expect(importVlblPilot(container, listingId, manifest)).rejects.toThrow("ambiguous")
        expect(await databaseSnapshot(db)).toEqual(unchanged)
        await products.deleteProducts([published.id, ...(await products.listProducts({ handle: "test-vlbl-second-id" })).map(row => row.id)])
        await products.createProducts({ title: "Unrelated handle owner", handle: initialHandle(listingId) })
        unchanged = await databaseSnapshot(db)
        await expect(importVlblPilot(container, listingId, manifest)).rejects.toThrow("collides")
        expect(await databaseSnapshot(db)).toEqual(unchanged)
      })
    })

    it("rolls back a late failure and imports exactly one invisible draft, with write-free retries", async () => {
      const container = getContainer()
      const { db, products } = await setup(container)
      const link = container.resolve<Link>(ContainerRegistrationKeys.LINK)
      const query = container.resolve(ContainerRegistrationKeys.QUERY)
      const { data: [store] } = await query.graph({ entity: "store", fields: ["default_sales_channel_id"] })
      const channelId = store.default_sales_channel_id
      if (!channelId) throw new Error("Missing synthetic default sales channel.")
      const { result: [unrelated] } = await createProductsWorkflow(container).run({ input: { products: [{
        title: "Produs existent", description: "Păstrează", status: ProductStatus.PUBLISHED,
        images: [{ url: "https://example.test/unrelated.jpg" }],
        sales_channels: [{ id: channelId }],
        options: [{ title: "Mărime", values: ["Unică"] }],
        variants: [{ title: "Unică", options: { "Mărime": "Unică" },
          prices: [{ currency_code: "ron", amount: 65 }] }],
      }] } })
      const before = await databaseSnapshot(db)
      await withMockLrk(async (select, requests) => {
        // Force failure only after Medusa created the product, its variants, the price sets, and a link.
        const create = link.create.bind(link)
        const spy = jest.spyOn(link, "create").mockImplementation(async (definitions, context) => {
          const result = await create(definitions, context)
          if (Array.isArray(definitions) && definitions.length === 36) throw new Error("synthetic last-link failure")
          return result
        })
        try {
          await expect(importVlblPilot(container, listingId, manifest)).rejects.toThrow("synthetic last-link failure")
        } finally {
          spy.mockRestore()
        }
        expect(await databaseSnapshot(db)).toEqual(before)

        // Only the pinned listing is used, even with another approved listing in the response.
        select({ ...listing, variants: [...listing.variants].reverse() })
        const results = await Promise.all([
          importVlblPilot(container, listingId, manifest), importVlblPilot(container, listingId, manifest),
        ])
        const [created, verified] = results.sort((a, b) => a.outcome.localeCompare(b.outcome))
        expect(created).toMatchObject({ outcome: "created", status: ProductStatus.DRAFT, variants: 36, manifestSha256: sha(manifest) })
        expect(verified).toEqual({ ...created, outcome: "verified" })
        expect(requests).toHaveLength(3)

        const { id } = created
        const [saved] = await products.listProducts({ external_id: externalId(listingId) }, { relations: ["variants"] })
        expect(saved).toMatchObject({ id, status: ProductStatus.DRAFT, title: listing.title })
        expect(saved.variants).toHaveLength(36)
        expect(saved.variants.map(row => row.metadata?.lrk_catalog)).toEqual(expect.arrayContaining(listing.variants.map(row => ({
          variant_id: row.id, content_version: row.contentVersion, code: row.code, personalization_fields: [],
        }))))
        expect(saved.variants.every(row => !row.manage_inventory)).toBe(true)
        expect(await products.listProducts({ external_id: externalId(otherListing.id) })).toEqual([])
        const afterImport = await databaseSnapshot(db)
        const unrelatedRow = ({ row }: { row: { id: string } }) => row.id === unrelated.id
        expect(afterImport.product.filter(unrelatedRow)).toEqual(before.product.filter(unrelatedRow))
        expect(afterImport.image).toEqual(before.image)
        expect(afterImport.price).toEqual(before.price)
        expect(afterImport.site_setting).toEqual(before.site_setting)
        expect(await importVlblPilot(container, listingId, manifest)).toEqual(verified)
        expect(await databaseSnapshot(db)).toEqual(afterImport)

        const { data: [actual] } = await query.graph({
          entity: "product",
          fields: ["id", "sales_channels.id", "shipping_profile.id", "variants.price_set.id", "variants.price_set.prices.id"],
          filters: { id },
        })
        expect(actual.sales_channels?.map(channel => channel?.id)).toEqual([channelId])
        expect(actual.shipping_profile?.id).toBeTruthy()
        expect(actual.variants).toHaveLength(36)
        expect(new Set(actual.variants.map(row => row.price_set?.id)).size).toBe(36)
        expect(actual.variants.every(row => row.price_set?.prices.length === 0)).toBe(true)
        const [key] = await container.resolve(Modules.API_KEY).listApiKeys({ type: "publishable" })
        const visible = await api.get("/store/products", { headers: { "x-publishable-api-key": key.token } })
        expect(visible.data.products.map(product => product.id)).toEqual([unrelated.id])

        const image = "https://example.test/medusa-owned.jpg"
        await updateProductsWorkflow(container).run({ input: { products: [{
          id, description: "Text editorial Medusa", images: [{ url: image }],
        }] } })
        const priced = saved.variants[0]
        await updateProductVariantsWorkflow(container).run({ input: { product_variants: [{
          id: priced.id, prices: [{ currency_code: "ron", amount: 79.9 }],
          metadata: { ...priced.metadata, image_urls: [image] },
        }] } })
        const edited = await databaseSnapshot(db)
        expect(edited.site_setting).toEqual(before.site_setting)
        expect(await importVlblPilot(container, listingId, manifest)).toEqual(verified)
        expect(await databaseSnapshot(db)).toEqual(edited)
      })
    })
  },
})
