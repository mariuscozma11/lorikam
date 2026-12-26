import { fetchCatalog, parseCatalog, readSourceConfig, type LrkListing } from "../source"
import { projectListing } from "../projection"

const origin = "https://management.example.test"
const token = "synthetic-token-for-catalog-tests-only"

describe("LRK catalog source", () => {
  it("uses the service token and last ETag without following redirects", async () => {
    const request = jest.fn(async () => new Response(null, { status: 304 }))
    await expect(fetchCatalog({ origin, token }, { etag: '"etag"', fetcher: request })).resolves.toBeNull()
    expect(request).toHaveBeenCalledWith(
      new URL("/website-integration/v1/catalog", origin),
      expect.objectContaining({ redirect: "error", headers: {
        Accept: "application/json", Authorization: `Bearer ${token}`, "If-None-Match": '"etag"',
      } })
    )
  })

  it("rejects unavailable or malformed exports and only accepts a complete snapshot", async () => {
    const unavailable = async () => Response.json({ error: "Unconfigured" }, { status: 503 })
    const malformed = async () => Response.json({ revision: "a" })
    await expect(fetchCatalog({ origin, token }, { fetcher: unavailable })).rejects.toThrow("HTTP 503")
    await expect(fetchCatalog({ origin, token }, { fetcher: malformed })).rejects.toThrow("invalid catalog snapshot")
    expect(() => parseCatalog({ revision: "a", listings: [
      { id: "p1", title: "Test", type: "product", published: true, variants: [] },
    ] })).toThrow("inconsistent")
    expect(parseCatalog({ revision: "a", listings: [] })).toEqual({ revision: "a", listings: [] })
  })

  it("requires HTTPS in production and rejects origins with credentials or a path", () => {
    for (const url of ["http://localhost", "https://user:secret@example.test", origin + "/catalog"]) {
      expect(() => readSourceConfig({ NODE_ENV: "production",
        LRK_WEBSITE_INTEGRATION_TOKEN: token, LRK_MANAGEMENT_URL: url })).toThrow("plain HTTPS origin")
    }
  })

  it("keeps duplicate display combinations distinct and needs no inventory or default price", () => {
    const sample: LrkListing["variants"][number] = {
      id: "1".repeat(64), contentVersion: "a".repeat(64), productId: "p1", code: "LRK-TEST",
      model: "Tricou", gender: "Copii", color: "alb", size: "S", material: "", personalizationFields: [],
    }
    const row: LrkListing = {
      id: "test", title: "Tricou", type: "design", published: true,
      variants: [sample, { ...sample, id: "2".repeat(64), productId: "p2" }],
    }
    const projected = projectListing(row)
    expect(projected.variants).toHaveLength(2)
    expect(new Set(projected.variants.map(item => item.options["Mărime"])).size).toBe(2)
    expect(new Set(projected.variants.map(item => item.sku)).size).toBe(2)
    for (const item of projected.variants) {
      expect(item.manage_inventory).toBe(false)
      expect(item).not.toHaveProperty("prices")
    }
  })
})
