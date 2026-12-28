import { createHash } from "node:crypto"
import type { MedusaContainer } from "@medusajs/framework/types"
import { readSourceConfig } from "../lrk-catalog/source"
import { lrkClient } from "./client"
import { checkoutByOrder, pg, type CheckoutRow } from "./outbox"
import { claimStageMail, hasStageCancellation, receiveStagePage, retryWindow, settleStageMail, stageCursor, updateStageMail, type StageMailRow } from "./stage-outbox"
import { prepareStageEmail, stageOrder, StageProviderError, stageResend } from "./stage-mail"
import { parseStagePage, stageCutoff, stageDisposition } from "./stage-protocol"

const waitWindow = 7 * 24 * 60 * 60_000
type Lrk = Pick<ReturnType<typeof lrkClient>, "progress" | "stageEvents">
type Send = ReturnType<typeof stageResend>

function mailOwnsOrder(row: CheckoutRow | undefined, cutoff: Date) {
  return !!row?.processor?.imported && +new Date(row.created_at) >= +cutoff
}

export async function usesLrkStageEmail(container: MedusaContainer, orderId: string) {
  const cutoff = stageCutoff()
  return !!cutoff && mailOwnsOrder(await checkoutByOrder(container, orderId), cutoff)
}

export async function runStageEmail(
  container: MedusaContainer,
  source: { origin: string; cutoff: Date },
  lrk: Lrk,
  send: Send,
) {
  const db = pg(container)
  const logger = container.resolve("logger")
  let after = await stageCursor(db, source)
  for (let pages = 0; pages < 5; pages++) {
    const raw = await lrk.stageEvents(after)
    const page = parseStagePage(raw, after)
    if (!await receiveStagePage(db, source, after, page)) break
    after = page.nextCursor
    if (!page.hasMore) break
  }
  for (let count = 0; count < 10; count++) {
    const item = await claimStageMail(db)
    if (!item) break
    const finish = async (state: StageMailRow["state"], reason: string | null, extra: Partial<StageMailRow> = {}) => {
      const updated = await settleStageMail(db, item, { state, reason, ...extra })
      if (updated && state === "incident") logger.warn(`LRK stage mail ${item.event_id}: ${reason}`)
    }
    const defer = (reason: string) => finish("pending", reason, {
      attempts: item.attempts + 1,
      next_attempt_at: new Date(Date.now() + Math.min(60, 2 ** Math.min(item.attempts, 6)) * 60_000),
    })
    const obsolete = (reason: string) => item.first_send_at
      ? finish("incident", `${reason}_after_uncertain_send`)
      : finish("skipped", reason)

    try {
      if (item.first_send_at && Date.now() - +new Date(item.first_send_at) >= retryWindow) {
        await finish("incident", "provider_outcome_uncertain")
        continue
      }
      if (!item.first_send_at && Date.now() - +new Date(item.received_at) >= waitWindow) {
        await finish("incident", "stage_wait_expired")
        continue
      }
      const checkout = await checkoutByOrder(container, item.order_id)
      if (!checkout?.processor?.imported) {
        await defer("awaiting_import")
        continue
      }
      if (!mailOwnsOrder(checkout, source.cutoff)) {
        await obsolete("checkout_before_activation")
        continue
      }
      const order = await stageOrder(container, item.order_id)
      if (!checkout.envelope || !order?.email || order.email !== checkout.envelope.buyer.email) {
        await finish("incident", "order_recipient_unverified")
        continue
      }
      if (item.stage !== "cancelled" && (order.status === "canceled" || checkout.processor.terminalStatus)) {
        await obsolete("order_ended")
        continue
      }
      if (await hasStageCancellation(db, item)) {
        await obsolete("cancellation_received")
        continue
      }
      if (item.stage !== "cancelled" && !checkout.processor.confirmationSent) {
        await defer("awaiting_confirmation")
        continue
      }
      const body = await prepareStageEmail(container, order, checkout, item)
      const current = await lrk.progress(item.order_id)
      const disposition = stageDisposition({ stage: item.stage, handoffMethod: item.handoff }, current)
      if (disposition === "obsolete") {
        await obsolete("stage_obsolete")
        continue
      }
      if (disposition !== "send" || checkout.envelope.delivery.method !== item.handoff) {
        await defer("progress_unconfirmed")
        continue
      }
      if (await hasStageCancellation(db, item)) {
        await obsolete("cancellation_received")
        continue
      }
      const now = Date.now()
      const firstSend = item.first_send_at ? +new Date(item.first_send_at) : now
      if (now - firstSend >= retryWindow) {
        await finish("incident", "provider_outcome_uncertain")
        continue
      }
      const requestHash = createHash("sha256").update(body).digest("hex")
      if (item.request_hash && item.request_hash !== requestHash) {
        await finish("incident", "provider_request_changed")
        continue
      }
      if (!await updateStageMail(db, item, { first_send_at: new Date(firstSend), request_hash: requestHash })) continue
      const providerId = await send(body, item.event_id)
      await finish("sent", null, { provider_id: providerId })
    } catch (error) {
      if (error instanceof StageProviderError && !error.retryable) {
        await finish("incident", "provider_rejected")
      } else {
        await defer("stage_retry")
      }
    }
  }
}

export async function processLrkStageEmail(container: MedusaContainer) {
  const cutoff = stageCutoff()
  const logger = container.resolve("logger")
  if (!cutoff) {
    if (process.env.LRK_WEBSITE_STAGE_EMAIL_ENABLED === "true") logger.warn("LRK stage mail: invalid activation cutoff")
    return
  }
  const apiKey = process.env.RESEND_API_KEY
  const origin = process.env.STOREFRONT_URL?.trim()
  if (!apiKey || !origin || !/^https:\/\/[^/]+\/?$/.test(origin)) {
    logger.warn("LRK stage mail: missing provider or HTTPS storefront configuration")
    return
  }
  try {
    const storefront = new URL(origin)
    if (storefront.username || storefront.password || storefront.search || storefront.hash || storefront.pathname !== "/") {
      logger.warn("LRK stage mail: invalid storefront origin")
      return
    }
    const source = readSourceConfig()
    await runStageEmail(container, { origin: source.origin, cutoff }, lrkClient(source), stageResend(apiKey))
  } catch {
    // Network and database errors can carry request data. Log a fixed code only.
    logger.warn("LRK stage mail: tick failed")
  }
}
