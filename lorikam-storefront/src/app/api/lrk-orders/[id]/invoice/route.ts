
import { getAuthHeaders } from "@lib/data/cookies"
import { invoicePathFor } from "@lib/util/account-order-path"
import { websiteOrderAccess } from "@lib/util/lrk-website"

const privateHeaders = { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" }

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!websiteOrderAccess()) return new Response(null, { status: 404, headers: privateHeaders })
  const { id } = await params
  const auth = await getAuthHeaders()
  const origin = process.env.MEDUSA_BACKEND_URL
  const signInPath = invoicePathFor("ro", id)
  if (!signInPath || !origin) return new Response(null, { status: 404, headers: privateHeaders })
  const signIn = () => new Response(null, {
    status: 307,
    headers: { ...privateHeaders, Location: signInPath },
  })
  if (!("authorization" in auth)) return signIn()
  const result = await fetch(new URL("/store/lrk-orders/" + encodeURIComponent(id) + "/invoice", origin), {
    cache: "no-store", redirect: "error", signal: AbortSignal.timeout(20_000),
    headers: { ...auth, "x-publishable-api-key": process.env.NEXT_PUBLIC_MEDUSA_PUBLISHABLE_KEY ?? "" },
  }).catch(() => null)
  if (result?.status === 401) return signIn()
  if (result?.status === 404) return new Response(null, { status: 404, headers: privateHeaders })
  if (!result?.ok || result.headers.get("content-type")?.split(";")[0] !== "application/pdf") {
    return new Response(null, { status: 502, headers: privateHeaders })
  }
  return new Response(result.body, { headers: {
    ...privateHeaders, "Content-Type": "application/pdf", "Content-Disposition": "attachment; filename=factura.pdf",
  } })
}
