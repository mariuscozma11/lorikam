import type { MedusaContainer, ProductDTO, UpdateProductVariantWorkflowInputDTO } from "@medusajs/framework/types"
import { Modules, ProductStatus } from "@medusajs/framework/utils"
import { createProductsWorkflow, updateProductsWorkflow } from "@medusajs/medusa/core-flows"
import { SITE_SETTING_MODULE } from "../../modules/site-setting"
import type SiteSettingModuleService from "../../modules/site-setting/service"
import { upsertSiteSettingWorkflow } from "../../workflows/site-setting"
import { EXTERNAL_ID_PREFIX, externalId, initialHandle, projectListing } from "./projection"
import { fetchCatalog, readSourceConfig, type LrkListing } from "./source"

const etagKey = "lrk_catalog_etag_v1"
const lockKey = "lorikam-lrk-catalog"
const relations = ["options", "options.values", "variants", "variants.options"]

type Selection = { listingId: string } | { title: string }
type SyncedProduct = { id: string; listingId: string; title: string; variants: number; status: string }

function storedEtag(value: string | null | undefined, origin: string) {
  if (!value) return undefined
  try {
    const saved = JSON.parse(value)
    if (saved?.origin === origin && typeof saved.etag === "string") return saved.etag
  } catch {
    // An unreadable checkpoint is equivalent to a first sync.
  }
}

function pickListing(listings: LrkListing[], selection: Selection) {
  const selected = listings.filter(row => row.published &&
    ("listingId" in selection ? row.id === selection.listingId : row.title === selection.title))
  if (selected.length !== 1) {
    throw new Error("The requested published LRK listing was missing or ambiguous. Select its listing ID.")
  }
  return selected
}

async function createDraft(container: MedusaContainer, listing: LrkListing) {
  const stores = container.resolve(Modules.STORE)
  const fulfillment = container.resolve(Modules.FULFILLMENT)
  const [[store], [shippingProfile]] = await Promise.all([
    stores.listStores({}, { take: 1 }),
    fulfillment.listShippingProfiles({ type: "default" }, { take: 1 }),
  ])
  if (!store?.default_sales_channel_id || !shippingProfile) {
    throw new Error("Configure Medusa's default sales channel and shipping profile before importing.")
  }
  const { result } = await createProductsWorkflow(container).run({
    input: {
      products: [{
        ...projectListing(listing),
        title: listing.title,
        handle: initialHandle(listing.id),
        external_id: externalId(listing.id),
        status: ProductStatus.DRAFT,
        sales_channels: [{ id: store.default_sales_channel_id }],
        shipping_profile_id: shippingProfile.id,
      }],
    },
  })
  return result[0]
}

async function updateListing(container: MedusaContainer, product: ProductDTO, listing: LrkListing) {
  const projection = projectListing(listing)
  const oldVariants = new Map((product.variants ?? []).map(variant => [
    (variant.metadata?.lrk_catalog as { variant_id?: string } | undefined)?.variant_id,
    variant,
  ]))
  if (oldVariants.has(undefined) || oldVariants.size !== (product.variants?.length ?? 0)) {
    throw new Error(`The Medusa variants of LRK listing ${listing.id} have inconsistent ownership.`)
  }
  const variants: UpdateProductVariantWorkflowInputDTO[] = projection.variants.map(desired => {
    const existing = oldVariants.get(desired.metadata.lrk_catalog.variant_id)
    if (!existing) return desired
    // Preserve the variant ID, price set and website-owned metadata (including image assignments).
    return {
      id: existing.id,
      ...desired,
      metadata: { ...existing.metadata, ...desired.metadata },
    }
  })
  const options = projection.options.map(desired => ({
    ...desired,
    id: product.options?.find(option => option.title === desired.title)?.id,
  }))
  const hasUnpricedAddition = variants.some(variant => !variant.id)
  const status = product.status === ProductStatus.PUBLISHED && hasUnpricedAddition
    ? ProductStatus.DRAFT : product.status
  const { result } = await updateProductsWorkflow(container).run({
    input: { products: [{ id: product.id, title: listing.title, status, options, variants }] },
  })
  return result[0]
}

async function draftWithdrawn(container: MedusaContainer, products: ProductDTO[]) {
  const visible = products.filter(product => product.status === ProductStatus.PUBLISHED)
  if (visible.length) {
    await updateProductsWorkflow(container).run({
      input: { products: visible.map(({ id }) => ({ id, status: ProductStatus.DRAFT })) },
    })
  }
  return visible.length
}

export async function syncLrkCatalog(container: MedusaContainer, selection?: Selection) {
  const config = readSourceConfig()
  const locking = container.resolve(Modules.LOCKING)
  const productService = container.resolve(Modules.PRODUCT)
  const settings = container.resolve<SiteSettingModuleService>(SITE_SETTING_MODULE)

  return locking.execute(lockKey, async () => {
    const [checkpoint] = selection ? [] : await settings.listSiteSettings({ key: etagKey })
    const snapshot = await fetchCatalog(config, storedEtag(checkpoint?.value, config.origin))
    if (!snapshot) return { unchanged: true, withdrawn: 0, products: [] as SyncedProduct[] }

    const active = selection
      ? pickListing(snapshot.listings, selection)
      : snapshot.listings.filter(row => row.published)
    const managed = await productService.listProducts(
      { external_id: selection ? externalId(active[0].id) : { $like: EXTERNAL_ID_PREFIX + "%" } },
      { take: null }
    )
    const byExternalId = new Map(managed.map(product => [product.external_id, product]))
    if (byExternalId.size !== managed.length) {
      throw new Error("Medusa has more than one product for the same LRK listing.")
    }

    const present = new Set(active.map(row => externalId(row.id)))
    const withdrawn = selection ? 0 : await draftWithdrawn(
      container,
      managed.filter(product => product.external_id && !present.has(product.external_id))
    )
    const products: SyncedProduct[] = []
    for (const listing of active) {
      const current = byExternalId.get(externalId(listing.id))
      const result = current
        ? await updateListing(container, await productService.retrieveProduct(current.id, { relations }), listing)
        : await createDraft(container, listing)
      products.push({
        id: result.id, listingId: listing.id, title: result.title,
        variants: result.variants?.length ?? 0, status: result.status,
      })
    }
    if (!selection) {
      await upsertSiteSettingWorkflow(container).run({
        input: { key: etagKey, value: snapshot.etag && JSON.stringify({ origin: config.origin, etag: snapshot.etag }) },
      })
    }
    return { unchanged: false, withdrawn, products }
  })
}
