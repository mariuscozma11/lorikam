// Liveness probe for Railway's deploy healthcheck (.railway/railway.ts).
//
// Railway keeps the previous deployment serving until this answers 200, so a
// build that boots broken never replaces a working store. It lives under /api
// because the middleware matcher skips that prefix: any other path gets
// redirected to /<countryCode> (a 307, which Railway does not count as
// healthy) and makes the probe depend on the backend being reachable - a
// backend hiccup should not block a storefront deploy.
export const dynamic = "force-dynamic"

export function GET() {
  return Response.json({ ok: true })
}
