import type { MedusaContainer } from "@medusajs/framework/types"
import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { sendOrderEmail } from "../../../modules/resend-notification/emails/send-order-email"
import { TEMPLATES } from "../../../modules/resend-notification/emails/templates"
import { stampHandoff } from "../cart-middleware"
import { ORIGIN_KEY } from "../cart"
import { orderFromCart } from "../order"
import { shippingMethodData, trustedShippingHandoff } from "../handoff"

const cartId = "cart_handoff"
const orderId = "order_handoff"
const optionId = "option_handoff"
const reference = "pi_handoff"
const pickup = { type: { code: "pickup" }, service_zone: { fulfillment_set: { type: "shipping" } } }
const cargus = { type: { code: "cargus" } }
const secret = "synthetic-handoff-test"
const address = { first_name: "Test", address_1: "Sintetic 1", city: "Oradea", postal_code: "410000", country_code: "ro", phone: "+40721234567" }
const version = "1".repeat(64)

let previous: string | undefined
beforeEach(() => { previous = process.env.JWT_SECRET; process.env.JWT_SECRET = secret })
afterEach(() => {
  if (previous === undefined) delete process.env.JWT_SECRET
  else process.env.JWT_SECRET = previous
})

function services(data: Record<string, unknown>, option?: typeof pickup | typeof cargus, name = "Metodă existentă") {
  const createNotifications = jest.fn()
  const logger = { info: jest.fn(), warn: jest.fn(), error: jest.fn() }
  const graph = jest.fn(async ({ entity, fields }: { entity: string; fields: string[] }) => {
    if (entity === "order_cart") return { data: [{ order_id: orderId, cart_id: cartId }] }
    if (entity === "shipping_option") return { data: option ? [option] : [] }
    if (fields[0].startsWith("payment_collections")) return { data: [{ payment_collections: [{
      payments: [{ id: "pay_handoff", data: { id: reference } }],
    }] }] }
    if (fields.includes("shipping_total")) return { data: [{ total: 100, shipping_total: 0, tax_total: 0 }] }
    return { data: [{
      id: orderId, status: "pending", display_id: 1, email: "qa@example.test", currency_code: "ron",
      shipping_methods: [{ name, shipping_option_id: optionId, data }], billing_address: address, shipping_address: address,
      items: [{ id: "ordli_1", unit_price: 100, detail: { quantity: 1 }, metadata: {
        [ORIGIN_KEY]: { listingId: "test", variantId: version, contentVersion: version },
      } }],
    }] }
  })
  const container = { resolve: (key: string) => key === "query" ? { graph } : key === "logger" ? logger : { createNotifications } }
  return { container: container as unknown as MedusaContainer, graph, createNotifications }
}

test.each([cargus, undefined])("the LRK payload and email retain pickup when the option changes or disappears (%p)", async option => {
  const data = shippingMethodData({}, cartId, optionId, pickup)
  const { container, graph, createNotifications } = services(data, option)
  expect((await orderFromCart(container, cartId, reference))?.payload.delivery).toEqual({ method: "pickup", label: "Metodă existentă" })
  await sendOrderEmail(container, orderId, TEMPLATES.ORDER_PLACED)
  expect(createNotifications.mock.calls[0][0].data.order.isPickup).toBe(true)
  expect(graph.mock.calls.some(([query]) => query.entity === "shipping_option")).toBe(false)
})

test("unsigned, edited and transplanted data cannot override the legacy server lookup", async () => {
  const signed = shippingMethodData({}, cartId, optionId, cargus)
  for (const data of [{ lorikam_handoff: "pickup" }, { ...signed, lorikam_handoff: "pickup" },
    shippingMethodData({}, "cart_other", optionId, pickup), shippingMethodData({}, cartId, "option_other", pickup)]) {
    const { container, createNotifications } = services(data, cargus)
    expect((await orderFromCart(container, cartId, reference))?.payload.delivery.method).toBe("delivery")
    await sendOrderEmail(container, orderId, TEMPLATES.ORDER_PLACED)
    expect(createNotifications.mock.calls[0][0].data.order.isPickup).toBe(false)
  }
  expect((await orderFromCart(services({}, pickup).container, cartId, reference))?.payload.delivery.method).toBe("pickup")
  expect((await orderFromCart(services({}, undefined, "Ridicare personală").container, cartId, reference))?.payload.delivery.method).toBe("pickup")
  await expect(orderFromCart(services({}, undefined).container, cartId, reference)).rejects.toThrow("missing_fulfillment_type")
})

test("shipping middleware rewrites both input bodies and strips forged fields if the option cannot be resolved", async () => {
  for (const option of [pickup, undefined]) {
    const data = { lorikam_handoff: "delivery", lorikam_handoff_signature: "f".repeat(64), provider_field: "kept" }
    const body = { option_id: optionId, data: { ...data } }
    const validatedBody = { option_id: optionId, data: { ...data } }
    const scope = services({}, option).container
    const next = jest.fn()
    await stampHandoff({ body, validatedBody, params: { id: cartId }, scope } as unknown as MedusaRequest<typeof body>,
      {} as MedusaResponse, next)
    expect(next).toHaveBeenCalledWith()
    expect(body.data).toEqual(validatedBody.data)
    expect(body.data.provider_field).toBe("kept")
    if (option) {
      expect(trustedShippingHandoff({ shipping_option_id: optionId, data: body.data }, cartId)).toBe("pickup")
    } else {
      expect(body.data).toEqual({ provider_field: "kept" })
    }
  }
})
