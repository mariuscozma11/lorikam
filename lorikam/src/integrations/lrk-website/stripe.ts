
import { AsyncLocalStorage } from "node:async_hooks"

export const captureAllowance = new AsyncLocalStorage<string>()
export const managedIntentKey = "lorikam_lrk_checkout"

export type StripeIntent = {
  id: string
  status: string
  currency: string
  capture_method: string
  amount: number
  amount_received: number
  amount_capturable: number
  metadata?: Record<string, string>
}
export type StripeRefund = { id: string; status: string; amount: number; currency: string; created: number }
export class StripeReadError extends Error {
  constructor(public readonly status: number) { super(`Stripe HTTP ${status}`) }
}

export function stripeReader(apiKey = process.env.STRIPE_API_KEY, fetcher = fetch) {
  async function get<T>(path: string, search?: URLSearchParams): Promise<T> {
    if (!apiKey) throw new StripeReadError(401)
    const url = new URL("/v1/" + path, "https://api.stripe.com")
    if (search) url.search = search.toString()
    const response = await fetcher(url, {
      headers: { Authorization: `Bearer ${apiKey}`, Accept: "application/json" },
      redirect: "error", cache: "no-store", signal: AbortSignal.timeout(12_000),
    })
    if (!response.ok) throw new StripeReadError(response.status)
    return response.json()
  }
  return {
    intent(reference: string) {
      return get<StripeIntent>("payment_intents/" + encodeURIComponent(reference))
    },
    async refunds(reference: string) {
      const result: StripeRefund[] = []
      const search = new URLSearchParams({ payment_intent: reference, limit: "100" })
      for (let page = 0; page < 10; page++) {
        const response = await get<{ data: StripeRefund[]; has_more: boolean }>("refunds", search)
        result.push(...response.data)
        if (!response.has_more) return result.sort((a, b) => a.created - b.created || a.id.localeCompare(b.id))
        const last = response.data.at(-1)
        if (!last) break
        search.set("starting_after", last.id)
      }
      throw new StripeReadError(422)
    },
  }
}
