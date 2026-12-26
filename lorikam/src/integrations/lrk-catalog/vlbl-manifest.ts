import { createHash } from "node:crypto"
import { isDeepStrictEqual } from "node:util"
import { z } from "@medusajs/framework/zod"
import { lrkListingSchema, type LrkListing } from "./source"

export const VLBL_TITLE = "Tricou VLBL"
const variantCount = 36
const totals = new Map([["bărbați", 14], ["femei", 12], ["copii", 10]])
const manifestSchema = lrkListingSchema.extend({
  title: z.literal(VLBL_TITLE),
  published: z.literal(true),
  variants: lrkListingSchema.shape.variants.length(variantCount),
})

const byId = (listing: LrkListing) =>
  [...listing.variants].sort((a, b) => a.id.localeCompare(b.id))

export function readVlblManifest(text: string, listingId: string) {
  let payload: unknown
  try {
    payload = JSON.parse(text)
  } catch {
    throw new Error("The approved VLBL manifest must be valid JSON.")
  }
  const parsed = manifestSchema.safeParse(payload)
  if (!parsed.success || parsed.data.id !== listingId) {
    throw new Error("The approved manifest must match the requested ID, Tricou VLBL and exactly 36 variants.")
  }

  const { variants } = parsed.data
  const ids = new Set(variants.map(variant => variant.id))
  const counts = new Map<string, number>()
  const colors = new Set<string>()
  for (const { gender, color } of variants) {
    const group = gender.trim().toLowerCase()
    counts.set(group, (counts.get(group) ?? 0) + 1)
    colors.add(color.trim().toLowerCase())
  }
  if (ids.size !== variantCount || counts.size !== totals.size ||
    [...totals].some(([group, count]) => counts.get(group) !== count) ||
    colors.size !== 2 || !colors.has("alb") || !colors.has("negru")) {
    throw new Error("The approved VLBL manifest must contain unique variants, 14 men, 12 women, 10 children, white and black.")
  }
  return {
    listing: parsed.data,
    sha256: createHash("sha256").update(text).digest("hex"),
  }
}

export function checkVlblExport(listing: LrkListing | undefined, manifest: LrkListing) {
  if (!listing?.published || listing.id !== manifest.id || listing.title !== VLBL_TITLE ||
    listing.type !== manifest.type || !isDeepStrictEqual(byId(listing), byId(manifest))) {
    throw new Error("The current LRK export differs from the approved VLBL manifest. No product was imported.")
  }
  return listing
}
