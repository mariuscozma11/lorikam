
import type { MedusaContainer } from "@medusajs/framework/types"
import { ContainerRegistrationKeys, MedusaError, ProductStatus } from "@medusajs/framework/utils"
import { fetchCatalog, readSourceConfig } from "../lrk-catalog/source"
import { EXTERNAL_ID_PREFIX } from "../lrk-catalog/projection"
import { LRK_STRIPE_PROVIDER } from "./config"
import { lrkClient } from "./client"
import { managedIntentKey } from "./stripe"
import { assertCheckoutPhone } from "./checkout-phone"

export const ORIGIN_KEY = "lrk_website"
const VERSION = /^[a-f0-9]{64}$/
const fields = ["name", "number", "initials"] as const
const labels = { name: "Nume", number: "Număr", initials: "Inițiale" }
type PersonalizationKey = typeof fields[number]
export type Personalization = Partial<Record<PersonalizationKey, string>>

export type Origin = {
  listingId: string
  variantId: string
  contentVersion: string
  personalization: Personalization
}
export type CheckoutLine = {
  id: string
  variant_id?: string | null
  quantity: number
  metadata?: Record<string, unknown> | null
}
type CartAddress = {
  first_name?: string | null; last_name?: string | null; address_1?: string | null
  phone?: string | null
  city?: string | null; country_code?: string | null; postal_code?: string | null
}
export type CheckoutCart = {
  id: string
  customer_id?: string | null
  email?: string | null
  billing_address?: CartAddress | null
  shipping_address?: CartAddress | null
  shipping_methods?: { shipping_option_id?: string | null }[]
  completed_at?: string | Date | null
  currency_code: string
  total: unknown
  items?: CheckoutLine[]
  payment_collection?: {
    payment_sessions?: Array<{ id: string; provider_id: string; status: string; data?: Record<string, unknown> | null }>
  } | null
}

type Variant = {
  id: string
  metadata?: { lrk_catalog?: { variant_id?: string; content_version?: string; personalization_fields?: string[] } } | null
  product?: { status?: string; external_id?: string | null } | null
}

function invalid(message: string): never {
  throw new MedusaError(MedusaError.Types.INVALID_DATA, message)
}

export function parsePersonalization(raw: unknown, allowed: readonly string[]): Personalization {
  if (raw === undefined || raw === null) return {}
  if (typeof raw !== "object" || Array.isArray(raw)) invalid("Personalizarea este invalidă.")
  const result: Personalization = {}
  for (const [key, value] of Object.entries(raw)) {
    if (typeof value !== "string") invalid("Personalizarea este invalidă.")
    if (!value.trim()) continue
    if (!fields.includes(key as PersonalizationKey) || !allowed.includes(key) ||
        value.length > 200 || /[\x00-\x1f\x7f]/.test(value)) invalid("Personalizarea nu este disponibilă pentru această variantă.")
    result[key as PersonalizationKey] = value.trim()
  }
  return result
}

function variantOrigin(variant?: Variant) {
  const catalog = variant?.metadata?.lrk_catalog
  const externalId = variant?.product?.external_id
  if (variant?.product?.status !== ProductStatus.PUBLISHED ||
      !externalId?.startsWith(EXTERNAL_ID_PREFIX) || externalId.length <= EXTERNAL_ID_PREFIX.length ||
      !catalog?.variant_id || !VERSION.test(catalog.variant_id) ||
      !catalog.content_version || !VERSION.test(catalog.content_version)) {
    invalid("Acest produs nu este disponibil pentru comenzi online.")
  }
  return {
    listingId: externalId.slice(EXTERNAL_ID_PREFIX.length),
    variantId: catalog.variant_id,
    contentVersion: catalog.content_version,
    fields: catalog.personalization_fields ?? [],
  }
}

async function loadVariants(container: MedusaContainer, ids: string[]) {
  const query = container.resolve(ContainerRegistrationKeys.QUERY)
  const { data } = await query.graph({
    entity: "product_variant",
    fields: ["id", "metadata", "product.status", "product.external_id"],
    filters: { id: ids },
  })
  return new Map((data as Variant[]).map(variant => [variant.id, variant]))
}

