import type { Logger, MedusaContainer } from "@medusajs/framework/types"
import { GET as previewEmail } from "../../../api/admin/email-templates/preview/route"
import ResendProvider from "../../../modules/resend-notification/service"
import { renderEmail, TEMPLATES } from "../../../modules/resend-notification/emails/templates"
import type { CheckoutRow } from "../outbox"
import { prepareStageEmail, stageResend } from "../stage-mail"
import type { StageMailRow } from "../stage-outbox"

const order = { id: "order_synthetic", display_id: 8, isPickup: true }
const recipient = "synthetic@example.test"

test.each([true, false])("confirmation announces validation for both handoffs (pickup=%s)", (isPickup) => {
  const data = { order: { ...order, isPickup } }
  const message = renderEmail(TEMPLATES.ORDER_PLACED, data)
  expect(message.html).toContain("Am primit comanda ta <strong>#8</strong>.")
  const method = isPickup ? "ridicare" : "livrare"
  expect(message.html).toContain(
    "Am primit comanda ta <strong>#8</strong>. Acum verificăm detaliile. " +
    "Îți dăm de veste pe email când validăm comanda și îți comunicăm atunci și termenul estimat de " + method + ".",
  )
  expect(message.html).not.toContain("ridicare/livrare")
  expect(message.html).not.toMatch(/o pregătim|când este expediată|când este gata de ridicare/)
  expect(message.subject).toContain("#8")

  const overrides = {
    email_order_placed_subject: "Comanda {{display_id}}",
    email_order_placed_intro: "Mesaj editat pentru {{display_id}}, {{handoff_method}}.",
  }
  expect(renderEmail(TEMPLATES.ORDER_PLACED, { ...data, overrides })).toMatchObject({
    subject: "Comanda 8", html: expect.stringContaining("Mesaj editat pentru 8, " + method + "."),
  })
})

test.each([
  { handoff: "pickup", term: "ridicare", label: "Ridicare personală", shipping: "0.00 RON", tax: "41.65 RON", total: "240.00 RON" },
  { handoff: undefined, term: "livrare", label: "Livrare", shipping: "25.00 RON", tax: "46.03 RON", total: "265.00 RON" },
])("admin preview renders unsaved copy, brand images and totals ($term)", async ({ handoff, term, label, shipping, tax, total }) => {
  const json = jest.fn()
  const req = {
    query: {
      template: TEMPLATES.ORDER_PLACED,
      handoff,
      overrides: JSON.stringify({ email_order_placed_intro: "Preview #{{display_id}}, {{handoff_method}}" }),
    },
    scope: { resolve: () => ({ listSiteSettings: async () => [] }) },
  } as unknown as Parameters<typeof previewEmail>[0]
  await previewEmail(req, { json } as unknown as Parameters<typeof previewEmail>[1])
  expect(json).toHaveBeenCalledWith(expect.objectContaining({
    html: expect.stringContaining("Preview #1042, " + term),
  }))
  const html: string = json.mock.calls[0][0].html
  expect(html).toContain('src="data:image/png;base64,')
  const rows = new Map(
    Array.from(html.matchAll(/<tr>\s*<td[^>]*>([^<]+)<\/td>\s*<td[^>]*>([^<]+)<\/td>\s*<\/tr>/g),
      ([, name, value]) => [name, value] as const),
  )
  expect(rows.get(label)).toBe(shipping)
  expect(rows.has("din care TVA")).toBe(false)
  expect(rows.get("TVA")).toBe(tax)
  expect(rows.get("Total")).toBe(total)
})

test.each([
  { handoff: "pickup", term: "ridicare" },
  { handoff: "delivery", term: "livrare" },
] as const)("validation email displays the estimated date for $term", async ({ handoff, term }) => {
  const scope = {
    resolve: () => ({ listSiteSettings: async () => [] }),
  } as unknown as MedusaContainer
  const stage = { stage: "validated", handoff, due_date: "2027-01-15" } as StageMailRow
  const checkout = { order_id: order.id, envelope: { orderNumber: "8" } } as CheckoutRow
  const { subject, html } = JSON.parse(await prepareStageEmail(scope, {
    status: "pending", email: recipient,
  }, checkout, stage)) as { subject: string; html: string }

  expect(subject).toBe("Comanda ta a fost validată | Lorikam")
  expect(html).toContain("ți-am validat comanda <strong>#8</strong>")
  expect(html).toContain("Termen estimat de " + term + ": 15.01.2027")
  expect(html).not.toContain("Termen estimat de " + (handoff === "pickup" ? "livrare" : "ridicare"))
})

type ResendPayload = {
  html: string
  attachments: { content_id: string; content_type: string; content: string; filename: string }[]
}

test("customer, merchant and stage requests serialize matching inline CID and PNG attachments to Resend", async () => {
  const requests: ResendPayload[] = []
  const transport = jest.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    expect(String(input)).toBe("https://api.resend.com/emails")
    requests.push(JSON.parse(String(init?.body)) as ResendPayload)
    return Response.json({ id: "email_synthetic" })
  })

  try {
    const logger = { error: jest.fn(), warn: jest.fn() } as unknown as Logger
    const provider = new ResendProvider({ logger }, { apiKey: "synthetic-resend", from: recipient })
    await expect(provider.send({
      to: recipient, channel: "email", template: TEMPLATES.ORDER_PLACED,
      data: { order, delivery_key: "lorikam:lrk:confirmation:order_synthetic" },
    })).resolves.toEqual({ id: "email_synthetic" })
    await expect(provider.send({
      to: recipient, channel: "email", template: TEMPLATES.ORDER_PLACED_MERCHANT, data: { order },
    })).resolves.toEqual({ id: "email_synthetic" })

    const scope = {
      resolve: () => ({ listSiteSettings: async () => [] }),
    } as unknown as MedusaContainer
    const stage = { stage: "ready", handoff: "pickup" } as StageMailRow
    const checkout = { order_id: order.id, envelope: { orderNumber: "8" } } as CheckoutRow
    const stageBody = await prepareStageEmail(scope, { status: "pending", email: recipient }, checkout, stage)
    await expect(stageResend("synthetic-resend")(stageBody, "a".repeat(64))).resolves.toBe("email_synthetic")
  } finally {
    transport.mockRestore()
  }

  expect(requests).toHaveLength(3)
  for (const request of requests) {
    const cids = [...request.html.matchAll(/src="cid:([^"]+)"/g)].map(([, id]) => id)
    expect(cids).toHaveLength(7)
    expect(new Set(cids).size).toBe(7)
    expect(request.attachments.map(({ content_id }) => content_id).sort()).toEqual(cids.sort())
    const icon = request.attachments.find(({ filename }) => filename === "phone_whatsapp_icon.png")
    expect(icon).toMatchObject({ content_id: "lorikam-phone-whatsapp_icon", content_type: "image/png" })
    const png = Buffer.from(icon!.content, "base64")
    expect(png.subarray(0, 8).toString("hex")).toBe("89504e470d0a1a0a")
    expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([88, 42])
    expect(request.html).toContain('src="cid:lorikam-phone-whatsapp_icon"')
    expect(request.html).toContain("tel:+40728029477")
    expect(request.html).toContain("https://wa.me/40728029477")
  }
  expect(requests[0].attachments).toEqual(requests[1].attachments)
  expect(requests[0].attachments).toEqual(requests[2].attachments)
})
