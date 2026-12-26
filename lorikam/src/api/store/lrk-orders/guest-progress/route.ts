
import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { lrkClient } from "../../../../integrations/lrk-website/client"
import { lrkReconciliationEnabled } from "../../../../integrations/lrk-website/config"
import { checkoutByOrder } from "../../../../integrations/lrk-website/outbox"
import { guestOrderId, verifyGuestToken } from "../../../../integrations/lrk-website/guest"

export async function POST(req: MedusaRequest, res: MedusaResponse) {
  res.setHeader("Cache-Control", "private, no-store")
  res.setHeader("Referrer-Policy", "no-referrer")
  if (!lrkReconciliationEnabled()) return res.sendStatus(404)
  const token = (req.body as { token?: unknown } | null)?.token
  const id = guestOrderId(token)
  if (!id || typeof token !== "string") return res.sendStatus(404)
  const row = await checkoutByOrder(req.scope, id)
  if (!row || !verifyGuestToken(token, row)) return res.sendStatus(404)
  return res.json({ progress: await lrkClient().progress(id) })
}
