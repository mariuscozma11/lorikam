
import type { MedusaContainer } from "@medusajs/framework/types"
import { capturePaymentWorkflow, cancelOrderWorkflow } from "@medusajs/medusa/core-flows"
import { lrkClient, LrkRequestError } from "./client"
import { getOrderState, orderFromCart, OrderInvariantError, cents } from "./order"
import { claimCheckout, pg, settleCheckout, type CheckoutRow } from "./outbox"
import { captureAllowance, managedIntentKey, stripeReader, StripeReadError, type StripeIntent, type StripeRefund } from "./stripe"
import { guestToken, newGuestGrant } from "./guest"
import { sendOrderEmail } from "../../modules/resend-notification/emails/send-order-email"
import { storefrontUrl } from "../../modules/resend-notification/emails/public-urls"
import { TEMPLATES } from "../../modules/resend-notification/emails/templates"

const later = (ms: number) => new Date(Date.now() + ms)
const incident = (message: string): never => { throw new OrderInvariantError(message) }

function matchAmount(row: CheckoutRow, intent: StripeIntent) {
  if (intent.id !== row.payment_reference || intent.currency !== "ron" ||
      intent.capture_method !== "manual" || intent.metadata?.[managedIntentKey] !== "1" ||
      intent.amount !== row.envelope?.amounts.totalCents) incident("stripe_intent_mismatch")
}

type Lrk = Pick<ReturnType<typeof lrkClient>, "capabilities" | "importOrder" | "payment" | "refund">
type Stripe = ReturnType<typeof stripeReader>

export async function reconcileRefunds(row: CheckoutRow, refunds: StripeRefund[], lrk: Pick<Lrk, "payment" | "refund">) {
  const processor = { ...row.processor }
  const total = row.envelope!.amounts.totalCents
  const succeeded = refunds.filter(refund => refund.status === "succeeded")
  const ids = new Set(succeeded.map(refund => refund.id))
  const refunded = succeeded.reduce((sum, refund) => sum + refund.amount, 0)
  if (ids.size !== succeeded.length || succeeded.some(refund => typeof refund.id !== "string" || !refund.id.trim()) ||
      processor.reportedRefunds?.some(id => !ids.has(id))) incident("stripe_refund_history_inconsistent")
  if (succeeded.some(refund => refund.currency !== "ron" || !Number.isSafeInteger(refund.amount) || refund.amount <= 0) ||
      refunded > total) incident("invalid_stripe_refund_amount")
  const reported = new Set(processor.reportedRefunds ?? [])
  for (const refund of succeeded) {
    if (reported.has(refund.id)) continue
    if (refund.amount === total && succeeded.length === 1 && reported.size === 0) {
      await lrk.payment(row.order_id!, {
        eventId: refund.id, status: "refunded", reference: row.payment_reference, totalCents: total, currency: "RON",
      })
    } else {
      await lrk.refund(row.order_id!, {
        eventId: refund.id, reference: row.payment_reference, amountCents: refund.amount, currency: "RON",
      })
    }
    reported.add(refund.id)
  }
  // Only after every successful refund has been acknowledged by LRK, including replays.
  if (refunded === total && refunded > 0) processor.terminalStatus = "refunded"
  processor.reportedRefunds = [...reported]
  return processor
}

