
import type { AuthenticatedMedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { lrkReconciliationEnabled } from "../../../integrations/lrk-website/config"
import { canResume, pg, table, type CheckoutRow } from "../../../integrations/lrk-website/outbox"

export async function GET(req: AuthenticatedMedusaRequest, res: MedusaResponse) {
  res.setHeader("Cache-Control", "private, no-store")
  if (!lrkReconciliationEnabled()) return res.sendStatus(404)
  const incidents = await pg(req.scope)<CheckoutRow>(table).select(
    "id", "order_id", "stage", "attempts", "incident", "updated_at", "processor"
  ).whereNotNull("incident").orderBy("updated_at", "desc").limit(100)
  return res.json({ incidents: incidents.map(({ processor, ...row }) => ({ ...row, canResume: canResume({ ...row, processor }) })) })
}
