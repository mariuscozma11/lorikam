import { readFile } from "node:fs/promises"
import type { ExecArgs } from "@medusajs/framework/types"
import { importVlblPilot } from "../integrations/lrk-catalog/vlbl-pilot"

export default async function importVlbl({ container, args }: ExecArgs) {
  const [listingId, manifestPath] = args
  if (args.length !== 2 || !listingId.trim() || !manifestPath.trim()) {
    throw new Error("Use import-lrk-vlbl-pilot <listing-id> <approved-manifest.json>.")
  }
  const manifest = await readFile(manifestPath, "utf8")
  const result = await importVlblPilot(container, listingId, manifest)
  container.resolve("logger").info(JSON.stringify(result))
}
