
import { z } from "@medusajs/framework/zod"
import { readSourceConfig } from "../lrk-catalog/source"

export class LrkRequestError extends Error {
  constructor(public readonly status: number, public readonly operation: string) {
    super(`LRK ${operation} (HTTP ${status})`)
  }

  get retryable() {
    return this.status === 408 || this.status === 429 || this.status >= 500
  }
}

export const invoiceSchema = z.object({
  id: z.string().min(1).max(120),
  series: z.string().min(1).max(120),
  number: z.number().int().positive(),
  revision: z.number().int().nonnegative(),
})

const progress = z.object({
  status: z.string().max(120),
  handoffMethod: z.string().max(120).nullish(),
  dueDate: z.string().max(40).nullish(),
  stages: z.array(z.object({
    id: z.string().max(120).optional(),
    key: z.string().max(120).optional(),
    label: z.string().max(120),
    state: z.enum(["current", "completed", "skipped", "pending"]),
  })).max(50),
})

export function lrkClient(config = readSourceConfig(), fetcher = fetch) {
  async function request(operation: string, { externalId, body, query, pdf }: {
    externalId?: string
    body?: unknown
    query?: Record<string, string>
    pdf?: boolean
  } = {}) {
    const url = new URL("/website-integration/v1/" + operation, config.origin)
    if (externalId) url.searchParams.set("externalId", externalId)
    for (const [key, value] of Object.entries(query ?? {})) url.searchParams.set(key, value)
    const json = body === undefined ? undefined : JSON.stringify(body)
    if (json && Buffer.byteLength(json) > 160 * 1024) throw new LrkRequestError(422, operation)
    const response = await fetcher(url, {
      method: json === undefined ? "GET" : "POST",
      body: json,
      headers: {
        Authorization: `Bearer ${config.token}`,
        Accept: pdf ? "application/pdf" : "application/json",
        ...(json === undefined ? {} : { "Content-Type": "application/json" }),
      },
      redirect: "error",
      cache: "no-store",
      signal: AbortSignal.timeout(15_000),
    })
    if (!response.ok) throw new LrkRequestError(response.status, operation)
    return response
  }

  return {
    async capabilities() {
      const result = await (await request("capabilities")).json()
      if (result?.version !== 2 || !Array.isArray(result.features) ||
          !["billing", "invoice", "refunds"].every(feature => result.features.includes(feature))) {
        throw new LrkRequestError(422, "capabilities")
      }
    },
    async importOrder(order: { externalId: string; payment: { reference: string } }) {
      const response = await request("orders", { body: order })
      if (response.status !== 200 && response.status !== 201) throw new LrkRequestError(502, "orders")
      const receipt = await response.json()
      if (receipt?.externalId !== order.externalId || typeof receipt.id !== "string" ||
          receipt.payment?.reference !== order.payment.reference ||
          !["authorized", "paid"].includes(receipt.payment?.status)) {
        throw new LrkRequestError(502, "orders receipt")
      }
    },
    async payment(externalId: string, body: unknown) {
      await request("payment", { externalId, body })
    },
    async refund(externalId: string, body: unknown) {
      await request("refunds", { externalId, body })
    },
    async stageEvents(after: number) {
      return (await request("stage-events", { query: { after: String(after), limit: "50" } })).json() as Promise<unknown>
    },
    async progress(externalId: string) {
      return progress.parse(await (await request("progress", { externalId })).json())
    },
    async invoice(externalId: string) {
      const result = await (await request("invoice", { externalId })).json()
      return invoiceSchema.nullable().parse(result?.invoice)
    },
    async invoicePdf(externalId: string, invoice: z.infer<typeof invoiceSchema>) {
      const result = await request("invoice/pdf", {
        externalId,
        pdf: true,
        query: { invoiceId: invoice.id, revision: String(invoice.revision) },
      })
      if (result.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/pdf") {
        throw new LrkRequestError(502, "invoice/pdf")
      }
      return result
    },
  }
}
