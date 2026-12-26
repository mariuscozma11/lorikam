
import type { AuthenticatedMedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { lrkReconciliationEnabled } from "../../../../../../integrations/lrk-website/config"
import { pg, resumeCheckout } from "../../../../../../integrations/lrk-website/outbox"

export async function POST(req: AuthenticatedMedusaRequest, res: MedusaResponse) {
  res.setHeader("Cache-Control", "private, no-store")
  if (!lrkReconciliationEnabled()) return res.sendStatus(404)
  if (!await resumeCheckout(pg(req.scope), req.params.id)) {
    return res.status(409).json({ message: "Comanda nu mai este în așteptarea reluării." })
  }
  return res.sendStatus(204)
}
