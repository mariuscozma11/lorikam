
import { MedusaError, ModuleProvider, Modules, PaymentActions } from "@medusajs/framework/utils"
import type { CapturePaymentInput, InitiatePaymentInput, ProviderWebhookPayload } from "@medusajs/framework/types"
import StripeProvider from "@medusajs/payment-stripe/dist/services/stripe-provider"
import { lrkCheckoutEnabled } from "../../integrations/lrk-website/config"
import { captureAllowance, managedIntentKey } from "../../integrations/lrk-website/stripe"

class LrkStripeProvider extends StripeProvider {
  override async initiatePayment(input: InitiatePaymentInput) {
    if (!lrkCheckoutEnabled()) return super.initiatePayment(input)
    if (input.currency_code.toLowerCase() !== "ron") {
      throw new MedusaError(MedusaError.Types.INVALID_DATA, "Plata cu cardul este disponibilă în RON.")
    }
    return super.initiatePayment({
      ...input,
      data: {
        session_id: input.data?.session_id, capture_method: "manual", payment_method_types: ["card"],
        metadata: { [managedIntentKey]: "1" },
      },
    })
  }

  override async capturePayment(input: CapturePaymentInput) {
    const reference = input.data?.id
    const metadata = input.data?.metadata as Record<string, string> | undefined
    if (metadata?.[managedIntentKey] !== "1") {
      // Existing Stripe payments predate the integration.
      return super.capturePayment(input)
    }
    if (typeof reference !== "string" || captureAllowance.getStore() !== reference) {
      throw new MedusaError(MedusaError.Types.NOT_ALLOWED, "Captura comenzii website este gestionată după acceptarea LRK.")
    }
    return super.capturePayment({
      ...input,
      context: { ...input.context, idempotency_key: `lorikam:lrk:capture:${reference}` },
    })
  }

  override async getWebhookActionAndData(payload: ProviderWebhookPayload["payload"]) {
    const event = this.constructWebhookEvent(payload)
    const intent = event.data.object as { metadata?: Record<string, string> }
    // Managed intents are reconciled by the persistent worker. Legacy Stripe webhooks keep their existing behavior.
    return intent.metadata?.[managedIntentKey] === "1"
      ? { action: PaymentActions.NOT_SUPPORTED }
      : super.getWebhookActionAndData(payload)
  }
}

export default ModuleProvider(Modules.PAYMENT, { services: [LrkStripeProvider] })
