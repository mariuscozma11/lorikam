import type { MedusaContainer } from "@medusajs/framework/types"
import { sendOrderEmail } from "../../../modules/resend-notification/emails/send-order-email"
import { managedIntentKey } from "../stripe"
import type { CheckoutRow } from "../outbox"
import { reconcileRefunds, runStage } from "../worker"

jest.mock("@medusajs/medusa/core-flows", () => ({
  cancelOrderWorkflow: jest.fn(), capturePaymentWorkflow: jest.fn(),
}))
jest.mock("../../../modules/resend-notification/emails/send-order-email", () => ({
  sendOrderEmail: jest.fn(),
}))

const refund = (id: string, amount: number, status = "succeeded") => ({
  id, amount, status, currency: "ron", created: 1,
})
function setup(reportedRefunds: string[] = []) {
  const row = {
    order_id: "order_test", payment_reference: "pi_test",
    envelope: { amounts: { totalCents: 8500 } }, processor: { reportedRefunds },
  } as CheckoutRow
  const lrk = { refund: jest.fn(), payment: jest.fn() }
  return { row, lrk }
}

test("multiple refunds close the order only when the full amount has been reported", async () => {
  const { row, lrk } = setup()
  const first = refund("re_a", 3400)
  row.processor = await reconcileRefunds(row, [first, refund("re_b", 5100, "pending")], lrk)
  expect(row.processor.terminalStatus).toBeUndefined()
  const all = [first, refund("re_b", 5100)]
  row.processor = await reconcileRefunds(row, all, lrk)
  expect(row.processor.terminalStatus).toBe("refunded")
  expect(lrk.refund).toHaveBeenCalledTimes(2)
  expect(lrk.refund).toHaveBeenLastCalledWith("order_test", {
    eventId: "re_b", amountCents: 5100, reference: "pi_test", currency: "RON",
  })
  expect(lrk.payment).not.toHaveBeenCalled()
  delete row.processor.terminalStatus
  expect((await reconcileRefunds(row, all, lrk)).terminalStatus).toBe("refunded")
  expect(lrk.refund).toHaveBeenCalledTimes(2)
  expect(lrk.payment).not.toHaveBeenCalled()
})

test("one full refund keeps its original payment event", async () => {
  const { row, lrk } = setup()
  expect((await reconcileRefunds(row, [refund("re_full", 8500)], lrk)).terminalStatus).toBe("refunded")
  expect(lrk.payment).toHaveBeenCalledWith("order_test", {
    eventId: "re_full", totalCents: 8500, reference: "pi_test", status: "refunded", currency: "RON",
  })
  expect(lrk.refund).not.toHaveBeenCalled()
})

test("failed final acknowledgement does not change the saved processor", async () => {
  const { row, lrk } = setup(["re_a"])
  lrk.refund.mockRejectedValueOnce(new Error("offline"))
  await expect(reconcileRefunds(row, [refund("re_a", 500), refund("re_b", 8000)], lrk)).rejects.toThrow("offline")
  expect(row.processor).toEqual({ reportedRefunds: ["re_a"] })
})

test("duplicate or incomplete refund history cannot mimic a full refund", async () => {
  const { row, lrk } = setup(["re_a"])
  for (const list of [[refund("re_a", 4250), refund("re_a", 4250)], [refund("re_b", 8500)]]) {
    await expect(reconcileRefunds(row, list, lrk)).rejects.toThrow("stripe_refund_history_inconsistent")
  }
  expect(lrk.refund).not.toHaveBeenCalled()
  expect(lrk.payment).not.toHaveBeenCalled()
})

