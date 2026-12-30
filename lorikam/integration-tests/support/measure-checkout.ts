import { appendFileSync } from "node:fs"
import { performance } from "node:perf_hooks"
import type { Knex } from "knex"

// Instrument only the test connection. Never record query text, bindings or customer data.
export function measureCheckout(db: Knex, scenario: "refusal" | "account" | "guest") {
  return async function measure<T>(operation: string, run: () => Promise<T>): Promise<T> {
    if (process.env.W1_MEASURE !== "1") return run()
    let queries = 0
    const count = () => { queries++ }
    db.on("query", count)
    const start = performance.now()
    let ok = false
    try {
      const result = await run()
      ok = true
      return result
    } finally {
      const ms = performance.now() - start
      db.removeListener("query", count)
      appendFileSync("w1-checkout.ndjson", JSON.stringify({ scenario, operation, ms, queries, ok }) + "\n")
    }
  }
}
