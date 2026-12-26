import type { ExecArgs } from "@medusajs/framework/types"
import { syncLrkCatalog } from "../integrations/lrk-catalog/sync"

export default async function syncCatalog({ container, args }: ExecArgs) {
  const [kind, value] = args
  if (args.length && (args.length !== 2 || !["id", "title"].includes(kind) || !value)) {
    throw new Error('Use "id <listing-id>", "title <product-title>" or no arguments for the full catalog.')
  }
  const selection = kind === "id" ? { listingId: value } : kind === "title" ? { title: value } : undefined
  const result = await syncLrkCatalog(container, selection)
  container.resolve("logger").info(JSON.stringify(result))
}
