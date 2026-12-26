
import type { MedusaContainer } from "@medusajs/framework/types"
import { orderEnvelope, getOrderState, orderFromCart } from "../order"
import { activeStripeSession, ORIGIN_KEY, parsePersonalization } from "../cart"
import { lrkClient, LrkRequestError } from "../client"
import { guestToken, verifyGuestToken } from "../guest"
import { ownedWebsiteOrder, pdfBytes } from "../access"
import type { CheckoutRow } from "../outbox"
import { captureAllowance, managedIntentKey, stripeReader, type StripeIntent } from "../stripe"
import { runStage } from "../worker"
import { cancelOrderWorkflow, capturePaymentWorkflow } from "@medusajs/medusa/core-flows"
import { sendOrderEmail } from "../../../modules/resend-notification/emails/send-order-email"

jest.mock("../order", () => ({
  ...jest.requireActual("../order"),
  getOrderState: jest.fn(),
  orderFromCart: jest.fn(),
}))
jest.mock("@medusajs/medusa/core-flows", () => ({
  cancelOrderWorkflow: jest.fn(),
  capturePaymentWorkflow: jest.fn(),
}))
jest.mock("../../../modules/resend-notification/emails/send-order-email", () => ({
  sendOrderEmail: jest.fn(),
}))

const container = {} as MedusaContainer
const reference = "pi_synthetic"
const version = "1".repeat(64)
const party = { first_name: "Test", last_name: "QA", address_1: "Sintetic 1", city: "Oradea", postal_code: "410000", country_code: "ro" }
const order = {
  id: "order_synthetic", display_id: 18, status: "pending", email: "qa@example.test", currency_code: "ron",
  billing_address: party, shipping_address: party, metadata: { is_company: true, company_name: "QA SRL", company_cui: "12345678", company_reg_com: "J01/1/2020" },
  items: [{ id: "ordli_synthetic", variant_id: "variant_1", quantity: 2, total: "200.00",
    metadata: { [ORIGIN_KEY]: { listingId: "listing", variantId: version, contentVersion: version, personalization: { name: "QA" } } } }],
}
const amounts = { total: "210.00", tax_total: "36.45", shipping_total: "15.00" }
const envelope = orderEnvelope(order, amounts, reference, false)

function row(stage: CheckoutRow["stage"], change: Partial<CheckoutRow> = {}): CheckoutRow {
  return {
    id: "cart_synthetic", payment_reference: reference, order_id: order.id, stage, envelope,
    processor: { paymentId: "pay_synthetic", hasAccount: true }, created_at: new Date(), updated_at: new Date(),
    attempts: 0, next_attempt_at: new Date(), lease: "lease", lease_until: new Date(),
    guest_nonce: null, guest_expires_at: null, incident: null, ...change,
  }
}
function intent(status = "requires_capture"): StripeIntent {
  return {
    id: reference, status, currency: "ron", capture_method: "manual", amount: 21000,
    amount_received: status === "succeeded" ? 21000 : 0, amount_capturable: status === "requires_capture" ? 21000 : 0,
    metadata: { [managedIntentKey]: "1" },
  }
}
function services() {
  const lrk = { capabilities: jest.fn(), importOrder: jest.fn(), payment: jest.fn(), refund: jest.fn(),
    progress: jest.fn(), invoice: jest.fn(), invoicePdf: jest.fn() } satisfies ReturnType<typeof lrkClient>
  const stripe = { intent: jest.fn().mockResolvedValue(intent()), refunds: jest.fn().mockResolvedValue([]) } satisfies ReturnType<typeof stripeReader>
  return { lrk, stripe }
}
beforeEach(() => {
  jest.resetAllMocks()
  jest.mocked(getOrderState).mockResolvedValue({ cancelled: false, total: 210 })
})

