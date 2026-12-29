import type { StageMailRow } from "../stage-outbox"
import type { MedusaContainer } from "@medusajs/framework/types"
import type { CheckoutRow } from "../outbox"
import { parseStagePage, stageCutoff, stageDisposition } from "../stage-protocol"
import { stageEmailContent, stageProgressUrl, stageResend } from "../stage-mail"
import { usesLrkStageEmail } from "../stage-worker"
import { brandAttachments, previewBrandImages } from "../../../modules/resend-notification/emails/brand-images"
import { renderEmail, TEMPLATES } from "../../../modules/resend-notification/emails/templates"

const sample = {
  eventId: "a".repeat(64), externalId: "order_example", sequence: 6, stage: "ready",
  occurredAt: "2026-12-01T10:00:00.000Z", handoffMethod: "pickup",
} as const

test("stage feed is opt-in, validates cutoff and checks monotonic cursor and status", () => {
  expect(stageCutoff({})).toBeUndefined()
  for (const value of ["2026-02-31T10:00:00Z", "2026-11-30T24:00:00Z", "2026-11-30T23:60:00Z",
    "2026-11-30T10:00:00+00:00", "2026-11-30T10:00:00Z\n"]) {
    expect(stageCutoff({ LRK_WEBSITE_STAGE_EMAIL_ENABLED: "true", LRK_WEBSITE_STAGE_EMAIL_START_AT: value })).toBeUndefined()
    expect(() => parseStagePage({ version: 1, events: [{ ...sample, occurredAt: value }], nextCursor: 6, hasMore: false }, 0))
      .toThrow("stage_page_invalid")
  }
  expect(stageCutoff({ LRK_WEBSITE_STAGE_EMAIL_ENABLED: "true", LRK_WEBSITE_STAGE_EMAIL_START_AT: "2028-02-29T23:59:59Z" })?.toISOString())
    .toBe("2028-02-29T23:59:59.000Z")
  expect(stageCutoff({ LRK_WEBSITE_STAGE_EMAIL_ENABLED: "true", LRK_WEBSITE_STAGE_EMAIL_START_AT: sample.occurredAt })?.toISOString()).toBe(sample.occurredAt)
  const page = { version: 1, events: [sample], nextCursor: 6, hasMore: false }
  expect(parseStagePage(page, 4).events).toEqual([sample])
  expect(() => parseStagePage(page, 6)).toThrow("stage_sequence_invalid")
  expect(() => parseStagePage({ ...page, nextCursor: 8 }, 4)).toThrow("stage_cursor_invalid")
  expect(() => parseStagePage({ ...page, events: [{ ...sample, stage: "placed" }] }, 4)).toThrow("stage_page_invalid")
  const progress = (status: string, state = "current") => ({
    status, handoffMethod: "pickup", stages: [{ label: status, state }],
  })
  expect(stageDisposition(sample, progress("Gata de ridicare"))).toBe("send")
  expect(stageDisposition(sample, progress("Anulată"))).toBe("obsolete")
  expect(stageDisposition(sample, progress("Finalizată", "skipped"))).toBe("inconsistent")
  expect(stageDisposition(sample, progress("În producție"))).toBe("wait")
})

test("legacy status notifications are untouched while stage ownership is off", async () => {
  const prior = process.env.LRK_WEBSITE_STAGE_EMAIL_ENABLED
  delete process.env.LRK_WEBSITE_STAGE_EMAIL_ENABLED
  const resolve = jest.fn()
  try {
    expect(await usesLrkStageEmail({ resolve } as unknown as MedusaContainer, "order_example")).toBe(false)
    expect(resolve).not.toHaveBeenCalled()
  } finally {
    if (prior !== undefined) process.env.LRK_WEBSITE_STAGE_EMAIL_ENABLED = prior
  }
})

test("account link is order-specific and expired or revoked guests get no link", () => {
  const base = { order_id: "order_example", processor: { hasAccount: true, country: "ro" } }
  expect(stageProgressUrl(base as CheckoutRow)).toContain("/ro/account/orders/details/order_example")
  const guest = { ...base, processor: { hasAccount: false }, guest_nonce: "synthetic", guest_expires_at: new Date(0) }
  expect(stageProgressUrl(guest as CheckoutRow)).toBeUndefined()
  expect(stageProgressUrl({ ...guest, guest_nonce: null, guest_expires_at: new Date(Date.now() + 100_000) } as CheckoutRow)).toBeUndefined()
})

