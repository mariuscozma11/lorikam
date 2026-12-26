
import type { MedusaNextFunction, MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { MedusaError } from "@medusajs/framework/utils"
import { lineMetadata } from "./cart"
import { LRK_STRIPE_PROVIDER, lrkCheckoutEnabled } from "./config"

type ItemBody = { variant_id: string; metadata?: Record<string, unknown> }
type CreateCartBody = { items?: ItemBody[] }

export async function stampInitialLrkCartLines(req: MedusaRequest<CreateCartBody>, _res: MedusaResponse, next: MedusaNextFunction) {
  const data = req.validatedBody ?? (req.body as CreateCartBody | undefined)
  if (!lrkCheckoutEnabled() || !data?.items?.length) return next()
  try {
    const items = await Promise.all(data.items.map(async item => ({
      ...item, metadata: await lineMetadata(req.scope, item.variant_id, item.metadata),
    })))
    data.items = items
    if (req.body && typeof req.body === "object") (req.body as CreateCartBody).items = items
    next()
  } catch (error) {
    next(error)
  }
}
export async function stampLrkCartLine(req: MedusaRequest<ItemBody>, _res: MedusaResponse, next: MedusaNextFunction) {
  if (!lrkCheckoutEnabled()) return next()
  try {
    const data = req.validatedBody ?? req.body as ItemBody
    if (!data || typeof data.variant_id !== "string") throw new MedusaError(MedusaError.Types.INVALID_DATA, "Selectează o variantă.")
    data.metadata = await lineMetadata(req.scope, data.variant_id, data.metadata)
    if (req.validatedBody) req.validatedBody.metadata = data.metadata
    if (req.body && typeof req.body === "object") (req.body as ItemBody).metadata = data.metadata
    next()
  } catch (error) {
    next(error)
  }
}

export function keepLrkCartLineOrigin(req: MedusaRequest<{ metadata?: unknown }>, _res: MedusaResponse, next: MedusaNextFunction) {
  if (lrkCheckoutEnabled()) {
    if (req.validatedBody) delete req.validatedBody.metadata
    if (req.body && typeof req.body === "object") delete (req.body as { metadata?: unknown }).metadata
  }
  next()
}

export function allowOnlyStripe(req: MedusaRequest<{ provider_id?: string }>, _res: MedusaResponse, next: MedusaNextFunction) {
  const body = req.validatedBody ?? req.body as { provider_id?: string } | undefined
  if (lrkCheckoutEnabled() && body?.provider_id !== LRK_STRIPE_PROVIDER) {
    return next(new MedusaError(MedusaError.Types.INVALID_DATA, "Plata este disponibilă doar cu cardul."))
  }
  next()
}
