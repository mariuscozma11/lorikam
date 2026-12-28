
import { randomUUID } from "node:crypto"
import type { Knex } from "knex"
import type { MedusaContainer } from "@medusajs/framework/types"
import { ContainerRegistrationKeys, MedusaError } from "@medusajs/framework/utils"
import type { OrderEnvelope } from "./order"

export const table = "lrk_website_checkout"
export type Stage = "waiting_order" | "import" | "capture" | "paid" | "confirmation" |
  "monitor" | "cancel" | "rejected" | "incident"
export type ProcessorState = {
  paymentId?: string
  hasAccount?: boolean
  country?: string
  reportedRefunds?: string[]
  terminalStatus?: "cancelled" | "refunded"
  resumeStage?: Stage
  imported?: boolean
  importAttempted?: boolean
  confirmationSent?: boolean
  confirmationStartedAt?: number
  confirmationIssue?: string
  confirmationAttempts?: number
}
export type CheckoutRow = {
  id: string
  payment_reference: string
  order_id: string | null
  stage: Stage
  envelope: OrderEnvelope | null
  processor: ProcessorState | null
  attempts: number
  created_at: Date
  updated_at: Date
  next_attempt_at: Date
  lease: string | null
  lease_until: Date | null
  incident: string | null
  guest_nonce: string | null
  guest_expires_at: Date | null
}

export const pg = (container: MedusaContainer) => container.resolve<Knex>(ContainerRegistrationKeys.PG_CONNECTION)

export async function registerCheckout(container: MedusaContainer, cartId: string, reference: string) {
  const db = pg(container)
  await db<CheckoutRow>(table).insert({
    id: cartId, payment_reference: reference, stage: "waiting_order",
  }).onConflict().ignore()
  const pair = await db<CheckoutRow>(table).where({ id: cartId, payment_reference: reference }).first("id")
  if (pair) return
  const cart = await db<CheckoutRow>(table).where({ id: cartId }).first("id")
  throw new MedusaError(MedusaError.Types.INVALID_DATA, cart
    ? "Coșul este deja asociat unei autorizări. Folosește un coș nou."
    : "Autorizarea este deja asociată unui alt coș.")
}

export function checkoutByOrder(container: MedusaContainer, orderId: string) {
  return pg(container)<CheckoutRow>(table).where({ order_id: orderId }).first()
}

const resumableStages: readonly Stage[] = ["waiting_order", "import", "capture", "paid", "confirmation", "cancel"]

export function canResume(row: Pick<CheckoutRow, "stage" | "processor">) {
  return row.stage === "incident" && row.processor?.resumeStage !== undefined &&
    resumableStages.includes(row.processor.resumeStage)
}

export async function resumeCheckout(db: Knex, id: string) {
  return db.transaction(async trx => {
    const row = await trx<CheckoutRow>(table).where({ id }).forUpdate().first()
    if (!row || !canResume(row) || row.lease) return false
    const { resumeStage, ...processor } = row.processor!
    await trx<CheckoutRow>(table).where({ id }).update({
      stage: resumeStage, processor, attempts: 0, incident: null,
      updated_at: trx.fn.now(), next_attempt_at: trx.fn.now(),
    })
    return true
  })
}

export async function claimCheckout(db: Knex, monitoring = false) {
  return db.transaction(async trx => {
    const row = await trx<CheckoutRow>(table)
      .whereNotIn("stage", ["incident", "rejected"])
      .where("stage", monitoring ? "=" : "!=", "monitor")
      .where("next_attempt_at", "<=", trx.fn.now())
      .where(builder => builder.whereNull("lease_until").orWhere("lease_until", "<=", trx.fn.now()))
      .orderBy("next_attempt_at").forUpdate().skipLocked().first()
    if (!row) return
    const lease = randomUUID()
    await trx<CheckoutRow>(table).where({ id: row.id }).update({
      lease, lease_until: new Date(Date.now() + 180_000),
    })
    return { ...row, lease }
  })
}

export async function settleCheckout(db: Knex, row: CheckoutRow, change: Partial<CheckoutRow>) {
  await db<CheckoutRow>(table).where({ id: row.id, lease: row.lease }).update({
    attempts: 0,
    next_attempt_at: new Date(),
    ...change,
    lease: null,
    lease_until: null,
    updated_at: new Date(),
  })
}