export async function runStage(container: MedusaContainer, row: CheckoutRow, lrk: Lrk, stripe: Stripe): Promise<Partial<CheckoutRow>> {
  const processor = { ...row.processor }
  const reference = row.payment_reference
  const total = row.envelope?.amounts.totalCents
  switch (row.stage) {
    case "waiting_order": {
      const order = await orderFromCart(container, row.id, reference)
      if (!order) {
        if (Date.now() - new Date(row.created_at).getTime() > 30 * 60_000) {
          return { stage: "incident", incident: "authorization_without_medusa_order", processor: { ...processor, resumeStage: row.stage } }
        }
        return { next_attempt_at: later(15_000) }
      }
      return {
        stage: order.cancelled ? "cancel" : "import",
        order_id: order.payload.externalId, envelope: order.payload,
        processor: { paymentId: order.paymentId, hasAccount: order.hasAccount, country: order.country },
      }
    }
    case "import": {
      const intent = await stripe.intent(reference)
      matchAmount(row, intent)
      const current = await getOrderState(container, row.order_id!)
      if (!current) return incident("missing_medusa_order")
      const lost = current.cancelled || intent.status === "canceled" || intent.status === "requires_payment_method"
      if (lost && !processor.importAttempted) return { stage: "cancel", incident: "stripe_authorization_lost" }
      if (!lost && (intent.status !== "requires_capture" || intent.amount_capturable !== total)) {
        if (intent.status === "succeeded") return incident("stripe_captured_before_lrk_acceptance")
        throw new StripeReadError(503)
      }
      await lrk.capabilities()
      // Persist the attempt before sending so a lost response is reconciled with the same document and ID.
      if (!processor.importAttempted) return { processor: { ...processor, importAttempted: true } }
      try {
        await lrk.importOrder(row.envelope!)
      } catch (error) {
        if (error instanceof LrkRequestError && [400, 409, 422].includes(error.status)) {
          return { stage: "cancel", incident: `lrk_order_refused_${error.status}` }
        }
        throw error
      }
      return { stage: lost ? "cancel" : "capture", processor: { ...processor, imported: true } }
    }
    case "capture": {
      const intent = await stripe.intent(reference)
      matchAmount(row, intent)
      if (intent.status === "canceled" || intent.status === "requires_payment_method") {
        return { stage: "cancel", incident: "stripe_authorization_lost" }
      }
      if (intent.status !== "succeeded" &&
          (intent.status !== "requires_capture" || intent.amount_capturable !== total)) throw new StripeReadError(503)
      const current = await getOrderState(container, row.order_id!)
      if (!current) return incident("missing_medusa_order")
      if (current.cancelled) {
        if (intent.status === "succeeded" && intent.amount_received === total) {
          return { stage: "paid", incident: "medusa_cancelled_after_capture" }
        }
        return { stage: "cancel", incident: "medusa_cancelled_before_capture" }
      }
      if (cents(current.total) !== total) return incident("medusa_total_changed_after_import")
      await captureAllowance.run(reference, () => capturePaymentWorkflow(container).run({
        input: { payment_id: processor.paymentId! },
      }))
      const captured = await stripe.intent(reference)
      if (captured.status !== "succeeded" || captured.amount_received !== total) {
        if (captured.status === "succeeded") return incident("stripe_captured_amount_mismatch")
        throw new StripeReadError(503)
      }
      return { stage: "paid" }
    }
    case "paid": {
      await lrk.payment(row.order_id!, {
        eventId: `${reference}:paid`, status: "paid", reference, totalCents: total, currency: "RON",
      })
      return { stage: "confirmation", ...(processor.hasAccount === false && !row.guest_nonce ? newGuestGrant() : {}) }
    }
    case "confirmation":
    case "monitor": {
      if (row.stage === "confirmation" && !processor.confirmationStartedAt) {
        return { processor: { ...processor, confirmationStartedAt: Date.now() } }
      }
      // The persisted confirmation marker may predate a cancellation or refund.
      // Recheck the same payment and order state on every delivery attempt.
      const intent = await stripe.intent(reference)
      matchAmount(row, intent)
      if (intent.status !== "succeeded" || intent.amount_received !== total) return incident("stripe_paid_state_changed")
      const refunds = await stripe.refunds(reference)
      const next = await reconcileRefunds(row, refunds, lrk)
      const failed = refunds.some(refund => ["failed", "canceled"].includes(refund.status))
      const ended = await getOrderState(container, row.order_id!)
      if (!ended) throw new Error("order_state_unavailable")
      const cancelledWithFunds = ended.cancelled &&
        refunds.filter(refund => refund.status === "succeeded").reduce((sum, refund) => sum + refund.amount, 0) !== total
      const mail = !next.terminalStatus && !ended.cancelled && !processor.confirmationSent && (processor.confirmationAttempts ?? 0) < 10
        ? await sendConfirmation(container, { ...row, processor: next }) : {}
      const age = Date.now() - new Date(row.created_at).getTime()
      return { ...(row.stage === "confirmation" ? { stage: "monitor" as const } : {}),
        processor: next, next_attempt_at: later(row.stage === "confirmation" || age < 24 * 60 * 60_000 ? 5 * 60_000 : age < 7 * 24 * 60 * 60_000 ? 60 * 60_000 : 24 * 60 * 60_000),
        ...mail, incident: failed ? "stripe_refund_failed" : cancelledWithFunds ? "medusa_cancelled_before_full_refund" :
          mail.incident ?? (!next.confirmationSent && (next.confirmationAttempts ?? 0) >= 10 ? next.confirmationIssue ?? "confirmation_failed" : null) }
    }
    case "cancel": {
      const intent = await stripe.intent(reference)
      matchAmount(row, intent)
      if (intent.status === "succeeded" || intent.amount_received > 0) return incident("cannot_cancel_captured_payment")
      const order = await getOrderState(container, row.order_id!)
      if (!order?.cancelled) {
        await cancelOrderWorkflow(container).run({ input: { order_id: row.order_id! } })
      }
      const cancelled = await stripe.intent(reference)
      if (cancelled.status !== "canceled") throw new StripeReadError(503)
      if (processor.imported) {
        await lrk.payment(row.order_id!, {
          eventId: `${reference}:cancelled`, status: "cancelled", reference, totalCents: total, currency: "RON",
        })
      }
      return { stage: "rejected" }
    }
    default:
      return incident("unexpected_checkout_stage")
  }
}

