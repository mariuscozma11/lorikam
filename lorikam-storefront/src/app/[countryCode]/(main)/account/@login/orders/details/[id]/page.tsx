import { accountOrderPathFor } from "@lib/util/account-order-path"
import LoginTemplate from "@modules/account/templates/login-template"

export default async function OrderLoginPage({
  params,
}: {
  params: Promise<{ countryCode: string; id: string }>
}) {
  const { countryCode, id } = await params
  return <LoginTemplate orderReturnTo={accountOrderPathFor(countryCode, id)} />
}
