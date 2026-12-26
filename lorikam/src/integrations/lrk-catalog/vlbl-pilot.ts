import { isDeepStrictEqual } from "node:util"
import type { Link } from "@medusajs/framework/modules-sdk"
import type { LinkDefinition, MedusaContainer, ProductDTO } from "@medusajs/framework/types"
import {
  ContainerRegistrationKeys, Modules, ModulesSdkUtils, ProductStatus,
  type MikroOrmBaseRepository,
} from "@medusajs/framework/utils"
import { externalId, initialHandle, projectListing } from "./projection"
import { fetchCatalog, LRK_CATALOG_LOCK, readSourceConfig, type LrkListing } from "./source"
import { checkVlblExport, readVlblManifest, VLBL_TITLE } from "./vlbl-manifest"

type PgConnection = ReturnType<typeof ModulesSdkUtils.createPgConnection>
type PgTransaction = Parameters<Parameters<PgConnection["transaction"]>[0]>[0]
type Projection = ReturnType<typeof projectListing>
type TransactionManager = {
  setTransactionContext(trx: PgTransaction): void
  flush(): Promise<void>
}
const productRelations = ["options", "options.values", "variants", "variants.options"]

function moduleContext(service: object, transaction: PgTransaction) {
  // Medusa 2.16 modules have separate entity metadata even when sharing the same Knex connection.
  const repository = (service as { baseRepository_?: MikroOrmBaseRepository }).baseRepository_
  const manager = repository?.getFreshManager<TransactionManager>()
  if (!manager?.setTransactionContext) {
    throw new Error("The Medusa module cannot join the VLBL transaction.")
  }
  manager.setTransactionContext(transaction)
  return { manager, transactionManager: manager }
}

async function linkInsideTransaction(link: Link, definitions: LinkDefinition[], transaction: PgTransaction) {
  const [left, right] = Object.keys(definitions[0])
  const [leftKey] = Object.keys(definitions[0][left])
  const [rightKey] = Object.keys(definitions[0][right])
  const service = link.getLinkModule(left, leftKey, right, rightKey)
  if (!service) throw new Error("A Medusa module link required by the VLBL pilot is missing.")
  const context = moduleContext(service, transaction)
  await link.create(definitions, context)
  await context.manager.flush()
}

function matchesDraft(current: ProductDTO, projection: Projection) {
  const options = new Map(current.options.map(option => [option.id, option.title]))
  const expectedOptions = new Map<string, string[]>(projection.options.map(option => [option.title, option.values]))
  if (current.options.length !== expectedOptions.size || new Set(options.values()).size !== expectedOptions.size ||
    !current.options.every(option => {
      const expected = expectedOptions.get(option.title)
      const values = new Set(option.values.map(value => value.value))
      return expected?.length === option.values.length && expected.every(value => values.has(value))
    })) return false

  const desired = new Map(projection.variants.map(variant => [
    variant.metadata.lrk_catalog.variant_id, variant,
  ]))
  const ids = new Set<string>()
  return current.variants.length === desired.size && current.variants.every(variant => {
    const source = variant.metadata?.lrk_catalog as Partial<Projection["variants"][number]["metadata"]["lrk_catalog"]> | undefined
    const id = source?.variant_id
    if (!id || ids.has(id)) return false
    const expected = desired.get(id)
    if (!expected) return false
    ids.add(id)
    const values = Object.fromEntries(variant.options.map(option => [
      options.get(option.option_id ?? ""), option.value,
    ]))
    const expectedSource = expected.metadata.lrk_catalog
    return variant.title === expected.title && variant.sku === expected.sku &&
      variant.manage_inventory === false && variant.options.length === Object.keys(expected.options).length &&
      isDeepStrictEqual(values, expected.options) && source?.code === expectedSource.code &&
      source.content_version === expectedSource.content_version &&
      Array.isArray(source.personalization_fields) &&
      isDeepStrictEqual([...source.personalization_fields], expectedSource.personalization_fields)
  })
}

