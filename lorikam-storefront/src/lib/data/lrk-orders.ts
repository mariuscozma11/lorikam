
"use server"

import { CHECKOUT_PHONE_ERRORS } from "@lib/util/checkout-phone"

import { sdk } from "@lib/config"
import { websiteOrderAccess } from "@lib/util/lrk-website"
import { getAuthHeaders, getCartId } from "./cookies"

export type WebsiteProgress = {
  status: string
  dueDate?: string | null
  handoffMethod?: string | null
  stages: { id?: string; key?: string; label: string; state: "current" | "completed" | "skipped" | "pending" }[]
}

export async function verifyWebsiteCart() {
  const cartId = await getCartId()
  if (!cartId) return "Coșul nu mai este disponibil."
  try {
    await sdk.client.fetch("/store/lrk-checkout/carts/" + encodeURIComponent(cartId) + "/verify", {
      method: "POST", cache: "no-store", headers: await getAuthHeaders(),
    })
  } catch (error) {
    const { status, message } = error as { status?: number; message?: string }
    const phoneError = message && Object.values(CHECKOUT_PHONE_ERRORS).find(text => message.includes(text))
    if (phoneError) return phoneError
    return status === 400
      ? "Verifică produsele, variantele și personalizarea din coș înainte de a continua."
      : "Verificarea comenzii este momentan indisponibilă. Încearcă din nou."
  }
}

export async function getWebsiteOrder(id: string) {
  if (!websiteOrderAccess()) return null
  const headers = await getAuthHeaders()
  if (!("authorization" in headers)) return null
  return sdk.client.fetch<{
    progress: WebsiteProgress | null
    invoice: { series: string; number: number } | null
  }>("/store/lrk-orders/" + encodeURIComponent(id), {
    cache: "no-store", headers,
  }).catch(() => null)
}

export async function guestWebsiteProgress(token: string) {
  if (!websiteOrderAccess() || typeof token !== "string" || token.length > 170) return null
  const result = await sdk.client.fetch<{ progress: WebsiteProgress }>("/store/lrk-orders/guest-progress", {
    method: "POST", body: { token }, cache: "no-store",
  }).catch(() => null)
  return result?.progress ?? null
}