describe.each(["confirmation", "monitor"] as const)("%s after restart", stage => {
  test.each(["refunded", "canceled", "canceled-full", "partial", "offline", "missing", "stripe-down"])("rechecks %s before sending", async state => {
    const { row, lrk } = setup()
    row.stage = stage
    row.created_at = new Date()
    row.processor = { confirmationStartedAt: Date.now() - 600000, hasAccount: true }
    const full = state === "refunded" || state === "canceled-full"
    let unavailable = ["offline", "missing", "stripe-down"].includes(state)
    const graph = jest.fn(async () => {
      if (unavailable && state === "offline") throw new Error("offline")
      return { data: unavailable ? [] : [{
        status: state.startsWith("canceled") ? "canceled" : "pending", total: 85,
      }] }
    })
    const container = { resolve: () => ({ graph }) } as unknown as MedusaContainer
    const stripe = {
      intent: async () => ({
        id: "pi_test", status: "succeeded", currency: "ron", capture_method: "manual",
        amount: 8500, amount_received: 8500, amount_capturable: 0, metadata: { [managedIntentKey]: "1" },
      }),
      refunds: async () => {
        if (unavailable && state === "stripe-down") throw new Error("offline")
        return full ? [refund("a", 5000), refund("b", 3500)] : [refund("a", 5000)]
      },
    }
    jest.mocked(sendOrderEmail).mockClear().mockResolvedValue(true)
    const client = { ...lrk, capabilities: jest.fn(), importOrder: jest.fn() }
    const retry = unavailable
    if (unavailable) {
      await expect(runStage(container, row, client, stripe)).rejects.toThrow(state === "missing" ? "order_state_unavailable" : "offline")
      expect(sendOrderEmail).not.toHaveBeenCalled()
      expect(row.processor.reportedRefunds).toBeUndefined()
      unavailable = false
    }
    const result = await runStage(container, row, client, stripe)
    const sends = state === "partial" || retry ? 1 : 0
    expect(graph).toHaveBeenCalled()
    expect(sendOrderEmail).toHaveBeenCalledTimes(sends)
    if (stage === "confirmation") expect(result.stage).toBe("monitor")
    expect(result.incident).toBe(state === "canceled" ? "medusa_cancelled_before_full_refund" : null)
    expect(result.processor?.reportedRefunds).toEqual(full ? ["a", "b"] : ["a"])
    expect(result.processor?.terminalStatus).toBe(full ? "refunded" : undefined)
    const events = lrk.refund.mock.calls.map(([, event]) => event.eventId)
    expect(events).toEqual(full ? ["a", "b"] : retry && state !== "stripe-down" ? ["a", "a"] : ["a"])
    await runStage(container, { ...row, ...result }, client, stripe)
    expect(lrk.refund).toHaveBeenCalledTimes(events.length)
    expect(sendOrderEmail).toHaveBeenCalledTimes(sends)
  })
})

test("reversed concurrent snapshots and lost acknowledgments converge by stable event ID", async () => {
  const { row, lrk } = setup()
  const applied = new Map<string, number>()
  let lost = false
  lrk.refund.mockImplementation(async (_id: string, event: { eventId: string; amountCents: number }) => {
    await Promise.resolve()
    if (applied.has(event.eventId)) expect(applied.get(event.eventId)).toBe(event.amountCents)
    applied.set(event.eventId, event.amountCents)
    if (!lost) {
      lost = true
      throw new Error("ack lost")
    }
  })
  const a = refund("a", 2200), b = refund("b", 6300)
  const [lostReply, confirmed] = await Promise.allSettled([
    reconcileRefunds(row, [a, b], lrk), reconcileRefunds(row, [b, a], lrk),
  ])
  expect(lostReply.status).toBe("rejected")
  expect(confirmed).toMatchObject({ status: "fulfilled", value: { terminalStatus: "refunded" } })
  expect(row.processor).toEqual({ reportedRefunds: [] })
  expect((await reconcileRefunds(row, [a, b], lrk)).terminalStatus).toBe("refunded")
  expect([...applied.entries()]).toEqual([["a", 2200], ["b", 6300]])
  expect(lrk.payment).not.toHaveBeenCalled()
})
