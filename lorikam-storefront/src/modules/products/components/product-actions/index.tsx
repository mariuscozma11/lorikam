"use client"

import { useCartCount } from "@lib/context/cart-count"
import { addToCart } from "@lib/data/cart"
import { useIntersection } from "@lib/hooks/use-in-view"
import { HttpTypes } from "@medusajs/types"
import { Button } from "@medusajs/ui"
import Divider from "@modules/common/components/divider"
import OptionSelect from "@modules/products/components/product-actions/option-select"
import CustomizationFields, {
  CustomizationField,
  validateCustomizationFields,
} from "@modules/products/components/customization-fields"
import { isEqual } from "lodash"
import { useParams, useRouter } from "next/navigation"
import { useEffect, useMemo, useRef, useState, useTransition } from "react"
import ProductPrice from "../product-price"
import MobileActions from "./mobile-actions"

type ColorMap = Record<string, string>

type ProductActionsProps = {
  product: HttpTypes.StoreProduct
  region: HttpTypes.StoreRegion
  disabled?: boolean
  onOptionsChange?: (options: Record<string, string | undefined>) => void
  lrkCheckout?: boolean
}

const optionsAsKeymap = (
  variantOptions: HttpTypes.StoreProductVariant["options"]
) => {
  return variantOptions?.reduce((acc: Record<string, string>, varopt: any) => {
    acc[varopt.option_id] = varopt.value
    return acc
  }, {})
}

