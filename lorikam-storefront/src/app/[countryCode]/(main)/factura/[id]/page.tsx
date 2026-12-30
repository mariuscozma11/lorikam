import { retrieveCustomer } from "@lib/data/customer"
import { getWebsiteOrder } from "@lib/data/lrk-orders"
import { invoicePathFor } from "@lib/util/account-order-path"
import { websiteOrderAccess } from "@lib/util/lrk-website"
import LoginTemplate from "@modules/account/templates/login-template"
import type { Metadata } from "next"
import { notFound } from "next/navigation"

export const metadata: Metadata = {
  title: "Factură",
  robots: { index: false, follow: false },
  referrer: "same-origin",
}

export const dynamic = "force-dynamic"

export default async function InvoicePage({ params }: {
  params: Promise<{ countryCode: string; id: string }>
}) {
  const { countryCode, id } = await params
  const path = invoicePathFor(countryCode, id)
  if (!path || !websiteOrderAccess()) notFound()

  const customer = await retrieveCustomer(true)
  if (!customer) {
    return (
      <main className="content-container max-w-lg py-12">
        <h1 className="text-xl font-semibold">Factura comenzii</h1>
        <p>Intră în cont pentru a descărca factura.</p>
        <LoginTemplate orderReturnTo={path} />
      </main>
    )
  }

  const order = await getWebsiteOrder(id)
  if (!order?.invoice) notFound()

  return (
    <main className="content-container max-w-lg space-y-4 py-12">
      <h1 className="text-xl font-semibold">Factura {order.invoice.series} {order.invoice.number}</h1>
      <a className="underline" href={`/api/lrk-orders/${encodeURIComponent(id)}/invoice`}>
        Descarcă factura PDF
      </a>
    </main>
  )
}
