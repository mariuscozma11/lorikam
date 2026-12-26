
import type { AuthenticatedMedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { ownedWebsiteOrder, pdfBytes } from "../../../../../integrations/lrk-website/access"
import { lrkClient, LrkRequestError } from "../../../../../integrations/lrk-website/client"
import { lrkReconciliationEnabled } from "../../../../../integrations/lrk-website/config"

export async function GET(req: AuthenticatedMedusaRequest, res: MedusaResponse) {
  res.setHeader("Cache-Control", "private, no-store")
  res.setHeader("X-Content-Type-Options", "nosniff")
  if (!lrkReconciliationEnabled() || req.auth_context?.actor_type !== "customer") return res.sendStatus(404)
  const row = await ownedWebsiteOrder(req.scope, req.params.id, req.auth_context.actor_id)
  if (!row) return res.sendStatus(404)
  const lrk = lrkClient()
  try {
    const invoice = await lrk.invoice(row.order_id!)
    if (!invoice) return res.sendStatus(404)
    const pdf = await pdfBytes(await lrk.invoicePdf(row.order_id!, invoice))
    res.setHeader("Content-Disposition", "attachment; filename=factura.pdf")
    return res.type("application/pdf").send(pdf)
  } catch (error) {
    return res.sendStatus(error instanceof LrkRequestError && error.status === 404 ? 404 : 502)
  }
}
