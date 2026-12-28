import { pickupLocation } from "@lib/util/checkout-handoff"
import { retrieveOrder } from "@lib/data/orders"
import { getWebsiteOrder } from "@lib/data/lrk-orders"
import OrderProgress from "@modules/order/components/website-progress"
import OrderDetailsTemplate from "@modules/order/templates/order-details-template"
import { Metadata } from "next"
import { notFound } from "next/navigation"

type Props = {
  params: Promise<{ id: string }>
}

export async function generateMetadata(props: Props): Promise<Metadata> {
  const params = await props.params
  const order = await retrieveOrder(params.id).catch(() => null)

  if (!order) {
    notFound()
  }

  return {
    title: `Comanda #${order.display_id}`,
    description: `Vizualizează comanda ta`,
  }
}

export default async function OrderDetailPage(props: Props) {
  const params = await props.params
  const order = await retrieveOrder(params.id).catch(() => null)

  if (!order) {
    notFound()
  }

  const website = await getWebsiteOrder(order.id)
  return (
    <>
      <OrderDetailsTemplate order={order} />
      {website?.progress && <OrderProgress progress={website.progress} location={pickupLocation()} />}
      {website?.invoice && <a className="inline-block mt-4 underline" href={`/api/lrk-orders/${encodeURIComponent(order.id)}/invoice`}>
        Descarcă factura {website.invoice.series} {website.invoice.number}
      </a>}
    </>
  )
}
