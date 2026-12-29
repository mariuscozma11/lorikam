import knex from "knex"
import type { Knex } from "knex"
import type { MedusaContainer } from "@medusajs/framework/types"
import { ContainerRegistrationKeys } from "@medusajs/framework/utils"
import { Migration20261226190000 } from "../../src/modules/lrk-website/migrations/Migration20261226190000"
import { Migration20261226200000 } from "../../src/modules/lrk-website/migrations/Migration20261226200000"
import { lrkClient } from "../../src/integrations/lrk-website/client"
import { stageResend } from "../../src/integrations/lrk-website/stage-mail"
import { runStageEmail } from "../../src/integrations/lrk-website/stage-worker"
import { claimStageMail, receiveStagePage, retryWindow, stageCursor, stageMailTable } from "../../src/integrations/lrk-website/stage-outbox"
import { parseStagePage, type StageEvent } from "../../src/integrations/lrk-website/stage-protocol"

const source = { origin: "https://lrk.invalid", cutoff: new Date("2026-10-01T00:00:00.000Z") }
const connection = process.env.LRK_STAGE_TEST_DB
const integration = connection ? describe : describe.skip
const table = "lrk_website_checkout"
const event = (sequence: number, stage: StageEvent["stage"], suffix = "test"): StageEvent => ({
  sequence, eventId: sequence.toString(16).padStart(64, "0"), externalId: "order_" + suffix,
  stage, occurredAt: "2026-12-01T12:00:00.000Z", handoffMethod: "pickup",
})
const page = (events: StageEvent[], after = 0, hasMore = false) => ({
  version: 1, events, hasMore, nextCursor: events.at(-1)?.sequence ?? after,
})

