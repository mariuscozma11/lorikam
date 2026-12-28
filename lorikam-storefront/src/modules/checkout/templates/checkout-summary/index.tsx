import { isPickupMethod, pickupLocation } from "@lib/util/checkout-handoff"
import PickupLocation from "@modules/order/components/pickup-location"
import { Heading } from "@medusajs/ui"

import ItemsPreviewTemplate from "@modules/cart/templates/preview"
import DiscountCode from "@modules/checkout/components/discount-code"
import CartTotals from "@modules/common/components/cart-totals"
import Divider from "@modules/common/components/divider"

const CheckoutSummary = ({ cart }: { cart: any }) => {
  const pickup = isPickupMethod(cart.shipping_methods?.at(-1))
  return (
    <div className="sticky top-0 flex flex-col-reverse small:flex-col gap-y-8 py-8 small:py-0 ">
      <div className="w-full bg-white flex flex-col">
        <Divider className="my-6 small:hidden" />
        <Heading
          level="h2"
          className="flex flex-row text-3xl-regular items-baseline"
        >
          În coșul tău
        </Heading>
        <Divider className="my-6" />
        <CartTotals totals={cart} pickup={pickup} />
        {pickup && (
          <div className="my-4 space-y-2">
            <p className="font-medium">Ridicare personal\u0103</p>
            <PickupLocation location={pickupLocation()} />
          </div>
        )}
        <ItemsPreviewTemplate cart={cart} />
        <div className="my-6">
          <DiscountCode cart={cart} />
        </div>
      </div>
    </div>
  )
}

export default CheckoutSummary
