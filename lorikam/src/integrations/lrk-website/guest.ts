
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto"
import type { CheckoutRow } from "./outbox"

const scope = "lorikam-order-progress-v1"
const maxAge = 30 * 24 * 60 * 60 * 1000

export function newGuestGrant() {
  return { guest_nonce: randomBytes(24).toString("base64url"), guest_expires_at: new Date(Date.now() + maxAge) }
}

export function guestToken(row: Pick<CheckoutRow, "order_id" | "guest_nonce" | "guest_expires_at">, secret = process.env.JWT_SECRET) {
  if (!secret || !row.order_id || !row.guest_nonce || !row.guest_expires_at) return
  const expiry = new Date(row.guest_expires_at).getTime()
  const mac = createHmac("sha256", secret)
    .update(JSON.stringify([scope, row.order_id, row.guest_nonce, expiry]))
    .digest("base64url")
  return row.order_id + "." + mac
}

export function guestOrderId(token: unknown) {
  if (typeof token !== "string" || !/^order_[a-zA-Z0-9_]{1,110}\.[a-zA-Z0-9_-]{43}$/.test(token)) return
  return token.split(".")[0]
}

export function verifyGuestToken(token: string, row: CheckoutRow, now = Date.now(), secret = process.env.JWT_SECRET) {
  const expiry = row.guest_expires_at ? new Date(row.guest_expires_at).getTime() : 0
  if (!(expiry > now) || row.processor?.hasAccount !== false || guestOrderId(token) !== row.order_id) return false
  const expected = guestToken(row, secret)
  if (!expected || expected.length !== token.length) return false
  return timingSafeEqual(Buffer.from(expected), Buffer.from(token))
}
