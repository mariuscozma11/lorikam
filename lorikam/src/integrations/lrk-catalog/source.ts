import { z } from "@medusajs/framework/zod"

const id = z.string().min(1).max(120)
const contentVersion = z.string().regex(/^[a-f0-9]{64}$/)
const variant = z.object({
  id: contentVersion,
  productId: id,
  code: z.string().min(1),
  model: z.string().min(1),
  gender: z.string(),
  color: z.string(),
  size: z.string(),
  material: z.string(),
  personalizationFields: z.array(z.enum(["name", "number", "initials"])),
  contentVersion,
})
export const lrkListingSchema = z.object({
  id,
  type: z.enum(["product", "design"]),
  title: z.string().refine(value => value.trim().length > 0),
  published: z.boolean(),
  variants: z.array(variant).max(500),
})
const catalog = z.object({
  revision: z.string().min(1),
  listings: z.array(lrkListingSchema),
})

export type LrkListing = z.infer<typeof lrkListingSchema>
export type LrkVariant = z.infer<typeof variant>
export const LRK_CATALOG_LOCK = "lorikam-lrk-catalog"

export function parseCatalog(payload: unknown, preserveTitles = false) {
  const parsed = catalog.safeParse(payload)
  if (!parsed.success) {
    throw new Error("LRK returned an invalid catalog snapshot.")
  }
  const listings = new Set<string>()
  for (const row of parsed.data.listings) {
    if (
      listings.has(row.id) ||
      row.published !== (row.variants.length > 0) ||
      new Set(row.variants.map(({ id }) => id)).size !== row.variants.length
    ) {
      throw new Error("LRK returned inconsistent catalog listings.")
    }
    listings.add(row.id)
    if (!preserveTitles) row.title = row.title.trim()
  }
  return parsed.data
}

export function readSourceConfig(env = process.env) {
  const token = env.LRK_WEBSITE_INTEGRATION_TOKEN
  const configuredOrigin = env.LRK_MANAGEMENT_URL
  if (!token || token.length < 32 || !configuredOrigin) {
    throw new Error("Configure LRK_MANAGEMENT_URL and LRK_WEBSITE_INTEGRATION_TOKEN in the backend.")
  }
  let url: URL
  try {
    url = new URL(configuredOrigin)
  } catch {
    throw new Error("LRK_MANAGEMENT_URL must be an origin.")
  }
  const localHttp = env.NODE_ENV !== "production" && url.protocol === "http:" &&
    ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname)
  if ((!localHttp && url.protocol !== "https:") || url.pathname !== "/" ||
    url.search || url.hash || url.username || url.password) {
    throw new Error("LRK_MANAGEMENT_URL must be a plain HTTPS origin.")
  }
  return { origin: url.origin, token }
}

export async function fetchCatalog(
  { origin, token }: ReturnType<typeof readSourceConfig>,
  { etag, fetcher = fetch, preserveTitles = false }: {
    etag?: string
    fetcher?: typeof fetch
    preserveTitles?: boolean
  } = {},
) {
  const headers: Record<string, string> = {
    Accept: "application/json",
    Authorization: `Bearer ${token}`,
  }
  if (etag) headers["If-None-Match"] = etag
  const response = await fetcher(new URL("/website-integration/v1/catalog", origin), {
    headers,
    redirect: "error",
    signal: AbortSignal.timeout(15_000),
  })
  if (response.status === 304 && etag) return null
  if (response.status !== 200) {
    throw new Error(`LRK catalog request failed (HTTP ${response.status}).`)
  }
  return { ...parseCatalog(await response.json(), preserveTitles), etag: response.headers.get("etag") }
}
