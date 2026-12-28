import { HttpTypes } from "@medusajs/types"
import { Container } from "@medusajs/ui"
import Checkbox from "@modules/common/components/checkbox"
import Input from "@modules/common/components/input"
import { mapKeys } from "lodash"
import React, { useEffect, useMemo, useState } from "react"
import AddressSelect from "../address-select"
import CountrySelect from "../country-select"

const ShippingAddress = ({
  customer,
  cart,
  checked,
  onChange,
}: {
  customer: HttpTypes.StoreCustomer | null
  cart: HttpTypes.StoreCart | null
  checked: boolean
  onChange: () => void
}) => {
  const [formData, setFormData] = useState<Record<string, any>>({
    "shipping_address.first_name": cart?.shipping_address?.first_name || "",
    "shipping_address.last_name": cart?.shipping_address?.last_name || "",
    "shipping_address.address_1": cart?.shipping_address?.address_1 || "",
    "shipping_address.company": cart?.shipping_address?.company || "",
    "shipping_address.postal_code": cart?.shipping_address?.postal_code || "",
    "shipping_address.city": cart?.shipping_address?.city || "",
    "shipping_address.country_code": cart?.shipping_address?.country_code || "",
    "shipping_address.province": cart?.shipping_address?.province || "",
    "shipping_address.phone": cart?.shipping_address?.phone || "",
    email: cart?.email || "",
    company_name: (cart?.metadata?.company_name as string) || "",
    company_cui: (cart?.metadata?.company_cui as string) || "",
    company_reg_com: (cart?.metadata?.company_reg_com as string) || "",
  })

  const [isCompany, setIsCompany] = useState<boolean>(
    Boolean(cart?.metadata?.is_company)
  )

  const [saveAddress, setSaveAddress] = useState(true)

  const countriesInRegion = useMemo(
    () => cart?.region?.countries?.map((c) => c.iso_2),
    [cart?.region]
  )

  // check if customer has saved addresses that are in the current region
  const addressesInRegion = useMemo(
    () =>
      customer?.addresses.filter(
        (a) => a.country_code && countriesInRegion?.includes(a.country_code)
      ),
    [customer?.addresses, countriesInRegion]
  )

  const setFormAddress = (
    address?: HttpTypes.StoreCartAddress,
    email?: string
  ) => {
    address &&
      setFormData((prevState: Record<string, any>) => ({
        ...prevState,
        "shipping_address.first_name": address?.first_name || "",
        "shipping_address.last_name": address?.last_name || "",
        "shipping_address.address_1": address?.address_1 || "",
        "shipping_address.company": address?.company || "",
        "shipping_address.postal_code": address?.postal_code || "",
        "shipping_address.city": address?.city || "",
        "shipping_address.country_code": address?.country_code || "",
        "shipping_address.province": address?.province || "",
        "shipping_address.phone": address?.phone || "",
        company_name: address?.company || prevState.company_name || "",
      }))

    // A saved address carrying a company is a B2B one — open the block so the
    // fiscal fields are visible (and required) instead of silently empty.
    if (address?.company) {
      setIsCompany(true)
    }

    email &&
      setFormData((prevState: Record<string, any>) => ({
        ...prevState,
        email: email,
      }))
  }

  useEffect(() => {
    // Ensure cart is not null and has a shipping_address before setting form data
    if (cart && cart.shipping_address) {
      setFormAddress(cart?.shipping_address, cart?.email)
    }

    if (cart && !cart.email && customer?.email) {
      setFormAddress(undefined, customer.email)
    }
  }, [cart]) // Add cart as a dependency

  // Prefill from the account on a fresh cart: the customer's default shipping
  // address (or the first one usable in this region), falling back to the
  // name/phone on the profile so a logged-in customer never retypes them.
  useEffect(() => {
    if (!customer || cart?.shipping_address) {
      return
    }

    const defaultAddress =
      addressesInRegion?.find((a) => a.is_default_shipping) ||
      addressesInRegion?.[0]

    if (defaultAddress) {
      setFormAddress(
        defaultAddress as HttpTypes.StoreCartAddress,
        cart?.email || customer.email
      )
      return
    }

    setFormData((prevState: Record<string, any>) => ({
      ...prevState,
      "shipping_address.first_name":
        prevState["shipping_address.first_name"] || customer.first_name || "",
      "shipping_address.last_name":
        prevState["shipping_address.last_name"] || customer.last_name || "",
      "shipping_address.phone":
        prevState["shipping_address.phone"] || customer.phone || "",
      email: prevState.email || customer.email || "",
    }))
  }, [customer, cart?.shipping_address, addressesInRegion])

  const handleChange = (
    e: React.ChangeEvent<
      HTMLInputElement | HTMLInputElement | HTMLSelectElement
    >
  ) => {
    setFormData({
      ...formData,
      [e.target.name]: e.target.value,
    })
  }

  return (
    <>
      {customer && (addressesInRegion?.length || 0) > 0 && (
        <Container className="mb-6 flex flex-col gap-y-4 p-5">
          <p className="text-small-regular">
            {`Salut ${customer.first_name}, dorești să folosești una din adresele salvate?`}
          </p>
          <AddressSelect
            addresses={customer.addresses}
            addressInput={
              mapKeys(formData, (_, key) =>
                key.replace("shipping_address.", "")
              ) as HttpTypes.StoreCartAddress
            }
            onSelect={setFormAddress}
          />
        </Container>
      )}
      <div className="grid grid-cols-2 gap-4">
        <Input
          label="Prenume"
          name="shipping_address.first_name"
          autoComplete="given-name"
          value={formData["shipping_address.first_name"]}
          onChange={handleChange}
          required
          data-testid="shipping-first-name-input"
        />
        <Input
          label="Nume"
          name="shipping_address.last_name"
          autoComplete="family-name"
          value={formData["shipping_address.last_name"]}
          onChange={handleChange}
          required
          data-testid="shipping-last-name-input"
        />
        <Input
          label="Adresă"
          name="shipping_address.address_1"
          autoComplete="address-line1"
          value={formData["shipping_address.address_1"]}
          onChange={handleChange}
          required
          data-testid="shipping-address-input"
        />
        <Input
          label="Cod postal"
          name="shipping_address.postal_code"
          autoComplete="postal-code"
          value={formData["shipping_address.postal_code"]}
          onChange={handleChange}
          required
          data-testid="shipping-postal-code-input"
        />
        <Input
          label="Oraș"
          name="shipping_address.city"
          autoComplete="address-level2"
          value={formData["shipping_address.city"]}
          onChange={handleChange}
          required
          data-testid="shipping-city-input"
        />
        <CountrySelect
          name="shipping_address.country_code"
          autoComplete="country"
          region={cart?.region}
          value={formData["shipping_address.country_code"]}
          onChange={handleChange}
          required
          data-testid="shipping-country-select"
        />
        <Input
          label="Judet"
          name="shipping_address.province"
          autoComplete="address-level1"
          value={formData["shipping_address.province"]}
          onChange={handleChange}
          // The courier routes on județ, so a Romanian address is undeliverable
          // without it.
          required
          data-testid="shipping-province-input"
        />
      </div>
      <div className="my-8 space-y-4">
        <Checkbox
          label="Comand pe firmă (persoană juridică)"
          name="is_company"
          checked={isCompany}
          onChange={() => setIsCompany((prev) => !prev)}
          data-testid="is-company-checkbox"
        />

        {isCompany && (
          <div className="grid grid-cols-2 gap-4 pt-2">
            <Input
              label="Denumire firmă"
              name="company_name"
              autoComplete="organization"
              value={formData.company_name}
              onChange={handleChange}
              required
              data-testid="company-name-input"
            />
            <Input
              label="CUI / CIF"
              name="company_cui"
              value={formData.company_cui}
              onChange={handleChange}
              required
              data-testid="company-cui-input"
            />
            <Input
              label="Nr. Reg. Comerțului"
              name="company_reg_com"
              value={formData.company_reg_com}
              onChange={handleChange}
              required
              data-testid="company-reg-com-input"
            />
          </div>
        )}

        <Checkbox
          label="Adresa de facturare este aceeași cu cea de livrare"
          name="same_as_billing"
          checked={checked}
          onChange={onChange}
          data-testid="billing-address-checkbox"
        />
        {customer && (
          <Checkbox
            label="Salvează adresa în contul meu"
            name="save_address"
            checked={saveAddress}
            onChange={() => setSaveAddress((prev) => !prev)}
            data-testid="save-address-checkbox"
          />
        )}
      </div>
      <div className="grid grid-cols-2 gap-4 mb-4">
        <Input
          label="Email"
          name="email"
          type="email"
          title="Introdu o adresa de email valida."
          autoComplete="email"
          value={formData.email}
          onChange={handleChange}
          required
          data-testid="shipping-email-input"
        />
        <Input
          label="Telefon"
          name="shipping_address.phone"
          type="tel"
          autoComplete="tel"
          value={formData["shipping_address.phone"]}
          onChange={handleChange}
          // Cargus can't deliver without a phone number, and the confirmation
          // email only prints "Tel:" when one was collected.
          required
          data-testid="shipping-phone-input"
        />
      </div>
    </>
  )
}

export default ShippingAddress
