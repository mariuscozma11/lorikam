import { randomUUID } from "node:crypto"
import type { Knex } from "knex"
import type { parseStagePage, LrkStage } from "./stage-protocol"

const cursors = "lrk_website_stage_cursor"
export const stageMailTable = "lrk_website_stage_mail"
const cursorId = "lrk-v1"
export const retryWindow = 23 * 60 * 60_000
type Cursor = { id: string; origin: string; cutoff: Date; sequence: string | number }
export type StageMailRow = {
  event_id: string
  sequence: string | number
  order_id: string
  stage: LrkStage
  handoff: "pickup" | "delivery"
  occurred_at: Date
  due_date: string | null
  state: "pending" | "sent" | "skipped" | "incident"
  received_at: Date
  next_attempt_at: Date
  attempts: number
  first_send_at: Date | null
  request_hash: string | null
  lease: string | null
  lease_until: Date | null
  reason: string | null
  provider_id: string | null
}

type Source = { origin: string; cutoff: Date }
function verifyCursor(row: Cursor, source: Source) {
  if (row.origin !== source.origin || +new Date(row.cutoff) !== +source.cutoff) {
    throw new Error("stage_source_changed")
  }
  return Number(row.sequence)
}

export async function stageCursor(db: Knex, source: Source) {
  await db<Cursor>(cursors).insert({ id: cursorId, ...source }).onConflict("id").ignore()
  const row = await db<Cursor>(cursors).where({ id: cursorId }).first()
  if (!row) throw new Error("stage_cursor_missing")
  return verifyCursor(row, source)
}

export async function receiveStagePage(db: Knex, source: Source, after: number, page: ReturnType<typeof parseStagePage>) {
  return db.transaction(async trx => {
    const row = await trx<Cursor>(cursors).where({ id: cursorId }).forUpdate().first()
    if (!row) throw new Error("stage_cursor_missing")
    if (verifyCursor(row, source) !== after) return false
    const entries = page.events.map(entry => ({
      event_id: entry.eventId, sequence: entry.sequence, order_id: entry.externalId,
      stage: entry.stage, handoff: entry.handoffMethod, occurred_at: new Date(entry.occurredAt),
      due_date: entry.dueDate ?? null,
      ...(Date.parse(entry.occurredAt) < +source.cutoff
        ? { state: "skipped" as const, reason: "before_activation" } : {}),
    }))
    if (entries.length) await trx<StageMailRow>(stageMailTable).insert(entries)
    await trx<Cursor>(cursors).where({ id: cursorId }).update({ sequence: page.nextCursor })
    return true
  })
}

export async function claimStageMail(db: Knex) {
  return db.transaction(async trx => {
    const row = await trx<StageMailRow>(stageMailTable + " as candidate")
      .select("candidate.*").where("candidate.state", "pending")
      .where("candidate.next_attempt_at", "<=", trx.fn.now())
      .where(query => query.whereNull("candidate.lease_until").orWhere("candidate.lease_until", "<=", trx.fn.now()))
      .whereNotExists(trx(stageMailTable + " as earlier").select(trx.raw("1"))
        .whereRaw("earlier.order_id = candidate.order_id and earlier.event_id <> candidate.event_id")
        .where("earlier.state", "pending")
        .whereRaw(`(earlier.lease_until > now() or earlier.stage = 'cancelled'
          or (candidate.stage <> 'cancelled' and earlier.sequence < candidate.sequence))`))
      .orderByRaw("(candidate.stage = 'cancelled') desc")
      .orderBy("candidate.sequence").forUpdate("candidate").skipLocked().first()
    if (!row) return
    const lease = randomUUID()
    await trx<StageMailRow>(stageMailTable).where({ event_id: row.event_id })
      .update({ lease, lease_until: new Date(Date.now() + 120_000) })
    return { ...row, lease }
  })
}

export function updateStageMail(db: Knex, row: StageMailRow, change: Partial<StageMailRow>) {
  return db<StageMailRow>(stageMailTable).where({ event_id: row.event_id, lease: row.lease, state: "pending" })
    .where("lease_until", ">", db.fn.now()).update(change)
}

export async function hasStageCancellation(db: Knex, row: StageMailRow) {
  return row.stage !== "cancelled" && !!await db<StageMailRow>(stageMailTable)
    .where({ order_id: row.order_id, stage: "cancelled" })
    .where(query => query.whereNull("reason").orWhereNot("reason", "before_activation"))
    .first("event_id")
}

export function settleStageMail(db: Knex, row: StageMailRow, change: Partial<StageMailRow>) {
  return updateStageMail(db, row, { ...change, lease: null, lease_until: null })
}