export async function lineMetadata(container: MedusaContainer, variantId: string, metadata?: Record<string, unknown> | null) {
  const variant = variantOrigin((await loadVariants(container, [variantId])).get(variantId))
  const personalization = parsePersonalization(metadata?.customizations, variant.fields)
  const { listingId, variantId: websiteVariant, contentVersion } = variant
  return {
    [ORIGIN_KEY]: { listingId, variantId: websiteVariant, contentVersion, personalization },
    customizations: personalization,
    customization_labels: Object.fromEntries(Object.keys(personalization).map(key => [key, labels[key as PersonalizationKey]])),
  }
}

export function readLineOrigin(item: CheckoutLine): Origin {
  const origin = item.metadata?.[ORIGIN_KEY] as Origin | undefined
  if (!origin || typeof origin.listingId !== "string" || !origin.listingId ||
      !VERSION.test(origin.variantId ?? "") || !VERSION.test(origin.contentVersion ?? "")) {
    invalid("Actualizează coșul înainte de a plasa comanda.")
  }
  return origin
}

export function activeStripeSession(cart: CheckoutCart) {
  const sessions = (cart.payment_collection?.payment_sessions ?? [])
    .filter(session => ["pending", "requires_more", "authorized", "captured"].includes(session.status))
  const session = sessions[0]
  if (sessions.length !== 1 || session.provider_id !== LRK_STRIPE_PROVIDER ||
      !/^pi_[a-zA-Z0-9_]+$/.test(String(session.data?.id ?? "")) ||
      session.data?.capture_method !== "manual" || session.data?.status === "succeeded" ||
      (session.data?.metadata as Record<string, string> | undefined)?.[managedIntentKey] !== "1") {
    invalid("Comanda necesită o singură autorizare cu card Stripe.")
  }
  return { id: session.id, reference: session.data!.id as string }
}

function validAddress(address?: CartAddress | null) {
  return !!address && !!(address.first_name?.trim() || address.last_name?.trim()) &&
    !!address.address_1?.trim() && !!address.city?.trim() && !!address.postal_code?.trim() &&
    /^[a-z]{2}$/i.test(address.country_code ?? "")
}

export async function verifyCheckout(container: MedusaContainer, cart: CheckoutCart) {
  assertCheckoutPhone(cart)
  const lines = cart.items ?? []
  if (cart.currency_code.toLowerCase() !== "ron" || !Number.isFinite(Number(cart.total)) || Number(cart.total) <= 0 ||
      !lines.length || lines.length > 100 || lines.some(line => !line.variant_id || !Number.isInteger(line.quantity) || line.quantity < 1) ||
      lines.reduce((sum, line) => sum + line.quantity, 0) > 1000) {
    invalid("Verifică produsele și totalul în RON înainte de plată.")
  }
  if (!cart.email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cart.email) ||
      !validAddress(cart.billing_address) || !validAddress(cart.shipping_address) ||
      cart.shipping_methods?.length !== 1 || !cart.shipping_methods[0]?.shipping_option_id) {
    invalid("Verifică adresa de facturare, adresa de livrare și metoda de predare.")
  }
  const session = activeStripeSession(cart)
  const config = readSourceConfig()
  const [, snapshot, variants] = await Promise.all([
    lrkClient(config).capabilities(),
    fetchCatalog(config),
    loadVariants(container, [...new Set(lines.map(line => line.variant_id!))]),
  ])
  const listings = new Map(snapshot?.listings.filter(listing => listing.published).map(listing => [listing.id, listing]))
  for (const line of lines) {
    const saved = readLineOrigin(line)
    const current = variantOrigin(variants.get(line.variant_id!))
    const approved = listings.get(current.listingId)?.variants.find(variant => variant.id === current.variantId)
    if (!approved || saved.listingId !== current.listingId || saved.variantId !== current.variantId ||
        saved.contentVersion !== current.contentVersion || saved.contentVersion !== approved.contentVersion) {
      invalid("O variantă din coș a fost retrasă sau actualizată. Adaug-o din nou.")
    }
    const clean = parsePersonalization(saved.personalization, approved.personalizationFields)
    const displayed = parsePersonalization(line.metadata?.customizations, approved.personalizationFields)
    if (JSON.stringify(clean) !== JSON.stringify(displayed)) invalid("Personalizarea coșului a fost modificată.")
  }
  return session
}
