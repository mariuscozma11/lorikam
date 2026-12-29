import { retrieveCustomer } from "@lib/data/customer"
import { customerOwnsOrder, retrieveOrder } from "@lib/data/orders"
import { accountOrderPathFor } from "@lib/util/account-order-path"
import LoginTemplate from "@modules/account/templates/login-template"
import { getWebsiteOrder } from "@lib/data/lrk-orders"
import OrderDetailsTemplate from "@modules/order/templates/order-details-template"
import { Metadata } from "next"
import { notFound } from "next/navigation"

type Props = {
  params: Promise<{ countryCode: string; id: string }>
}

export const metadata: Metadata = {
  title: "Detaliile comenzii",
  robots: { index: false, follow: false },
  referrer: "same-origin",
}

export default async function OrderDetailPage(props: Props) {
  const params = await props.params
  const customer = await retrieveCustomer(true)
  if (!customer) {
    return <LoginTemplate orderReturnTo={accountOrderPathFor(params.countryCode, params.id)} />
  }

  const ownsOrder = await customerOwnsOrder(params.id, customer.id).catch(() => false)
  if (!ownsOrder) notFound()

  const order = await retrieveOrder(params.id, true).catch(() => null)
  if (!order || order.customer_id !== customer.id) notFound()

  const website = await getWebsiteOrder(order.id)
  return <OrderDetailsTemplate order={order} progress={website?.progress} invoice={website?.invoice} />
}
