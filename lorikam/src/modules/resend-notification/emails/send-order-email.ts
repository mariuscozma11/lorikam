import { orderShippingHandoff } from "../../../integrations/lrk-website/handoff"
import { Modules } from "@medusajs/framework/utils"
import { loadEmailOverrides } from "./load-overrides"
import { TEMPLATES } from "./templates"

type Container = { resolve: (key: string) => any }

const ORDER_FIELDS = [
  "id",
  "display_id",
  "email",
  "currency_code",
  "total",
  "customer.first_name",
  "customer.last_name",
  "items.title",
  "items.subtitle",
  "items.product_title",
  "items.variant_title",
  "items.quantity",
  "shipping_address.*",
  "shipping_methods.shipping_option_id",
  "shipping_methods.name",
  "shipping_methods.data",
]

export async function sendOrderEmail(
  container: Container,
  orderId: string,
  template: string,
  extra: Record<string, any> = {},
  deliveryKey?: string
) {
  const logger = container.resolve("logger")
  const query = container.resolve("query")
  const notificationService = container.resolve(Modules.NOTIFICATION)

  const { data: orders } = await query.graph({
    entity: "order",
    fields: template === TEMPLATES.ORDER_PLACED
      ? [...ORDER_FIELDS, "items.unit_price", "items.detail.quantity"] : ORDER_FIELDS,
    filters: { id: orderId },
  })

  const placed = template === TEMPLATES.ORDER_PLACED
  const { data: totals } = placed && orders?.[0] ? await query.graph({
    entity: "order",
    fields: ["id", "total", "tax_total", "shipping_total"],
    filters: { id: orderId },
  }) : { data: [] }
  const detail = orders?.[0]
  const method = detail?.shipping_methods?.[0]
  const isPickup = await orderShippingHandoff(query, orderId, method) === "pickup"
  if (isPickup && (template === TEMPLATES.ORDER_SHIPPED || template === TEMPLATES.ORDER_DELIVERED)) return true
  const order = detail && {
    ...detail,
    ...totals?.[0],
    isPickup,
    ...(placed ? { items: detail.items?.map((item: any) => ({ ...item, quantity: item.detail?.quantity ?? item.quantity })) } : {}),
  }
  if (!order) {
    logger.error(`${template}: order ${orderId} not found`)
    return
  }
  if (!order.email) {
    logger.warn(`${template}: order ${orderId} has no email, skipping`)
    return
  }

  await notificationService.createNotifications({
    to: order.email,
    channel: "email",
    template,
    // The Website outbox persists delivery state and retries through the provider's idempotency key.
    data: { order, ...extra, ...(deliveryKey ? { delivery_key: deliveryKey } : {}), overrides: await loadEmailOverrides(container) },
  })

  logger.info(`${template}: email queued for order ${orderId}`)
  return true
}

// shipment.created and delivery.created carry a fulfillment id, not an order
// id, so the order has to come through the order_fulfillment link.
export async function orderFromFulfillment(
  container: Container,
  fulfillmentId: string
) {
  const query = container.resolve("query")
  const { data } = await query.graph({
    entity: "fulfillment",
    fields: ["id", "order.id", "labels.tracking_number", "labels.tracking_url"],
    filters: { id: fulfillmentId },
  })

  const fulfillment = data?.[0] as any

  const labels = (fulfillment?.labels ?? []).filter((label: { tracking_number?: string }) => label?.tracking_number)
  return {
    orderId: fulfillment?.order?.id as string | undefined,
    trackingNumbers: labels.map((label: { tracking_number: string }) => label.tracking_number),
    trackingUrls: labels.map((label: { tracking_url?: string }) => label.tracking_url),
  }
}
