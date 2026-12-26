
import type { MedusaContainer } from "@medusajs/framework/types"
import { BigNumber, ContainerRegistrationKeys, getLineItemTotals } from "@medusajs/framework/utils"
import { readLineOrigin, type CheckoutLine, type Personalization } from "./cart"

export class OrderInvariantError extends Error {}

type Address = {
  first_name?: string | null; last_name?: string | null; address_1?: string | null
  address_2?: string | null; city?: string | null; province?: string | null
  postal_code?: string | null; country_code?: string | null; company?: string | null; phone?: string | null
}
type OrderRow = {
  id: string; display_id: number; status: string; email?: string | null; currency_code: string
  metadata?: { website_billing?: { kind?: string; legalName?: string; taxId?: string; registration?: string };
    is_company?: boolean; company_name?: string; company_cui?: string; company_reg_com?: string } | null
  customer?: { has_account?: boolean } | null
  shipping_address?: Address | null; billing_address?: Address | null
  shipping_methods?: Array<{ name: string; shipping_option_id: string }>
  items: Array<CheckoutLine & { total: unknown }>
}
type PricedOrderLine = Omit<CheckoutLine, "quantity"> & Pick<Parameters<typeof getLineItemTotals>[0],
  "unit_price" | "is_tax_inclusive" | "tax_lines" | "adjustments"> & {
  quantity?: Parameters<typeof getLineItemTotals>[0]["quantity"]
  detail?: Pick<Parameters<typeof getLineItemTotals>[0], "quantity">
}
type Totals = { total: unknown; tax_total: unknown; shipping_total: unknown }

export type OrderEnvelope = ReturnType<typeof orderEnvelope>

const invalid = (message: string): never => { throw new OrderInvariantError(message) }
const tidy = (value: unknown, max = 120) => typeof value === "string" ? value.trim().slice(0, max) : ""
const address = (raw?: Address | null) => {
  const result = {
    name: [raw?.first_name, raw?.last_name].filter(Boolean).join(" "),
    street: tidy(raw?.address_1, 200),
    street2: tidy(raw?.address_2, 200),
    city: tidy(raw?.city),
    postalCode: tidy(raw?.postal_code, 24),
    countryCode: tidy(raw?.country_code, 2).toUpperCase(),
    province: tidy(raw?.province),
    company: tidy(raw?.company),
    phone: tidy(raw?.phone, 50),
  }
  if (!result.name || !result.street || !result.city || !result.postalCode ||
      !/^[A-Z]{2}$/.test(result.countryCode)) invalid("missing_order_address")
  return result
}

export function cents(value: unknown) {
  const decimal = typeof value === "object" && value !== null && "value" in value ? value.value : value
  const match = String(decimal).match(/^(\d+)(?:\.(\d+))?$/)
  if (!match) return invalid("invalid_amount")
  const digits = (match[2] ?? "").padEnd(3, "0")
  const minor = Number(match[1]) * 100 + Number(digits.slice(0, 2)) + Number(Number(digits[2]) >= 5)
  if (!Number.isSafeInteger(minor) || minor > 1_000_000_000) invalid("amount_out_of_range")
  return minor
}

export function orderEnvelope(order: OrderRow, totals: Totals, reference: string, pickup: boolean) {
  if (order.currency_code.toLowerCase() !== "ron" || !order.email || !order.items.length) invalid("invalid_order")
  const billingAddress = address(order.billing_address)
  const deliveryAddress = pickup ? undefined : address(order.shipping_address)
  const billing = order.metadata?.website_billing
  const kind = billing?.kind === "company" || (billing?.kind !== "person" &&
    (order.metadata?.is_company || billingAddress.company)) ? "company" : "person"
  const items = order.items.map(item => {
    const origin = readLineOrigin(item)
    const totalCents = cents(item.total)
    if (!Number.isInteger(item.quantity) || item.quantity < 1) invalid("invalid_quantity")
    return {
      id: item.id, listingId: origin.listingId, variantId: origin.variantId, contentVersion: origin.contentVersion,
      quantity: item.quantity, totalCents, unitPriceCents: Math.round(totalCents / item.quantity),
      personalization: (origin.personalization ?? {}) as Personalization,
    }
  })
  const itemsCents = items.reduce((sum, item) => sum + item.totalCents, 0)
  const shippingCents = cents(totals.shipping_total)
  const totalCents = cents(totals.total)
  const taxCents = cents(totals.tax_total)
  const discountCents = itemsCents + shippingCents - totalCents
  if (discountCents < 0 || taxCents > totalCents || totalCents <= 0 || itemsCents > 1_000_000_000) {
    invalid("inconsistent_order_totals")
  }
  return {
    externalId: order.id,
    orderNumber: String(order.display_id),
    buyer: { name: deliveryAddress?.name || billingAddress.name, email: order.email!, phone: deliveryAddress?.phone || billingAddress.phone },
    billingAddress,
    billing: {
      kind,
      legalName: tidy(billing?.legalName) || (kind === "company"
        ? billingAddress.company || tidy(order.metadata?.company_name) : billingAddress.name),
      taxId: kind === "company" ? tidy(billing?.taxId || order.metadata?.company_cui, 50) : "",
      registration: kind === "company" ? tidy(billing?.registration || order.metadata?.company_reg_com, 50) : "",
    },
    delivery: {
      method: pickup ? "pickup" as const : "delivery" as const,
      label: tidy(order.shipping_methods?.[0]?.name),
      ...(deliveryAddress ? { address: deliveryAddress } : {}),
    },
    items,
    amounts: { currency: "RON" as const, itemsCents, shippingCents, discountCents, taxCents, totalCents },
    payment: { status: "authorized" as const, reference },
  }
}

