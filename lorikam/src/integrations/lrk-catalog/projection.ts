import { createHash } from "node:crypto"
import type { LrkListing, LrkVariant } from "./source"

export const EXTERNAL_ID_PREFIX = "lrk:listing:"
const digest = (value: string) => createHash("sha256").update(value).digest("hex")
export const externalId = (id: string) => EXTERNAL_ID_PREFIX + id
export const initialHandle = (id: string) => "lrk-" + digest(id).slice(0, 24)

const optionNames = ["Croi", "Culoare", "Mărime", "Material"] as const
const optionValues = (v: LrkVariant) => [
  v.gender || "Nespecificat",
  v.color || "Nespecificată",
  v.size || "Unică",
  v.material || "Standard",
]

export function projectListing(listing: LrkListing) {
  const entries = listing.variants.map(variant => ({ variant, values: optionValues(variant) }))
  const signatures = new Map<string, number>()
  for (const { values } of entries) {
    const key = JSON.stringify(values)
    signatures.set(key, (signatures.get(key) ?? 0) + 1)
  }
  // Keep the entire approved selection even when two LRK SKUs share the same displayed options.
  const choices = entries.map(({ variant, values }) => {
    if (signatures.get(JSON.stringify(values)) === 1) return values
    return [...values.slice(0, 2), `${values[2]} · ${variant.code} · ${variant.id.slice(0, 12)}`, values[3]]
  })
  const options = optionNames.map((title, i) => ({
    title,
    values: [...new Set(choices.map(values => values[i]))],
  }))
  const variants = entries.map(({ variant }, index) => {
    const values = choices[index]
    return {
      title: values.join(" / "),
      sku: "LRK-" + digest(JSON.stringify([listing.id, variant.id])).slice(0, 32),
      manage_inventory: false,
      options: Object.fromEntries(optionNames.map((name, i) => [name, values[i]])),
      metadata: {
        lrk_catalog: {
          variant_id: variant.id,
          content_version: variant.contentVersion,
          code: variant.code,
          personalization_fields: variant.personalizationFields,
        },
      },
    }
  })
  return { options, variants }
}
