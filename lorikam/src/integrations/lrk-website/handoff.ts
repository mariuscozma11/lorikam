import { createHmac, timingSafeEqual } from "node:crypto"

type PickupOption = {
  type?: { code?: string | null } | null
  service_zone?: { fulfillment_set?: { type?: string | null } | null } | null
}

export function isPickupOption(option: PickupOption) {
  const code = option.type?.code
  return code ? code === "pickup" : option.service_zone?.fulfillment_set?.type === "pickup"
}


export async function shippingOption(query: { graph: (input: any) => Promise<{ data: any[] }> }, id: string) {
  const { data: [option] } = await query.graph({
    entity: "shipping_option",
    fields: ["id", "type.code", "service_zone.fulfillment_set.type"],
    filters: { id },
  })
  return option
}
export function pickupLocation() {
  const address = process.env.LORIKAM_PICKUP_ADDRESS?.replace(/,?\s*\bSAD\s*1\b/gi, "").trim() || "Str. George Pop de B\u0103se\u0219ti 41, Timi\u0219oara, Timi\u0219"
  const hours = process.env.LORIKAM_PICKUP_HOURS?.trim() || "Luni\u2013vineri 08:30\u201311:30"
  const query = encodeURIComponent("Lorikam, Timișoara")
  return {
    address, hours,
    waze: "https://www.waze.com/ul?q=" + query + "&navigate=yes",
    googleMaps: "https://www.google.com/maps/search/?api=1&query=" + query,
  }
}

type ShippingMethod = {
  shipping_option_id?: string | null
  name?: string | null
  data?: Record<string, unknown> | null
}
type Handoff = "pickup" | "delivery"
type OrderQuery = Parameters<typeof shippingOption>[0]

function handoffSignature(secret: string, cartId: string, optionId: string, kind: Handoff) {
  return createHmac("sha256", secret).update(JSON.stringify(["lorikam-handoff-v1", cartId, optionId, kind])).digest("hex")
}

export function shippingMethodData(input: ShippingMethod["data"], cartId: string, optionId: string, option?: PickupOption, secret = process.env.JWT_SECRET) {
  const data = { ...input }
  delete data.lorikam_handoff
  delete data.lorikam_handoff_signature
  if (option?.type?.code || option?.service_zone?.fulfillment_set?.type) {
    const kind = isPickupOption(option) ? "pickup" : "delivery"
    data.lorikam_handoff = kind
    if (secret) data.lorikam_handoff_signature = handoffSignature(secret, cartId, optionId, kind)
  }
  return data
}

export function trustedShippingHandoff(method: ShippingMethod | undefined, cartId?: string, secret = process.env.JWT_SECRET): Handoff | undefined {
  const optionId = method?.shipping_option_id
  const kind = method?.data?.lorikam_handoff
  const signature = method?.data?.lorikam_handoff_signature
  if (!secret || !cartId || !optionId || (kind !== "pickup" && kind !== "delivery") ||
      typeof signature !== "string" || !/^[a-f0-9]{64}$/.test(signature)) return
  const expected = handoffSignature(secret, cartId, optionId, kind)
  if (timingSafeEqual(Buffer.from(signature, "hex"), Buffer.from(expected, "hex"))) return kind
}

export async function resolveShippingHandoff(query: OrderQuery, method?: ShippingMethod, cartId?: string): Promise<Handoff | undefined> {
  const stamped = trustedShippingHandoff(method, cartId)
  if (stamped) return stamped
  const option = method?.shipping_option_id && await shippingOption(query, method.shipping_option_id)
  if (option?.type?.code || option?.service_zone?.fulfillment_set?.type) {
    return isPickupOption(option) ? "pickup" : "delivery"
  }
  if (method?.name === "Ridicare personală") return "pickup"
  if (method?.name === "Cargus") return "delivery"
}

export async function orderShippingHandoff(query: OrderQuery, orderId: string, method?: ShippingMethod) {
  if (typeof method?.data?.lorikam_handoff_signature !== "string") return resolveShippingHandoff(query, method)
  const { data: [link] } = await query.graph({
    entity: "order_cart", fields: ["cart_id"], filters: { order_id: orderId },
  })
  return resolveShippingHandoff(query, method, link?.cart_id)
}
