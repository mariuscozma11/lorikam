import { MedusaError } from "@medusajs/framework/utils"

export const CHECKOUT_PHONE_ERRORS = {
  missing: "Introdu num\u0103rul de telefon pentru aceast\u0103 comand\u0103.",
  invalid: "Introdu un num\u0103r de telefon valid, de exemplu 07xx xxx xxx sau +40 7xx xxx xxx.",
}

export function checkoutPhoneError(value: unknown): string | undefined {
  const phone = typeof value === "string" ? value.trim() : ""
  if (!phone) return CHECKOUT_PHONE_ERRORS.missing
  if (phone.length > 40 || !/^\+?[\d ().-]+$/.test(phone)) return CHECKOUT_PHONE_ERRORS.invalid

  const formatted = phone.replace(/[ ().-]/g, "").replace(/^00/, "+")
  const valid = formatted.startsWith("+40")
    ? /^\+40[2-9]\d{8}$/.test(formatted)
    : formatted.startsWith("+")
      ? /^\+[1-9]\d{6,14}$/.test(formatted)
      : /^0[2-9]\d{8}$/.test(formatted)
  return valid ? undefined : CHECKOUT_PHONE_ERRORS.invalid
}

export function assertCheckoutPhone(cart: { shipping_address?: { phone?: string | null } | null }) {
  const error = checkoutPhoneError(cart.shipping_address?.phone)
  if (error) throw new MedusaError(MedusaError.Types.INVALID_DATA, error)
}
