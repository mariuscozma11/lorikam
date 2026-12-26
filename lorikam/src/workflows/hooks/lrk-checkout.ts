
import { completeCartWorkflow } from "@medusajs/medusa/core-flows"
import { verifyCheckout, type CheckoutCart } from "../../integrations/lrk-website/cart"
import { lrkCheckoutEnabled } from "../../integrations/lrk-website/config"
import { registerCheckout } from "../../integrations/lrk-website/outbox"

completeCartWorkflow.hooks.validate(async ({ cart }, { container }) => {
  if (!lrkCheckoutEnabled() || cart.completed_at) return
  const session = await verifyCheckout(container, cart as CheckoutCart)
  await registerCheckout(container, cart.id, session.reference)
})