export default function ProductActions({
  product,
  disabled,
  onOptionsChange,
  lrkCheckout = false,
}: ProductActionsProps) {
  const [options, setOptions] = useState<Record<string, string | undefined>>({})
  const router = useRouter()
  const cartCount = useCartCount()
  const [isAdding, setIsAdding] = useState(false)
  const [isRefreshing, startRefresh] = useTransition()
  const [addError, setAddError] = useState<string | null>(null)
  const [isInteractive, setIsInteractive] = useState(false)
  const cartUpdating = isAdding || isRefreshing
  const actionsDisabled = !isInteractive || !!disabled || cartUpdating
  const [quantity, setQuantity] = useState(1)
  const [customizationValues, setCustomizationValues] = useState<Record<string, string>>({})
  const [customizationErrors, setCustomizationErrors] = useState<Record<string, string>>({})
  const countryCode = useParams().countryCode as string

  useEffect(() => {
    setIsInteractive(true)
  }, [])

  // If there is only 1 variant, preselect the options
  useEffect(() => {
    if (product.variants?.length === 1) {
      const variantOptions = optionsAsKeymap(product.variants[0].options)
      setOptions(variantOptions ?? {})
    }
  }, [product.variants])

  const selectedVariant = useMemo(() => {
    if (!product.variants || product.variants.length === 0) {
      return
    }

    return product.variants.find((v) => {
      const variantOptions = optionsAsKeymap(v.options)
      return isEqual(variantOptions, options)
    })
  }, [product.variants, options])

  const customizationFields = useMemo(() => {
    const local = product.metadata?.customization_fields
    const configured = Array.isArray(local) ? local as CustomizationField[] : []
    if (!lrkCheckout) return configured
    const catalog = selectedVariant?.metadata?.lrk_catalog as { personalization_fields?: string[] } | undefined
    const labels: Record<string, string> = { name: "Nume", number: "Număr", initials: "Inițiale" }
    return (catalog?.personalization_fields ?? []).filter(key => Object.hasOwn(labels, key)).map(key => (
      configured.find(field => field.key === key) ?? {
        key, label: labels[key], type: key === "number" ? "number" as const : "text" as const,
        required: false, maxLength: 200,
      }
    ))
  }, [lrkCheckout, product.metadata, selectedVariant?.metadata])

  // Max quantity based on inventory
  const maxQuantity = useMemo(() => {
    if (!selectedVariant?.manage_inventory) return 10
    if (selectedVariant?.allow_backorder) return 10
    return Math.min(selectedVariant?.inventory_quantity || 1, 10)
  }, [selectedVariant])

  // update the options when a variant is selected/deselected
  const setOptionValue = (optionId: string, value: string) => {
    setOptions((prev) => ({
      ...prev,
      // Empty string means deselection - set to undefined
      [optionId]: value === "" ? undefined : value,
    }))
  }

  // Notify parent of options changes for image filtering
  useEffect(() => {
    onOptionsChange?.(options)
  }, [options, onOptionsChange])

  //check if the selected options produce a valid variant
  const isValidVariant = useMemo(() => {
    return product.variants?.some((v) => {
      const variantOptions = optionsAsKeymap(v.options)
      return isEqual(variantOptions, options)
    })
  }, [product.variants, options])

  useEffect(() => {
    if (!isInteractive) return

    const url = new URL(window.location.href)
    const value = isValidVariant ? selectedVariant?.id ?? null : null
    if (url.searchParams.get("v_id") === value) return

    if (value) {
      url.searchParams.set("v_id", value)
    } else {
      url.searchParams.delete("v_id")
    }

    // The selection is local. Next synchronizes search params from the
    // history update without starting a competing server navigation.
    window.history.replaceState(null, "", url)
  }, [isInteractive, isValidVariant, selectedVariant?.id])

  // check if the selected variant is in stock
  const inStock = useMemo(() => {
    // If we don't manage inventory, we can always add to cart
    if (selectedVariant && !selectedVariant.manage_inventory) {
      return true
    }

    // If we allow back orders on the variant, we can add to cart
    if (selectedVariant?.allow_backorder) {
      return true
    }

    // If there is inventory available, we can add to cart
    if (
      selectedVariant?.manage_inventory &&
      (selectedVariant?.inventory_quantity || 0) > 0
    ) {
      return true
    }

    // Otherwise, we can't add to cart
    return false
  }, [selectedVariant])

  const actionsRef = useRef<HTMLDivElement>(null)

  const inView = useIntersection(actionsRef, "0px")

  // Extract color map from product metadata
  const colorMap = (product.metadata?.color_map as ColorMap) || {}

  // Check if customization is valid
  const isCustomizationValid = useMemo(() => {
    if (customizationFields.length === 0) return true
    const { isValid } = validateCustomizationFields(customizationFields, customizationValues)
    return isValid
  }, [customizationFields, customizationValues])

  // add the selected variant to the cart
  const handleAddToCart = async () => {
    if (actionsDisabled || !selectedVariant?.id) return null

    // Validate customization fields if present
    if (customizationFields.length > 0) {
      const { isValid, errors } = validateCustomizationFields(customizationFields, customizationValues)
      setCustomizationErrors(errors)
      if (!isValid) return null
    }

    setAddError(null)
    setIsAdding(true)

    // Build metadata with customizations if present. Labels ride along so the
    // cart/order lines can show "Număr tricou" instead of prettifying the
    // slug key into "Num R Tricou".
    const metadata = customizationFields.length > 0
      ? {
          customizations: lrkCheckout
            ? Object.fromEntries(customizationFields.map(field => [field.key, customizationValues[field.key] ?? ""]))
            : customizationValues,
          customization_labels: Object.fromEntries(
            customizationFields.map((f) => [f.key, f.label])
          ),
        }
      : undefined

    try {
      const count = await addToCart({
        variantId: selectedVariant.id,
        quantity,
        countryCode,
        metadata,
      })

      if (customizationFields.length > 0) {
        setCustomizationValues({})
        setCustomizationErrors({})
      }
      setQuantity(1)

      cartCount?.publishCount(count)
      if (count === null) {
        setAddError("Nu am putut confirma actualizarea. Verifică mai întâi coșul.")
        return
      }
      // Read the revalidated cart in the current navigation after the write.
      startRefresh(() => router.refresh())
    } catch {
      setAddError("Nu am putut confirma actualizarea. Verifică mai întâi coșul.")
    } finally {
      setIsAdding(false)
    }
  }

  return (
    <>
      <div className="flex flex-col gap-y-2" ref={actionsRef}>
        <div>
          {(product.variants?.length ?? 0) > 1 && (
            <div className="flex flex-col gap-y-4">
              {(product.options || []).map((option) => {
                return (
                  <div key={option.id}>
                    <OptionSelect
                      option={option}
                      current={options[option.id]}
                      updateOption={setOptionValue}
                      title={option.title ?? ""}
                      data-testid="product-options"
                      disabled={actionsDisabled}
                      colorMap={colorMap}
                      variants={product.variants}
                      currentOptions={options}
                    />
                  </div>
                )
              })}
              <Divider />
            </div>
          )}
        </div>

        <ProductPrice product={product} variant={selectedVariant} />

        {/* Customization Fields */}
        {customizationFields.length > 0 && (
          <>
            <Divider />
            <CustomizationFields
              fields={customizationFields}
              values={customizationValues}
              onChange={setCustomizationValues}
              errors={customizationErrors}
              disabled={actionsDisabled}
            />
          </>
        )}

        <div className="flex items-center gap-x-4">
          {/* Quantity Controls */}
          {selectedVariant && inStock && (
            <div className="flex items-center border border-ui-border-base rounded-md">
              <button
                type="button"
                onClick={() => setQuantity((q) => Math.max(1, q - 1))}
                disabled={quantity <= 1 || actionsDisabled}
                className="w-10 h-10 flex items-center justify-center text-ui-fg-base hover:bg-ui-bg-base-hover disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
                aria-label="Scade cantitatea"
              >
                −
              </button>
              <span className="w-12 text-center text-ui-fg-base font-medium">
                {quantity}
              </span>
              <button
                type="button"
                onClick={() => setQuantity((q) => Math.min(maxQuantity, q + 1))}
                disabled={quantity >= maxQuantity || actionsDisabled}
                className="w-10 h-10 flex items-center justify-center text-ui-fg-base hover:bg-ui-bg-base-hover disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
                aria-label="Crește cantitatea"
              >
                +
              </button>
            </div>
          )}
          <Button
            onClick={handleAddToCart}
            disabled={
              !inStock ||
              !selectedVariant ||
              actionsDisabled ||
              !isValidVariant ||
              !isCustomizationValid
            }
            variant="primary"
            className="flex-1 h-10"
            isLoading={cartUpdating}
            data-testid="add-product-button"
          >
            {!selectedVariant || !isValidVariant
              ? "Selectează varianta"
              : !inStock
              ? "Stoc epuizat"
              : "Adaugă în coș"}
          </Button>
        </div>
        {addError && (
          <p role="alert" data-testid="cart-add-error" className="text-sm text-rose-600">
            {addError}
          </p>
        )}
        <MobileActions
          addError={addError}
          product={product}
          variant={selectedVariant}
          options={options}
          updateOptions={setOptionValue}
          inStock={inStock}
          handleAddToCart={handleAddToCart}
          isAdding={cartUpdating}
          show={!inView}
          optionsDisabled={actionsDisabled}
          colorMap={colorMap}
          quantity={quantity}
          setQuantity={setQuantity}
          maxQuantity={maxQuantity}
        />
      </div>
    </>
  )
}