test.each(Object.values(TEMPLATES))("%s uses the B2B brand assets and wrap-friendly public footer", (template) => {
  const { html } = renderEmail(template, { order: { id: "order_example", display_id: 8 }, overrides: { company_email: "ajutor@example.invalid" } })
  expect(html).toContain('alt="Lorikam – Forge Your Legacy"')
  expect(html).toContain("width:100%")
  expect(html).toContain("overflow-wrap:anywhere")
  expect(html).toContain("border-left:3px")
  expect(html).toContain("tel:+40728029477")
  expect(html).toContain("https://wa.me/40728029477")
  expect(html).toContain("mailto:ajutor@example.invalid")
  expect(html).toContain("https://www.facebook.com/lorikam")
  expect(html).toContain("https://www.instagram.com/lorikamsport")
  expect(html).toContain("https://www.tiktok.com/@lorikam")
  expect(html.match(/src="cid:/g)).toHaveLength(7)
  expect(previewBrandImages(html).match(/src="data:image\/png;base64,/g)).toHaveLength(7)
  for (const asset of brandAttachments) {
    expect(html).toContain('src="cid:' + asset.contentId + '"')
    expect(Buffer.from(asset.content, "base64").subarray(0, 8).toString("hex")).toBe("89504e470d0a1a0a")
  }
})

test("Resend uses the event id, a bounded request and requires an accepted provider ID", async () => {
  const transport = jest.fn(async (_input: unknown, _options: RequestInit) => Response.json({}))
  const send = stageResend("synthetic", transport)
  await expect(send("{}", sample.eventId)).rejects.toMatchObject({ retryable: true })
  expect(transport.mock.calls[0][1].headers).toMatchObject({ "Idempotency-Key": sample.eventId })
  expect(transport.mock.calls[0][1].signal).toBeInstanceOf(AbortSignal)
})

test.each([
  ["validated", true, "validat comanda"],
  ["production", true, "Am început să lucrăm la produsele din comanda ta."],
  ["packing", true, "etapa de ambalare"],
  ["ready", false, "gata de ridicare"],
  ["completed", false, "Comanda <strong>#TEST-1042</strong> a fost finalizată."],
  ["cancelled", false, "ne poți răspunde la acest email."],
] as const)("customer links for %s", (stage, showLink, text) => {
  const checkout = { order_id: "order_example", envelope: { orderNumber: "TEST-1042" }, processor: { hasAccount: true } }
  const { html } = stageEmailContent({ stage, handoff: "pickup" } as StageMailRow, checkout as CheckoutRow, "George", "test@example.com")
  expect(html).toContain(text)
  expect(html.includes("/account/orders/details/")).toBe(showLink)
  expect(html.includes("Urmărește progresul comenzii")).toBe(showLink)
})

test("invoice links to the authenticated PDF by internal ID, never by display number", () => {
  const { html } = renderEmail(TEMPLATES.INVOICE_ISSUED, { order: { id: "order_example", display_id: "TEST-1042" } })
  expect(html).toContain('/api/lrk-orders/order_example/invoice"')
  expect(html).toContain("Comenzi → <strong>#TEST-1042</strong>")
  expect(() => renderEmail(TEMPLATES.INVOICE_ISSUED, { order: { id: "../x", display_id: 8 } })).toThrow()
})

test("each AWB keeps its own carrier link without sign-in or unsafe fallback", () => {
  const { html } = renderEmail(TEMPLATES.ORDER_SHIPPED, {
    order: { items: [{ product_title: "Tricou VLBL", quantity: 1 }] },
    tracking_numbers: ["ONE", "TWO", "THREE", "FOUR"],
    tracking_urls: [null, "https://www.cargus.ro/test?awb=TWO", "https://sameday.ro.evil.invalid/THREE", "https://sameday.ro/test/FOUR"],
  })
  expect(html).toContain("vor apărea")
  expect(html.match(/Urmărește livrarea/g)).toHaveLength(2)
  expect(html).toContain('TWO</strong><br/><a href="https://www.cargus.ro/test?awb=TWO"')
  expect(html).toContain('FOUR</strong><br/><a href="https://sameday.ro/test/FOUR"')
  expect(html).not.toContain("evil.invalid")
  expect(html).not.toContain("Tricou VLBL")
  expect(html).toContain("Urmărește livrarea</a></p><p>Echipa Lorikam</p>")
})
