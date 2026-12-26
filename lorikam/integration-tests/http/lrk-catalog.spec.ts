import { createHash } from "node:crypto"
import { createServer } from "node:http"
import { medusaIntegrationTestRunner } from "@medusajs/test-utils"
import { ContainerRegistrationKeys, Modules, ProductStatus } from "@medusajs/framework/utils"
import { updateProductsWorkflow, updateProductVariantsWorkflow } from "@medusajs/medusa/core-flows"
import { syncLrkCatalog } from "../../src/integrations/lrk-catalog/sync"
import { externalId } from "../../src/integrations/lrk-catalog/projection"
import type { LrkListing } from "../../src/integrations/lrk-catalog/source"
import seedStore from "../../src/scripts/seed"

jest.setTimeout(180_000)

const fakeToken = "test-lrk-catalog-token-with-no-production-access"
const listingId = "synthetic-vlbl-listing"
const sha = (value: string) => createHash("sha256").update(value).digest("hex")
const variants = [
  ["Bărbați", ["XS", "S", "M", "L", "XL", "XXL", "3XL"]],
  ["Femei", ["XS", "S", "M", "L", "XL", "XXL"]],
  ["Copii", ["4", "6", "8", "10", "12"]],
] as const
const original: LrkListing = {
  id: listingId,
  title: "Tricou VLBL QA",
  type: "design",
  published: true,
  variants: variants.flatMap(([gender, sizes]) => sizes.flatMap((size) =>
    ["alb", "negru"].map(color => {
      const code = [gender, size, color].join("-")
      return {
        id: sha(code), productId: code, code, model: "Tricou", gender, size, color,
        material: "", personalizationFields: [], contentVersion: sha("v1-" + code),
      }
    })
  )),
}

medusaIntegrationTestRunner({
  inApp: true,
  testSuite: ({ getContainer }) => {
    it("imports 36 variants as a draft and reconciles LRK changes without overwriting Medusa content", async () => {
      const container = getContainer()
      await seedStore({ container, args: [] })
      const products = container.resolve(Modules.PRODUCT)
      const query = container.resolve(ContainerRegistrationKeys.QUERY)
      let payload = { revision: "v1", listings: [original] }
      let etag = '"v1"'
      const conditionals: (string | undefined)[] = []
      const server = createServer((request, response) => {
        if (request.url !== "/website-integration/v1/catalog" ||
          request.headers.authorization !== `Bearer ${fakeToken}`) {
          response.writeHead(401).end()
          return
        }
        conditionals.push(request.headers["if-none-match"])
        if (request.headers["if-none-match"] === etag) {
          response.writeHead(304, { ETag: etag }).end()
          return
        }
        response.writeHead(200, { "Content-Type": "application/json", ETag: etag }).end(JSON.stringify(payload))
      })
      await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve))
      const origin = server.address()
      if (!origin || typeof origin === "string") throw new Error("Missing LRK test server address.")
      const previousOrigin = process.env.LRK_MANAGEMENT_URL
      const previousToken = process.env.LRK_WEBSITE_INTEGRATION_TOKEN
      process.env.LRK_MANAGEMENT_URL = `http://127.0.0.1:${origin.port}`
      process.env.LRK_WEBSITE_INTEGRATION_TOKEN = fakeToken
      try {
        const first = await syncLrkCatalog(container, { title: original.title })
        expect(first.products).toHaveLength(1)
        const { id } = first.products[0]
        expect(first.products[0]).toMatchObject({ variants: 36, status: ProductStatus.DRAFT })
        const full = await syncLrkCatalog(container)
        expect(full.products[0]).toMatchObject({ id, variants: 36 })
        expect((await syncLrkCatalog(container)).unchanged).toBe(true)
        expect(conditionals.at(-1)).toBe('"v1"')
        expect(await products.listProducts({ external_id: externalId(listingId) })).toHaveLength(1)
        const initial = await products.retrieveProduct(id, { relations: ["variants"] })
        const catalogId = (row: typeof initial.variants[number]) =>
          (row.metadata?.lrk_catalog as { variant_id?: string })?.variant_id
        expect(new Set(initial.variants.map(catalogId))).toEqual(new Set(original.variants.map(row => row.id)))
        expect(initial.variants.every(row => row.manage_inventory === false)).toBe(true)
        const keep = initial.variants.find(row => catalogId(row) === original.variants[0].id)!
        const removed = initial.variants.find(row => catalogId(row) === original.variants[1].id)!
        const image = "https://example.test/medusa-product.jpg"
        await updateProductsWorkflow(container).run({
          input: { products: [{ id, status: ProductStatus.PUBLISHED,
            title: "Titlul magazinului", description: "Descrierea magazinului", images: [{ url: image }] }] },
        })
        await updateProductVariantsWorkflow(container).run({
          input: { product_variants: [{
            id: keep.id, prices: [{ currency_code: "ron", amount: 79.9 }],
            metadata: { ...keep.metadata, image_urls: [image] },
          }] },
        })
        etag = '"v2"'
        payload = { revision: "v2", listings: [{
          ...original,
          variants: original.variants.filter(row => row.id !== original.variants[1].id)
            .map(row => row.id === original.variants[0].id
              ? { ...row, size: "Unic QA", contentVersion: sha("v2-" + row.code) } : row),
        }] }
        expect((await syncLrkCatalog(container)).products[0]).toMatchObject({ id, variants: 35, status: ProductStatus.PUBLISHED })
        const edited = await products.retrieveProduct(id, { relations: ["images", "variants", "variants.options"] })
        expect(edited.title).toBe("Titlul magazinului")
        expect(edited.description).toBe("Descrierea magazinului")
        expect(edited.images.map(row => row.url)).toEqual([image])
        expect(edited.variants.some(row => row.id === removed.id)).toBe(false)
        expect(edited.variants.find(row => row.id === keep.id)?.metadata?.image_urls).toEqual([image])
        expect(edited.variants.find(row => row.id === keep.id)?.options.some(o => o.value === "Unic QA")).toBe(true)
        const { data: [priced] } = await query.graph({
          entity: "product_variant",
          fields: ["id", "price_set.prices.amount", "price_set.prices.currency_code"],
          filters: { id: keep.id },
        })
        expect(priced.price_set.prices).toEqual([expect.objectContaining({ amount: 79.9, currency_code: "ron" })])

        payload = { revision: "v3", listings: [] }
        etag = '"v3"'
        expect((await syncLrkCatalog(container)).withdrawn).toBe(1)
        const withdrawn = await products.retrieveProduct(id, { relations: ["variants"] })
        expect(withdrawn).toMatchObject({ status: ProductStatus.DRAFT, description: "Descrierea magazinului" })
        expect(withdrawn.variants).toHaveLength(35)
      } finally {
        if (previousOrigin === undefined) delete process.env.LRK_MANAGEMENT_URL
        else process.env.LRK_MANAGEMENT_URL = previousOrigin
        if (previousToken === undefined) delete process.env.LRK_WEBSITE_INTEGRATION_TOKEN
        else process.env.LRK_WEBSITE_INTEGRATION_TOKEN = previousToken
        await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()))
      }
    })
  },
})
