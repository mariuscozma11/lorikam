import type { MedusaContainer } from "@medusajs/framework/types"
import { ContainerRegistrationKeys } from "@medusajs/framework/utils"
import { brandAttachments } from "../../modules/resend-notification/emails/brand-images"
import { loadEmailOverrides } from "../../modules/resend-notification/emails/load-overrides"
import { contactAddress, escapeHtml, layout, pickupBlock } from "../../modules/resend-notification/emails/templates"
import { storefrontUrl } from "../../modules/resend-notification/emails/public-urls"
import { senderFrom } from "../../modules/resend-notification/service"
import { guestToken } from "./guest"
import type { CheckoutRow } from "./outbox"
import type { StageMailRow } from "./stage-outbox"

type Order = {
  status: string
  email?: string | null
  shipping_address?: { first_name?: string | null } | null
}

export async function stageOrder(container: MedusaContainer, orderId: string): Promise<Order | undefined> {
  const { data: [order] } = await container.resolve(ContainerRegistrationKeys.QUERY).graph({
    entity: "order", fields: ["id", "status", "email", "shipping_address.first_name"],
    filters: { id: orderId },
  })
  return order
}

export function stageProgressUrl(row: CheckoutRow, now = Date.now()) {
  if (!row.order_id) return
  const country = /^[a-z]{2}$/.test(row.processor?.country ?? "") ? row.processor!.country : "ro"
  if (row.processor?.hasAccount === true) {
    return storefrontUrl(`/${country}/account/orders/details/${encodeURIComponent(row.order_id)}`)
  }
  if (row.processor?.hasAccount === false && row.guest_expires_at && +new Date(row.guest_expires_at) > now) {
    const token = guestToken(row)
    if (token) return storefrontUrl(`/${country}/order-progress#${token}`)
  }
}

export function stageEmailContent(row: StageMailRow, checkout: CheckoutRow, name: string | null | undefined, contact: string) {
  const reference = `<strong>#${escapeHtml(checkout.envelope?.orderNumber)}</strong>`
  const readyPickup = row.stage === "ready" && row.handoff === "pickup"
  const [heading, text] = {
    validated: ["Comanda ta a fost validată", `Am verificat detaliile și ți-am validat comanda ${reference}.`],
    production: ["Comanda ta a intrat în producție", `Am început să lucrăm la produsele din comanda ta.`],
    packing: ["Îți pregătim comanda pentru predare", `Comanda ${reference} este în etapa de ambalare.`],
    ready: readyPickup
      ? ["Comanda ta este gata de ridicare", `Comanda ${reference} e pregătită și te așteaptă.`]
      : ["Comanda ta este gata de livrare", `Am terminat de ambalat comanda ${reference}. E gata de predare către curier.`],
    completed: ["Comanda ta a fost finalizată", `Comanda ${reference} a fost finalizată.`],
    cancelled: ["Comanda ta a fost anulată", `Îți scriem să te anunțăm că am anulat comanda ${reference}. Pentru mai multe informații, ne poți răspunde la acest email.`],
  }[row.stage]
  const due = row.due_date && row.stage !== "completed" && row.stage !== "cancelled" && !readyPickup
    ? `<p><strong>${row.handoff === "pickup" ? "Termen estimat de ridicare" : "Termen estimat de livrare"}: ${escapeHtml(row.due_date.split("-").reverse().join("."))}</strong></p>`
    : ""
  const url = ["ready", "completed", "cancelled"].includes(row.stage) ? undefined : stageProgressUrl(checkout)
  return {
    subject: `${heading} | Lorikam`,
    html: layout(heading, `
      <h1 style="margin:0 0 16px;font-size:22px;">${heading}</h1>
      <p>${name ? `Salut, ${escapeHtml(name)}!` : "Salut!"}</p>
      <p>${text}</p>
      ${due}
      ${readyPickup ? pickupBlock() : ""}
      ${url ? `<p><a href="${escapeHtml(url)}">Urmărește progresul comenzii</a></p>` : ""}
      <p>Echipa Lorikam</p>`, contact),
  }
}

export async function prepareStageEmail(container: MedusaContainer, order: Order, checkout: CheckoutRow, row: StageMailRow) {
  const overrides = await loadEmailOverrides(container)
  const replyTo = overrides.email_reply_to?.trim() || overrides.company_email?.trim()
  return JSON.stringify({
    from: senderFrom(overrides) ?? (process.env.RESEND_FROM || "Lorikam <onboarding@resend.dev>"),
    to: [order.email],
    attachments: brandAttachments.map(({ filename, content, contentId, contentType }) => ({
      filename, content, content_id: contentId, content_type: contentType,
    })),
    ...(replyTo ? { reply_to: replyTo } : {}),
    ...stageEmailContent(row, checkout, order.shipping_address?.first_name, contactAddress(overrides)),
  })
}

export class StageProviderError extends Error {
  constructor(public readonly retryable: boolean) { super("stage_provider_failed") }
}

export function stageResend(apiKey: string, fetcher = fetch) {
  return async (body: string, eventId: string) => {
    const response = await fetcher("https://api.resend.com/emails", {
      method: "POST",
      body,
      headers: {
        Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json",
        "Idempotency-Key": eventId,
      },
      redirect: "error", signal: AbortSignal.timeout(15_000),
    })
    if (!response.ok) {
      // A 409 may mean an in-flight call or a payload conflict. The same key and
      // request can be retried only within the persisted deduplication window.
      await response.body?.cancel().catch(() => undefined)
      throw new StageProviderError(response.status >= 500 || [408, 409, 425, 429].includes(response.status))
    }
    const result = await response.json()
    if (typeof result?.id !== "string" || !/^[a-zA-Z0-9_-]{1,120}$/.test(result.id)) {
      throw new StageProviderError(true)
    }
    return result.id as string
  }
}
