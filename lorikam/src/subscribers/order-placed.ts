import { SubscriberArgs, type SubscriberConfig } from "@medusajs/framework"
import { sendOrderEmail } from "../modules/resend-notification/emails/send-order-email"
import { TEMPLATES } from "../modules/resend-notification/emails/templates"
import { isRetryableSendError } from "../modules/resend-notification/emails/send-errors"
import { lrkReconciliationEnabled } from "../integrations/lrk-website/config"
import { isManagedWebsiteOrder } from "../integrations/lrk-website/access"

export default async function orderPlacedHandler({
  event: { data },
  container,
}: SubscriberArgs<{ id: string }>) {
  if (lrkReconciliationEnabled() && await isManagedWebsiteOrder(container, data.id)) return
  const logger = container.resolve("logger")
  try {
    await sendOrderEmail(container, data.id, TEMPLATES.ORDER_PLACED)
  } catch (e: any) {
    const message = e?.message ?? e

    // Swallowing this used to mean a transient Resend 429 or 500 lost the
    // order confirmation for good: the handler returned normally, so the
    // event-bus job completed and nothing ever ran again. Rethrowing fails
    // the job, which is what lets BullMQ retry it — only worth doing for
    // failures a retry could actually fix.
    if (isRetryableSendError(e)) {
      logger.error(
        `order.placed: failed to send confirmation to ${data.id}, retrying — ${message}`
      )
      throw e
    }

    // Permanent (unverified sender domain, rejected API key, bad address).
    // Every retry would fail the same way, and this runs for every single
    // order, so it stops here with a log line that names the cause.
    logger.error(
      `order.placed: confirmation permanently failed for ${data.id}, not retrying — ${message}`
    )
  }
}

export const config: SubscriberConfig = {
  event: "order.placed",
}
