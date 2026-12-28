
import { completeCartWorkflow } from "@medusajs/medusa/core-flows"
import { verifyCheckout, type CheckoutCart } from "../../integrations/lrk-website/cart"
import { lrkCheckoutEnabled } from "../../integrations/lrk-website/config"
import { assertCheckoutPhone } from "../../integrations/lrk-website/checkout-phone"
import { registerCheckout } from "../../integrations/lrk-website/outbox"

completeCartWorkflow.hooks.validate(async ({ cart }, { container }) => {
  if (cart.completed_at) return
  if (!lrkCheckoutEnabled()) return assertCheckoutPhone(cart as CheckoutCart)
  const session = await verifyCheckout(container, cart as CheckoutCart)
  await registerCheckout(container, cart.id, session.reference)
})