async function ensureDraft(container: MedusaContainer, listing: LrkListing) {
  const pg = container.resolve<PgConnection>(ContainerRegistrationKeys.PG_CONNECTION)
  const products = container.resolve(Modules.PRODUCT)
  const projection = projectListing(listing)
  const identifier = externalId(listing.id)
  const handle = initialHandle(listing.id)

  return pg.transaction(async transaction => {
    await transaction.raw("SET LOCAL lock_timeout = '5s'")
    // The title and external ID are not unique. Exclude catalog writes even from the ordinary
    // Medusa admin until the check and the complete draft are committed together.
    await transaction.raw(
      "LOCK TABLE product, product_variant, product_option, product_option_value, product_variant_option " +
      "IN SHARE ROW EXCLUSIVE MODE"
    )
    const existing = await transaction("product")
      .select("id", "external_id", "title", "status")
      .whereNull("deleted_at")
      .andWhere(function () {
        this.where({ external_id: identifier }).orWhere({ handle })
          .orWhereRaw("lower(btrim(title)) = lower(?)", [VLBL_TITLE])
      })
    const context = moduleContext(products, transaction)
    if (existing.length) {
      const [candidate] = existing
      if (existing.length !== 1 || candidate.external_id !== identifier || candidate.title !== VLBL_TITLE) {
        throw new Error("The VLBL association is ambiguous or its Medusa title or handle collides.")
      }
      if (candidate.status !== ProductStatus.DRAFT) {
        throw new Error("The associated VLBL product is not a Draft.")
      }
      const current = await products.retrieveProduct(candidate.id, { relations: productRelations }, context)
      if (!matchesDraft(current, projection)) {
        throw new Error("The VLBL Draft already exists with different LRK variants or options.")
      }
      return { id: current.id, outcome: "verified" as const }
    }

    const stores = container.resolve(Modules.STORE)
    const fulfillment = container.resolve(Modules.FULFILLMENT)
    const [[store], profiles] = await Promise.all([
      stores.listStores({}, { take: 1 }),
      fulfillment.listShippingProfiles({ type: "default" }, { take: 2 }),
    ])
    const salesChannels = container.resolve(Modules.SALES_CHANNEL)
    const [salesChannel] = store?.default_sales_channel_id
      ? await salesChannels.listSalesChannels({ id: store.default_sales_channel_id }, { take: 1 }) : []
    if (!salesChannel || profiles.length !== 1) {
      throw new Error("Configure Medusa's default sales channel and a single default shipping profile before the VLBL pilot.")
    }

    // Use the native services in one transaction. The general workflow commits its steps
    // independently and would release the catalog guard before the links are written.
    const draft = await products.createProducts({
      ...structuredClone(projection), // ProductModuleService mutates variant input while creating options.
      external_id: identifier,
      title: listing.title,
      handle,
      status: ProductStatus.DRAFT,
    }, context)
    await context.manager.flush()
    const saved = await products.retrieveProduct(
      draft.id, { relations: productRelations }, moduleContext(products, transaction)
    )
    if (!matchesDraft(saved, projection)) throw new Error("Medusa failed to assemble the approved VLBL variants.")

    const pricing = container.resolve(Modules.PRICING)
    const pricingContext = moduleContext(pricing, transaction)
    const priceSets = await pricing.createPriceSets(saved.variants.map(() => ({ prices: [] })), pricingContext)
    await pricingContext.manager.flush()
    const link = container.resolve<Link>(ContainerRegistrationKeys.LINK)
    await linkInsideTransaction(link, [{
      [Modules.PRODUCT]: { product_id: draft.id },
      [Modules.SALES_CHANNEL]: { sales_channel_id: salesChannel.id },
    }], transaction)
    await linkInsideTransaction(link, [{
      [Modules.PRODUCT]: { product_id: draft.id },
      [Modules.FULFILLMENT]: { shipping_profile_id: profiles[0].id },
    }], transaction)
    await linkInsideTransaction(link, saved.variants.map((variant, index) => ({
      [Modules.PRODUCT]: { variant_id: variant.id },
      [Modules.PRICING]: { price_set_id: priceSets[index].id },
    })), transaction)

    return { id: draft.id, outcome: "created" as const }
  }, { isolationLevel: "read committed" })
}

export async function importVlblPilot(container: MedusaContainer, listingId: string, manifestText: string) {
  const approved = readVlblManifest(manifestText, listingId)
  const locking = container.resolve(Modules.LOCKING)
  return locking.execute(LRK_CATALOG_LOCK, async () => {
    if (process.env.LRK_CATALOG_AUTO_SYNC === "true") {
      throw new Error("Disable automatic LRK catalog sync before running the VLBL pilot.")
    }
    const snapshot = await fetchCatalog(readSourceConfig(), { preserveTitles: true })
    const listing = checkVlblExport(snapshot?.listings.find(row => row.id === listingId), approved.listing)
    const result = await ensureDraft(container, listing)
    return {
      ...result, listingId, status: ProductStatus.DRAFT, variants: listing.variants.length,
      manifestSha256: approved.sha256,
    }
  })
}
