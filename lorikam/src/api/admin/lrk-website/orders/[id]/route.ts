
import type { AuthenticatedMedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { lrkReconciliationEnabled } from "../../../../../integrations/lrk-website/config"
import { checkoutByOrder } from "../../../../../integrations/lrk-website/outbox"

export async function GET(req: AuthenticatedMedusaRequest, res: MedusaResponse) {
  res.setHeader("Cache-Control", "private, no-store")
  if (!lrkReconciliationEnabled()) return res.sendStatus(404)
  const row = await checkoutByOrder(req.scope, req.params.id)
  if (!row || row.processor?.hasAccount !== false) return res.sendStatus(404)
  return res.json({ guestLinkActive: !!row.guest_nonce && !!row.guest_expires_at &&
    new Date(row.guest_expires_at).getTime() > Date.now() })
}