it("keeps origin snapshots and legacy company billing while sending integer cents", () => {
  expect(envelope.billing).toEqual({ kind: "company", legalName: "QA SRL", taxId: "12345678", registration: "J01/1/2020" })
  expect(envelope.amounts).toEqual({ currency: "RON", totalCents: 21000, itemsCents: 20000,
    shippingCents: 1500, discountCents: 500, taxCents: 3645 })
  expect(envelope.items[0].personalization).toEqual({ name: "QA" })
  expect(() => orderEnvelope({ ...order, items: [{ ...order.items[0], metadata: {} }] }, amounts, reference, false)).toThrow()
  expect(parsePersonalization({ name: " QA " }, ["name"])).toEqual({ name: "QA" })
  expect(() => parsePersonalization({ name: "QA" }, [])).toThrow()
  expect(() => activeStripeSession({ id: "cart", currency_code: "ron", total: 1 })).toThrow()
})

it("negotiates the exact LRK v2 feature set with a backend bearer", async () => {
  const fetcher = jest.fn()
    .mockResolvedValueOnce(Response.json({ version: 1, features: ["billing", "invoice", "refunds"] }))
    .mockResolvedValueOnce(Response.json({ version: 2, features: ["billing", "invoice", "refunds"] }))
  const lrk = lrkClient({ origin: "http://127.0.0.1:7771", token: "synthetic" }, fetcher)
  await expect(lrk.capabilities()).rejects.toMatchObject({ status: 422 })
  await lrk.capabilities()
  expect(fetcher.mock.calls[0][0].pathname).toBe("/website-integration/v1/capabilities")
  expect(fetcher.mock.calls[0][1].headers.Authorization).toBe("Bearer synthetic")
})

it("persists an attempted import before calling LRK and reports expiry after a lost response", async () => {
  const { lrk, stripe } = services()
  const original = row("import")
  const attempted = { ...original, ...await runStage(container, original, lrk, stripe) }
  expect(attempted.processor?.importAttempted).toBe(true)
  expect(lrk.importOrder).not.toHaveBeenCalled()
  lrk.importOrder.mockRejectedValueOnce(new LrkRequestError(503, "orders"))
  await expect(runStage(container, attempted, lrk, stripe)).rejects.toMatchObject({ status: 503 })
  stripe.intent.mockResolvedValue(intent("canceled"))
  const after = { ...attempted, ...await runStage(container, attempted, lrk, stripe) }
  expect(lrk.importOrder.mock.calls).toEqual([[envelope], [envelope]])
  expect(after.stage).toBe("cancel")
  expect(after.processor?.imported).toBe(true)
  jest.mocked(cancelOrderWorkflow).mockReturnValue({ run: jest.fn() } as never)
  expect(await runStage(container, after, lrk, stripe)).toMatchObject({ stage: "rejected" })
  expect(lrk.payment).toHaveBeenCalledWith(order.id, expect.objectContaining({ eventId: reference + ":cancelled" }))
  expect(capturePaymentWorkflow).not.toHaveBeenCalled()
})

it("refuses capture when LRK rejects the order or Medusa cancels before capture", async () => {
  const { lrk, stripe } = services()
  lrk.importOrder.mockRejectedValue(new LrkRequestError(409, "orders"))
  expect(await runStage(container, row("import", { processor: { importAttempted: true } }), lrk, stripe))
    .toMatchObject({ stage: "cancel", incident: "lrk_order_refused_409" })
  jest.mocked(getOrderState).mockResolvedValue({ cancelled: true, total: 210 })
  expect(await runStage(container, row("capture"), lrk, stripe)).toMatchObject({ stage: "cancel" })
  expect(capturePaymentWorkflow).not.toHaveBeenCalled()
  stripe.intent.mockResolvedValue(intent("succeeded"))
  expect(await runStage(container, row("capture"), lrk, stripe)).toMatchObject({ stage: "paid", incident: "medusa_cancelled_after_capture" })
})

