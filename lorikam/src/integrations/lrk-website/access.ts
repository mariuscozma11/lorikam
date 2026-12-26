
import type { MedusaContainer } from "@medusajs/framework/types"
import { ContainerRegistrationKeys } from "@medusajs/framework/utils"
import { checkoutByOrder, pg, table } from "./outbox"

export async function ownedWebsiteOrder(container: MedusaContainer, orderId: string, customerId?: string) {
  if (!customerId) return
  const { data: [order] } = await container.resolve(ContainerRegistrationKeys.QUERY).graph({
    entity: "order", fields: ["id"], filters: { id: orderId, customer_id: customerId },
  })
  if (!order) return
  const row = await checkoutByOrder(container, order.id)
  return row?.processor?.imported ? row : undefined
}

export async function isManagedWebsiteOrder(container: MedusaContainer, orderId: string) {
  const { data: [link] } = await container.resolve(ContainerRegistrationKeys.QUERY).graph({
    entity: "order_cart", fields: ["cart_id"], filters: { order_id: orderId },
  })
  if (!link?.cart_id) return false
  return !!await pg(container)(table).where({ id: link.cart_id }).first("id")
}

export async function pdfBytes(response: Response) {
  const maximum = 24 * 1024 * 1024
  const reader = response.body?.getReader()
  if (!reader) throw new Error("Missing LRK invoice body")
  const chunks: Uint8Array[] = []
  let length = 0
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      length += value.byteLength
      if (length > maximum) throw new Error("LRK invoice exceeds the limit")
      chunks.push(value)
    }
  } catch (error) {
    await reader.cancel().catch(() => undefined)
    throw error
  } finally { reader.releaseLock() }

  const bytes = Buffer.concat(chunks, length)
  if (bytes.subarray(0, 5).toString() !== "%PDF-") throw new Error("Invalid LRK invoice format")
  return bytes
}