async function sendConfirmation(container: MedusaContainer, row: CheckoutRow): Promise<Partial<CheckoutRow>> {
  const processor = { ...row.processor }
  if (!processor.confirmationStartedAt || Date.now() - processor.confirmationStartedAt >= 23 * 60 * 60_000) {
    return { processor: { ...processor, confirmationAttempts: 10, confirmationIssue: "confirmation_outcome_uncertain" },
      incident: "confirmation_outcome_uncertain" }
  }
  try {
    const token = guestToken(row)
    if (processor.hasAccount === false && !token) return incident("missing_guest_signing_secret")
    const sent = await sendOrderEmail(container, row.order_id!, TEMPLATES.ORDER_PLACED, {
      progress_url: token
        ? storefrontUrl(`/${processor.country ?? "ro"}/order-progress#${token}`)
        : storefrontUrl(`/${processor.country ?? "ro"}/account/orders/details/${encodeURIComponent(row.order_id!)}`),
    }, `lorikam:lrk:confirmation:${row.order_id}`)
    if (!sent) return incident("missing_confirmation_recipient")
    return { processor: { ...processor, confirmationSent: true }, incident: null }
  } catch {
    return { processor: { ...processor, confirmationAttempts: (processor.confirmationAttempts ?? 0) + 1 },
      incident: "confirmation_failed" }
  }
}

export async function processLrkWebsiteOrders(container: MedusaContainer) {
  const db = pg(container)
  for (const monitoring of [false, true]) {
    const batch = monitoring ? 10 : 25
    for (let i = 0; i < batch; i++) {
      const row = await claimCheckout(db, monitoring)
      if (!row) break
      try {
        await settleCheckout(db, row, await runStage(container, row, lrkClient(), stripeReader()))
      } catch (error) {
        const permanent = error instanceof OrderInvariantError ||
          (error instanceof LrkRequestError && !error.retryable) ||
          (error instanceof StripeReadError && error.status < 500 && error.status !== 429)
        const reason = error instanceof OrderInvariantError ? error.message
          : error instanceof StripeReadError || error instanceof LrkRequestError ? error.message
          : "checkout_operation_failed"
        const attempts = row.attempts + 1
        await settleCheckout(db, row, {
          attempts, incident: reason,
          ...(!monitoring && (permanent || attempts >= 20)
            ? { stage: "incident", processor: { ...row.processor, resumeStage: row.stage } }
            : { next_attempt_at: later(Math.min(60 * 60_000, 10_000 * 2 ** Math.min(attempts - 1, 10))) }),
        })
      }
    }
  }
}
