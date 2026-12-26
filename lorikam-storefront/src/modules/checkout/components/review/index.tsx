"use client"

import { Heading, Text, clx } from "@medusajs/ui"

import PaymentButton from "../payment-button"
import { useSearchParams } from "next/navigation"
import LocalizedClientLink from "@modules/common/components/localized-client-link"

const Review = ({ cart, lrkCheckout = false }: { cart: any; lrkCheckout?: boolean }) => {
  const searchParams = useSearchParams()

  const isOpen = searchParams.get("step") === "review"

  const paidByGiftcard =
    cart?.gift_cards && cart?.gift_cards?.length > 0 && cart?.total === 0

  const previousStepsCompleted =
    cart.shipping_address &&
    cart.shipping_methods.length > 0 &&
    (cart.payment_collection || paidByGiftcard)

  return (
    <div className="bg-white">
      <div className="flex flex-row items-center justify-between mb-6">
        <Heading
          level="h2"
          className={clx(
            "flex flex-row text-3xl-regular gap-x-2 items-baseline",
            {
              "opacity-50 pointer-events-none select-none": !isOpen,
            }
          )}
        >
          Verificare
        </Heading>
      </div>
      {isOpen && previousStepsCompleted && (
        <>
          <div className="flex items-start gap-x-1 w-full mb-6">
            <div className="w-full">
              {/* The customer can only "confirm they have read" these documents if
                  they can actually open them, so each one is a link. */}
              <Text className="txt-medium-plus text-ui-fg-base mb-1">
                Apăsând butonul Plasează comanda, confirmi că ai citit,
                înțeles și acceptat{" "}
                <LocalizedClientLink
                  href="/termeni-si-conditii"
                  className="underline"
                >
                  Termenii și Condițiile
                </LocalizedClientLink>
                ,{" "}
                <LocalizedClientLink href="/retururi" className="underline">
                  Politica de Vânzare și Retur
                </LocalizedClientLink>{" "}
                și că ai luat la cunoștință{" "}
                <LocalizedClientLink
                  href="/politica-de-confidentialitate"
                  className="underline"
                >
                  Politica de Confidențialitate
                </LocalizedClientLink>
                .
              </Text>
            </div>
          </div>
          {lrkCheckout && <p className="mb-4 text-sm">Cardul este autorizat la plasare. Plata se încasează după acceptarea comenzii.</p>}
          <PaymentButton cart={cart} lrkCheckout={lrkCheckout} data-testid="submit-order-button" />
        </>
      )}
    </div>
  )
}

export default Review
