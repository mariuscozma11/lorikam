"use client"

import { Table, Text, clx } from "@medusajs/ui"
import { updateLineItem } from "@lib/data/cart"
import customizationLabel from "@lib/util/customization-label"
import { HttpTypes } from "@medusajs/types"
import CartItemSelect from "@modules/cart/components/cart-item-select"
import ErrorMessage from "@modules/checkout/components/error-message"
import DeleteButton from "@modules/common/components/delete-button"
import LineItemOptions from "@modules/common/components/line-item-options"
import LineItemPrice from "@modules/common/components/line-item-price"
import LineItemUnitPrice from "@modules/common/components/line-item-unit-price"
import LocalizedClientLink from "@modules/common/components/localized-client-link"
import Spinner from "@modules/common/icons/spinner"
import Thumbnail from "@modules/products/components/thumbnail"
import { useState } from "react"

type ItemProps = {
  item: HttpTypes.StoreCartLineItem
  type?: "full" | "preview"
  currencyCode: string
}

const Item = ({ item, type = "full", currencyCode }: ItemProps) => {
  const [updating, setUpdating] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const changeQuantity = async (quantity: number) => {
    setError(null)
    setUpdating(true)

    await updateLineItem({
      lineId: item.id,
      quantity,
    })
      .catch((err) => {
        setError(err.message)
      })
      .finally(() => {
        setUpdating(false)
      })
  }

  // TODO: Update this to grab the actual max inventory
  const maxQtyFromInventory = 10
  const maxQuantity = item.variant?.manage_inventory ? 10 : maxQtyFromInventory

  return (
    <Table.Row
      role="row"
      className="w-full max-small:grid max-small:grid-cols-[3.5rem_minmax(0,1fr)_minmax(0,1fr)] max-small:gap-x-3 max-small:gap-y-2 max-small:py-3 max-small:[&>td]:min-w-0 max-small:[&>td]:!p-0 max-small:[&>td]:[overflow-wrap:anywhere]"
      data-testid="product-row"
    >
      <Table.Cell role="cell" className="pl-4 p-4 w-24 max-small:w-auto">
        <LocalizedClientLink
          href={`/products/${item.product_handle}`}
          className={clx("flex", {
            "w-16 max-small:w-full": type === "preview",
            "small:w-24 w-12": type === "full",
          })}
        >
          <Thumbnail
            thumbnail={(item.variant as any)?.images?.[0]?.url || item.thumbnail}
            images={item.variant?.product?.images}
            size="square"
          />
        </LocalizedClientLink>
      </Table.Cell>

      <Table.Cell role="cell" className="text-left max-small:col-span-2">
        <Text
          className="txt-medium-plus text-ui-fg-base"
          data-testid="product-title"
        >
          {item.product_title}
        </Text>
        <LineItemOptions variant={item.variant} data-testid="product-variant" />
        {/* Display customizations if present */}
        {!!item.metadata?.customizations && (
          <div className="mt-1">
            {Object.entries(item.metadata.customizations as Record<string, string>).map(([key, value]) => (
              <Text
                key={key}
                className="txt-small text-ui-fg-muted"
              >
                {customizationLabel(
                  key,
                  item.metadata?.customization_labels as Record<string, string>
                )}
                : {value}
              </Text>
            ))}
          </div>
        )}
      </Table.Cell>

      {type === "full" && (
        <Table.Cell role="cell" className="max-small:col-span-3">
          <div className="flex flex-wrap gap-2 items-center w-28 max-small:w-full">
            <DeleteButton id={item.id} data-testid="product-delete-button" />
            <span className="txt-small text-ui-fg-muted small:hidden">Cantitate</span>
            <CartItemSelect
              aria-label="Cantitate"
              value={item.quantity}
              onChange={(value) => changeQuantity(parseInt(value.target.value))}
              className="w-14 h-10 p-4"
              data-testid="product-select-button"
            >
              {/* TODO: Update this with the v2 way of managing inventory */}
              {Array.from(
                {
                  length: Math.min(maxQuantity, 10),
                },
                (_, i) => (
                  <option value={i + 1} key={i}>
                    {i + 1}
                  </option>
                )
              )}

              <option value={1} key={1}>
                1
              </option>
            </CartItemSelect>
            {updating && <Spinner />}
          </div>
          <ErrorMessage error={error} data-testid="product-error-message" />
        </Table.Cell>
      )}

      {type === "full" && (
        <Table.Cell role="cell" className="max-small:col-span-2">
          <span className="txt-small text-ui-fg-muted small:hidden">Preț unitar</span>
          <LineItemUnitPrice
            item={item}
            style="tight"
            currencyCode={currencyCode}
          />
        </Table.Cell>
      )}

      <Table.Cell role="cell" className={clx("pr-4", {
        "max-small:col-span-3": type === "preview",
      })}>
        {type === "full" && <span className="block text-right txt-small text-ui-fg-muted small:hidden">Total</span>}
        <span
          className={clx("", {
            "flex flex-col items-end h-full justify-center max-small:flex-row max-small:flex-wrap max-small:justify-between max-small:gap-2": type === "preview",
          })}
        >
          {type === "preview" && (
            <span className="flex gap-x-1 max-small:flex-wrap">
              <Text className="text-ui-fg-muted">{item.quantity}x </Text>
              <LineItemUnitPrice
                item={item}
                style="tight"
                currencyCode={currencyCode}
              />
            </span>
          )}
          <LineItemPrice
            item={item}
            style="tight"
            currencyCode={currencyCode}
          />
        </span>
      </Table.Cell>
    </Table.Row>
  )
}

export default Item
