
import type { AuthenticatedMedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { ownedWebsiteOrder } from "../../../../integrations/lrk-website/access"
import { lrkClient } from "../../../../integrations/lrk-website/client"
import { lrkReconciliationEnabled } from "../../../../integrations/lrk-website/config"

export async function GET(req: AuthenticatedMedusaRequest, res: MedusaResponse) {
  res.setHeader("Cache-Control", "private, no-store")
  if (!lrkReconciliationEnabled() || req.auth_context?.actor_type !== "customer") return res.sendStatus(404)
  const row = await ownedWebsiteOrder(req.scope, req.params.id, req.auth_context.actor_id)
  if (!row) return res.sendStatus(404)
  const lrk = lrkClient()
  const [progress, invoice] = await Promise.allSettled([lrk.progress(row.order_id!), lrk.invoice(row.order_id!)])
  return res.json({
    progress: progress.status === "fulfilled" ? progress.value : null,
    invoice: invoice.status === "fulfilled" ? invoice.value : null,
  })
}
