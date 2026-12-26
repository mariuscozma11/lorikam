import type { MedusaContainer } from "@medusajs/framework/types"
import { syncLrkCatalog } from "../integrations/lrk-catalog/sync"

export default async function syncCatalog(container: MedusaContainer) {
  if (process.env.LRK_CATALOG_AUTO_SYNC !== "true") return
  const result = await syncLrkCatalog(container)
  if (!result.unchanged) {
    container.resolve("logger").info(
      `LRK catalog updated: ${result.products.length} approved, ${result.withdrawn} moved to draft.`
    )
  }
}

export const config = { name: "lorikam-lrk-catalog", schedule: "*/5 * * * *" }