integration("LRK stage mail with isolated PostgreSQL", () => {
  let db: Knex
  let container: MedusaContainer
  const received = () => db(stageMailTable).orderBy("sequence")
  const cutoffBefore = new Date(+source.cutoff - 1000)
  const timeNow = new Date()
  const logger = { warn: jest.fn() }

  beforeAll(async () => {
    const url = new URL(connection!)
    if (url.protocol !== "postgresql:" || url.hostname !== "127.0.0.1" || url.pathname !== "/lrk_stage_synthetic") {
      throw new Error("Provide an isolated loopback PostgreSQL database named lrk_stage_synthetic")
    }
    db = knex({ client: "pg", connection: connection!, pool: { min: 0, max: 6 } })
    await db.transaction(async trx => {
      for (const Constructor of [Migration20261226190000, Migration20261226200000]) {
        const migration = new Constructor(undefined!, undefined!)
        await migration.up()
        for (const sql of migration.getQueries()) {
          if (typeof sql !== "string") throw new Error("Expected SQL text from the Website migration")
          await trx.raw(sql)
        }
      }
    })
  })

  beforeEach(async () => {
    await db("lrk_website_stage_cursor").del()
    await db(stageMailTable).del()
    await db(table).del()
    logger.warn.mockClear()
    container = { resolve: (key: string) => {
      if (key === ContainerRegistrationKeys.PG_CONNECTION) return db
      if (key === "logger") return logger
      if (key === ContainerRegistrationKeys.QUERY) return { graph: async () => ({ data: [{
        status: "pending", email: "customer@example.invalid", shipping_address: { first_name: "<Client>" },
      }] }) }
      return { listSiteSettings: async () => [] }
    } } as unknown as MedusaContainer
  })

  afterAll(async () => { await db?.destroy() })

  async function order(suffix: string, { account = true, confirmed = true, older = false } = {}) {
    await db(table).insert({
      id: "cart_" + suffix, order_id: "order_" + suffix, payment_reference: "pi_" + suffix,
      stage: "monitor", created_at: older ? cutoffBefore : source.cutoff,
      processor: { imported: true, hasAccount: account, confirmationSent: confirmed, country: "ro" },
      envelope: { orderNumber: "123", buyer: { email: "customer@example.invalid" }, delivery: { method: "pickup" } },
      guest_nonce: account ? null : "synthetic-guest-nonce", guest_expires_at: new Date(+timeNow + 3600_000),
    })
  }

  function fixture(events: StageEvent[], stages: Record<string, string>, firstPageSize = 50) {
    const requests: string[] = []
    const client = lrkClient({ origin: source.origin, token: "synthetic-lrk-token" }, async (input, init) => {
      const url = new URL(String(input))
      expect(url.origin).toBe(source.origin)
      expect((init?.headers as Record<string, string>).Authorization).toBe("Bearer synthetic-lrk-token")
      requests.push(url.pathname)
      if (url.pathname.endsWith("/stage-events")) {
        const after = Number(url.searchParams.get("after"))
        const pending = events.filter(entry => entry.sequence > after)
        return Response.json(page(pending.slice(0, firstPageSize), after, pending.length > firstPageSize))
      }
      const status = stages[url.searchParams.get("externalId")!]
      return Response.json({ status, handoffMethod: "pickup", stages: [{ label: status, state: "current" }] })
    })
    return { client, requests }
  }

  it("commits pages and cursor together, accepts replay and rejects contradictory pages", async () => {
    expect(await stageCursor(db, source)).toBe(0)
    const first = parseStagePage(page([event(3, "validated")]), 0)
    const trials = await Promise.all([receiveStagePage(db, source, 0, first), receiveStagePage(db, source, 0, first)])
    expect(trials.sort()).toEqual([false, true])
    const conflicting = { ...event(8, "ready"), eventId: first.events[0].eventId }
    const second = parseStagePage(page([event(5, "production"), conflicting], 3), 3)
    await expect(receiveStagePage(db, source, 3, second)).rejects.toThrow()
    expect(await stageCursor(db, source)).toBe(3)
    expect(await received()).toHaveLength(1)
    await expect(stageCursor(db, { ...source, cutoff: new Date(0) })).rejects.toThrow("stage_source_changed")
    await db(stageMailTable).update({ lease: "dead-worker", lease_until: new Date(0) })
    const claims = await Promise.all([claimStageMail(db), claimStageMail(db)])
    expect(claims.filter(Boolean)).toHaveLength(1)
    expect(claims.find(Boolean)?.lease).not.toBe("dead-worker")
  })

  it("prioritizes cancellation, skips old and superseded stages and omits tracking links from cancellation and pickup mail", async () => {
    const previousOrigin = process.env.STOREFRONT_URL
    const previousSecret = process.env.JWT_SECRET
    process.env.STOREFRONT_URL = "https://shop.invalid"
    process.env.JWT_SECRET = "synthetic-test-secret"
    try {
      await order("test", { confirmed: false })
      await order("guest", { account: false })
      await order("older", { older: true })
      const events = [
        event(3, "validated"), event(5, "production", "guest"), event(6, "ready", "guest"),
        event(7, "ready", "older"), event(8, "cancelled"),
        { ...event(9, "production", "older"), occurredAt: "2026-09-01T03:00:00.000Z" },
      ]
      const { client } = fixture(events, {
        order_test: "Anulată", order_guest: "Gata de ridicare", order_older: "Gata de ridicare",
      }, 2)
      const accepted: Array<{ key: string; body: any }> = []
      const send = stageResend("synthetic-resend", async (input, init) => {
        expect(String(input)).toBe("https://api.resend.com/emails")
        const key = (init!.headers as Record<string, string>)["Idempotency-Key"]
        accepted.push({ key, body: JSON.parse(String(init!.body)) })
        return Response.json({ id: "provider_" + accepted.length })
      })
      await runStageEmail(container, source, client, send)
      expect(accepted.map(entry => entry.key)).toEqual([events[4].eventId, events[2].eventId])
      expect(accepted[0].body.html).toContain("am anulat comanda <strong>#123</strong>")
      for (const { body } of accepted) {
        expect(body.html).not.toContain("/account/orders/details/")
        expect(body.html).not.toContain("order-progress#")
        expect(body.html).not.toContain("Urmărește progresul comenzii")
      }
      const html = accepted[1].body.html
      for (const fragment of ["gata de ridicare", "Timișoara", "08:30", "Waze", "Google Maps", "&lt;Client&gt;"]) {
        expect(html).toContain(fragment)
      }
      expect(accepted[1].body.attachments).toHaveLength(7)
      expect(html).not.toContain("curier")
      expect((await received()).map(row => row.state)).toEqual(["skipped", "skipped", "sent", "skipped", "sent", "skipped"])
      expect(JSON.stringify(await received())).not.toContain("customer@example.invalid")
      await runStageEmail(container, source, client, send)
      expect(accepted).toHaveLength(2)
    } finally {
      if (previousOrigin === undefined) delete process.env.STOREFRONT_URL
      else process.env.STOREFRONT_URL = previousOrigin
      if (previousSecret === undefined) delete process.env.JWT_SECRET
      else process.env.JWT_SECRET = previousSecret
    }
  })

  it("retries an identical uncertain request and stops at expiry or if the request changed", async () => {
    await order("test")
    await order("expired")
    await order("changed", { account: false })
    const events = [event(1, "production"), event(2, "ready", "expired"), event(3, "production", "changed")]
    const { client } = fixture(events, {
      order_test: "În producție", order_expired: "Gata de ridicare", order_changed: "În producție",
    })
    const provider = new Map<string, string>()
    const queries: string[] = []
    const send = stageResend("synthetic-resend", async (_input, init) => {
      const key = (init!.headers as Record<string, string>)["Idempotency-Key"]
      const body = String(init!.body)
      queries.push(key)
      if (!provider.has(key)) {
        provider.set(key, body)
        throw new Error("synthetic lost response")
      }
      expect(body).toBe(provider.get(key))
      return Response.json({ id: "cached_result" })
    })
    const previous = process.env.JWT_SECRET
    process.env.JWT_SECRET = "synthetic-test-secret"
    try {
      await runStageEmail(container, source, client, send)
      expect(provider.size).toBe(3)
      expect(provider.get(events[0].eventId)).toContain("/ro/account/orders/details/order_test")
      expect(provider.get(events[2].eventId)).toContain("order-progress#order_changed.")
      await db(stageMailTable).update({ next_attempt_at: new Date(0) })
      await db(stageMailTable).where({ order_id: "order_expired" }).update({
        first_send_at: new Date(Date.now() - retryWindow - 1000),
      })
      await db(table).where({ order_id: "order_changed" }).update({ guest_nonce: null, guest_expires_at: null })
      await runStageEmail(container, source, client, send)
    } finally {
      if (previous === undefined) delete process.env.JWT_SECRET
      else process.env.JWT_SECRET = previous
    }
    expect(queries).toEqual([...events.map(entry => entry.eventId), events[0].eventId])
    expect((await received()).map(row => [row.state, row.reason])).toEqual([
      ["sent", null], ["incident", "provider_outcome_uncertain"], ["incident", "provider_request_changed"],
    ])
  })
})
