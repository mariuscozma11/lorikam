
import type { AuthenticatedMedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { lrkReconciliationEnabled } from "../../../../../../integrations/lrk-website/config"
import { pg, table } from "../../../../../../integrations/lrk-website/outbox"

export async function POST(req: AuthenticatedMedusaRequest, res: MedusaResponse) {
  res.setHeader("Cache-Control", "private, no-store")
  if (!lrkReconciliationEnabled()) return res.sendStatus(404)
  const updated = await pg(req.scope)(table).where({ order_id: req.params.id }).whereNotNull("guest_nonce")
    .update({ guest_nonce: null, guest_expires_at: null })
  return res.sendStatus(updated ? 204 : 404)
}
