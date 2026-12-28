
import type { MedusaNextFunction, MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { shippingMethodData, shippingOption } from "./handoff"
import { assertCheckoutPhone } from "./checkout-phone"
import { ContainerRegistrationKeys, MedusaError } from "@medusajs/framework/utils"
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

export async function requireCartPhoneForPayment(req: MedusaRequest, _res: MedusaResponse, next: MedusaNextFunction) {
  try {
    const { data: [link] } = await req.scope.resolve(ContainerRegistrationKeys.QUERY).graph({
      entity: "cart_payment_collection",
      fields: ["cart.completed_at", "cart.shipping_address.phone"],
      filters: { payment_collection_id: req.params.id },
    })
    if (link?.cart && !link.cart.completed_at) assertCheckoutPhone(link.cart)
    next()
  } catch (error) {
    next(error)
  }
}

type ShippingBody = { option_id?: string; data?: Record<string, unknown> }

export async function stampHandoff(req: MedusaRequest<ShippingBody>, _res: MedusaResponse, next: MedusaNextFunction) {
  const body = req.validatedBody ?? req.body as ShippingBody | undefined
  if (typeof body?.option_id !== "string") return next()
  try {
    const option = await shippingOption(req.scope.resolve(ContainerRegistrationKeys.QUERY), body.option_id)
    body.data = shippingMethodData(body.data, req.params.id, body.option_id, option)
    if (req.body && typeof req.body === "object") (req.body as ShippingBody).data = body.data
    next()
  } catch (error) {
    next(error)
  }
}