it("reconciles an already captured Stripe intent with the persisted Medusa payment", async () => {
  const { lrk, stripe } = services()
  stripe.intent.mockResolvedValue(intent("succeeded"))
  const capture = jest.fn().mockImplementation(() => expect(captureAllowance.getStore()).toBe(reference))
  jest.mocked(capturePaymentWorkflow).mockReturnValue({ run: capture } as never)
  expect(await runStage(container, row("capture"), lrk, stripe)).toMatchObject({ stage: "paid" })
  expect(capture).toHaveBeenCalledWith({ input: { payment_id: "pay_synthetic" } })
  expect(lrk.payment).not.toHaveBeenCalled()
})

it("reports refunds while confirmation is failing and skips a previously reported refund", async () => {
  const { lrk, stripe } = services()
  stripe.intent.mockResolvedValue(intent("succeeded"))
  stripe.refunds.mockResolvedValue([{ id: "re_synthetic", amount: 700, currency: "ron", status: "succeeded", created: 1 }])
  jest.mocked(sendOrderEmail).mockRejectedValue(new Error("synthetic transport"))
  const pending = row("confirmation")
  const attempted = { ...pending, ...await runStage(container, pending, lrk, stripe) }
  expect(attempted.processor?.confirmationStartedAt).toBeGreaterThan(0)
  expect(sendOrderEmail).not.toHaveBeenCalled()
  const monitor = { ...attempted, ...await runStage(container, attempted, lrk, stripe) }
  expect(monitor).toMatchObject({ stage: "monitor", incident: "confirmation_failed" })
  const settled = { ...monitor, ...await runStage(container, monitor, lrk, stripe) }
  await runStage(container, settled, lrk, stripe)
  expect(lrk.refund).toHaveBeenCalledTimes(1)
  expect(lrk.refund).toHaveBeenCalledWith(order.id, { eventId: "re_synthetic", reference, amountCents: 700, currency: "RON" })
})

it("stops automatic email delivery past the provider deduplication window while keeping monitoring", async () => {
  const { lrk, stripe } = services()
  const awaiting = row("confirmation", { processor: { confirmationStartedAt: Date.now() - 24 * 60 * 60_000 } })
  expect(await runStage(container, awaiting, lrk, stripe)).toMatchObject({
    stage: "monitor", incident: "confirmation_outcome_uncertain",
  })
  expect(sendOrderEmail).not.toHaveBeenCalled()
})

it("isolates guest grants by order and expiration and rejects revoked grants", () => {
  const grant = row("monitor", { processor: { hasAccount: false }, guest_nonce: "synthetic",
    guest_expires_at: new Date(5000) })
  const token = guestToken(grant, "fixture-secret")!
  expect(verifyGuestToken(token, grant, 1000, "fixture-secret")).toBe(true)
  expect(verifyGuestToken(token, { ...grant, order_id: "order_other" }, 1000, "fixture-secret")).toBe(false)
  expect(verifyGuestToken(token, grant, 5000, "fixture-secret")).toBe(false)
  expect(verifyGuestToken(token, { ...grant, guest_nonce: null }, 1000, "fixture-secret")).toBe(false)
})

it("checks account ownership before reading the queue and validates the PDF body", async () => {
  const graph = jest.fn().mockResolvedValue({ data: [] })
  const scope = { resolve: jest.fn().mockReturnValue({ graph }) } as unknown as MedusaContainer
  await expect(ownedWebsiteOrder(scope, order.id)).resolves.toBeUndefined()
  await expect(ownedWebsiteOrder(scope, order.id, "cus_other")).resolves.toBeUndefined()
  expect(graph).toHaveBeenCalledWith(expect.objectContaining({ filters: { id: order.id, customer_id: "cus_other" } }))
  expect(scope.resolve).toHaveBeenCalledTimes(1)
  await expect(pdfBytes(new Response("%PDF-1.7 synthetic"))).resolves.toEqual(Buffer.from("%PDF-1.7 synthetic"))
  await expect(pdfBytes(new Response("<html>wrong</html>"))).rejects.toThrow("Invalid LRK invoice format")
})
