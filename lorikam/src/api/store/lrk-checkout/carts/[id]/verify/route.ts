
import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { ContainerRegistrationKeys } from "@medusajs/framework/utils"
import { verifyCheckout, type CheckoutCart } from "../../../../../../integrations/lrk-website/cart"
import { assertCheckoutPhone } from "../../../../../../integrations/lrk-website/checkout-phone"
import { lrkCheckoutEnabled } from "../../../../../../integrations/lrk-website/config"

export async function POST(req: MedusaRequest, res: MedusaResponse) {
  res.setHeader("Cache-Control", "private, no-store")
  const { data: [cart] } = await req.scope.resolve(ContainerRegistrationKeys.QUERY).graph({
    entity: "cart", fields: [
      "id", "customer_id", "customer.has_account", "completed_at", "total", "currency_code", "items.*",
      "payment_collection.payment_sessions.*", "email", "billing_address.*", "shipping_address.*",
      "shipping_methods.shipping_option_id",
    ], filters: { id: req.params.id },
  })
  const actor = (req as MedusaRequest & { auth_context?: { actor_id?: string } }).auth_context?.actor_id
  if (!cart || cart.completed_at || (cart.customer?.has_account && cart.customer_id !== actor)) {
    return res.sendStatus(404)
  }
  if (lrkCheckoutEnabled()) await verifyCheckout(req.scope, cart as CheckoutCart)
  else assertCheckoutPhone(cart as CheckoutCart)
  return res.json({ ready: true })
}