export async function getOrderState(container: MedusaContainer, orderId: string) {
  const { data: [order] } = await container.resolve(ContainerRegistrationKeys.QUERY).graph({
    entity: "order", fields: ["id", "status", "total"], filters: { id: orderId },
  })
  return order ? { cancelled: order.status === "canceled", total: order.total } : undefined
}

export async function orderFromCart(container: MedusaContainer, cartId: string, reference: string) {
  const query = container.resolve(ContainerRegistrationKeys.QUERY)
  const { data: [link] } = await query.graph({
    entity: "order_cart", fields: ["order_id"], filters: { cart_id: cartId },
  })
  if (!link?.order_id) return
  const [detail, amounts, payments] = await Promise.all([
    query.graph({
      entity: "order", fields: [
        "id", "status", "display_id", "email", "currency_code", "metadata", "customer.has_account", "shipping_address.*",
        "billing_address.*", "items.id", "items.variant_id", "items.detail.quantity", "items.metadata",
        "items.unit_price", "items.is_tax_inclusive", "items.tax_lines.rate", "items.adjustments.amount",
        "items.adjustments.is_tax_inclusive", "shipping_methods.*",
      ], filters: { id: link.order_id },
    }),
    query.graph({
      entity: "order", fields: ["total", "tax_total", "shipping_total"], filters: { id: link.order_id },
    }),
    query.graph({
      entity: "order", fields: ["payment_collections.payments.id", "payment_collections.payments.data",
        "payment_collections.payments.provider_id"], filters: { id: link.order_id },
    }),
  ])
  const order = detail.data[0] as unknown as (Omit<OrderRow, "items"> & { items: PricedOrderLine[] }) | undefined
  const payment = payments.data[0]?.payment_collections?.flatMap((collection: any) => collection.payments ?? [])
    .find((candidate: any) => candidate.data?.id === reference)
  if (!order || !payment) return
  const shippingOptionId = order.shipping_methods?.[0]?.shipping_option_id
  if (!shippingOptionId || order.shipping_methods?.length !== 1) invalid("missing_shipping_option")
  const { data: [option] } = await query.graph({
    entity: "shipping_option", fields: ["id", "service_zone.fulfillment_set.type"], filters: { id: shippingOptionId },
  })
  if (!option?.service_zone?.fulfillment_set?.type) invalid("missing_fulfillment_type")
  // The graph returns the inputs of line totals, and order totals are resolved on the order itself.
  const items = order.items.map(({ detail, ...item }) => {
    const savedQuantity = detail?.quantity ?? item.quantity
    if (savedQuantity === undefined || item.unit_price === undefined) return invalid("missing_order_line_amount")
    const quantity = new BigNumber(savedQuantity)
    const total = getLineItemTotals({ ...item, quantity }, {}).total.raw?.value
    if (total === undefined) return invalid("missing_order_line_total")
    return { ...item, quantity: quantity.numeric, total }
  })
  return {
    payload: orderEnvelope({ ...order, items }, amounts.data[0] as Totals, reference, option.service_zone.fulfillment_set.type === "pickup"),
    paymentId: payment.id as string,
    hasAccount: !!order.customer?.has_account,
    country: order.shipping_address?.country_code ?? order.billing_address?.country_code ?? "ro",
    cancelled: order.status === "canceled",
  }
}
