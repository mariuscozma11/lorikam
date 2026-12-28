import {
  defineMiddlewares,
  validateAndTransformBody,
  validateAndTransformQuery,
} from "@medusajs/framework"
import { authenticate } from "@medusajs/framework/http"
import { createFindParams } from "@medusajs/medusa/api/utils/validators"
import { UpdateShippingSettingsSchema } from "./admin/shipping-settings/validators"
import {
  CreateShippingMethodSchema,
  UpdateShippingMethodSchema,
} from "./admin/shipping-methods/validators"
import {
  UpdateEmailTemplatesSchema,
  SendTestEmailSchema,
} from "./admin/email-templates/validators"
import {
  CreateCustomerDiscountSchema,
  UpdateCustomerDiscountSchema,
} from "./admin/customer-discounts/validators"
import {
  CreateColorSchema,
  UpdateColorSchema,
  LinkProductColorsSchema,
} from "./admin/colors/validators"
import { UpdateProductInventorySchema } from "./admin/products/[id]/inventory/validators"
import { teamMiddlewares } from "./admin/teams/middlewares"
import {
  CreateSizePresetSchema,
  UpdateSizePresetSchema,
} from "./admin/size-presets/validators"
import {
  CreateCroiSchema,
  UpdateCroiSchema,
} from "./admin/crois/validators"
import { BuildVariantsSchema } from "./admin/products/[id]/build-variants/validators"
import { FullCreateProductSchema } from "./admin/products/full-create/validators"
import {
  CreateContentPageSchema,
  UpdateContentPageSchema,
} from "./admin/content-pages/validators"
import { UpsertSiteSettingSchema } from "./admin/site-settings/validators"
import { ContactSchema } from "./store/contact/validators"
import { rateLimitContact } from "./store/contact/rate-limit"
import { stampInitialLrkCartLines, stampLrkCartLine, keepLrkCartLineOrigin, allowOnlyStripe, requireCartPhoneForPayment, stampHandoff } from "../integrations/lrk-website/cart-middleware"

export const GetColorsSchema = createFindParams()

export default defineMiddlewares({
  routes: [
    ...teamMiddlewares,
    {
      matcher: "/store/lrk-checkout/carts/:id/verify", method: "POST",
      middlewares: [authenticate("customer", ["session", "bearer"], { allowUnauthenticated: true })],
    },
    {
      matcher: "/store/lrk-orders/:id", method: "GET",
      middlewares: [authenticate("customer", ["session", "bearer"])],
    },
    {
      matcher: "/store/lrk-orders/:id/invoice", method: "GET",
      middlewares: [authenticate("customer", ["session", "bearer"])],
    },
    { matcher: "/store/carts", method: "POST", middlewares: [stampInitialLrkCartLines] },
    { matcher: "/store/carts/:id/line-items", method: "POST", middlewares: [stampLrkCartLine] },
    { matcher: "/store/carts/:id/line-items/:line_id", method: "POST", middlewares: [keepLrkCartLineOrigin] },
    { matcher: "/store/carts/:id/shipping-methods", method: "POST", middlewares: [stampHandoff] },
    { matcher: "/store/payment-collections/:id/payment-sessions", method: "POST", middlewares: [allowOnlyStripe, requireCartPhoneForPayment] },
    {
      matcher: "/admin/shipping-settings",
      method: "POST",
      middlewares: [validateAndTransformBody(UpdateShippingSettingsSchema)],
    },
    {
      matcher: "/admin/email-templates/send-test",
      method: "POST",
      middlewares: [validateAndTransformBody(SendTestEmailSchema)],
    },
    {
      matcher: "/admin/email-templates",
      method: "POST",
      middlewares: [validateAndTransformBody(UpdateEmailTemplatesSchema)],
    },
    {
      matcher: "/admin/shipping-methods",
      method: "POST",
      middlewares: [validateAndTransformBody(CreateShippingMethodSchema)],
    },
    {
      matcher: "/admin/shipping-methods/:id",
      method: "POST",
      middlewares: [validateAndTransformBody(UpdateShippingMethodSchema)],
    },
    {
      matcher: "/admin/customer-discounts",
      method: "POST",
      middlewares: [validateAndTransformBody(CreateCustomerDiscountSchema)],
    },
    {
      matcher: "/admin/customer-discounts/:customer_id",
      method: "PUT",
      middlewares: [validateAndTransformBody(UpdateCustomerDiscountSchema)],
    },
    {
      matcher: "/admin/colors",
      method: "GET",
      middlewares: [
        validateAndTransformQuery(GetColorsSchema, {
          defaults: ["id", "name", "hex_codes", "display_order"],
          isList: true,
        }),
      ],
    },
    {
      matcher: "/admin/colors",
      method: "POST",
      middlewares: [validateAndTransformBody(CreateColorSchema)],
    },
    {
      matcher: "/admin/colors/:id",
      method: "POST",
      middlewares: [validateAndTransformBody(UpdateColorSchema)],
    },
    {
      matcher: "/admin/products/:id/colors",
      method: "POST",
      middlewares: [validateAndTransformBody(LinkProductColorsSchema)],
    },
    {
      matcher: "/admin/products/:id/inventory",
      method: "POST",
      middlewares: [validateAndTransformBody(UpdateProductInventorySchema)],
    },
    {
      matcher: "/admin/size-presets",
      method: "POST",
      middlewares: [validateAndTransformBody(CreateSizePresetSchema)],
    },
    {
      matcher: "/admin/size-presets/:id",
      method: "POST",
      middlewares: [validateAndTransformBody(UpdateSizePresetSchema)],
    },
    {
      matcher: "/admin/crois",
      method: "POST",
      middlewares: [validateAndTransformBody(CreateCroiSchema)],
    },
    {
      matcher: "/admin/crois/:id",
      method: "POST",
      middlewares: [validateAndTransformBody(UpdateCroiSchema)],
    },
    {
      matcher: "/admin/products/:id/build-variants",
      method: "POST",
      middlewares: [validateAndTransformBody(BuildVariantsSchema)],
    },
    {
      matcher: "/admin/products/full-create",
      method: "POST",
      middlewares: [validateAndTransformBody(FullCreateProductSchema)],
    },
    {
      matcher: "/admin/content-pages",
      method: "POST",
      middlewares: [validateAndTransformBody(CreateContentPageSchema)],
    },
    {
      matcher: "/admin/content-pages/:id",
      method: "POST",
      middlewares: [validateAndTransformBody(UpdateContentPageSchema)],
    },
    {
      matcher: "/admin/site-settings",
      method: "POST",
      middlewares: [validateAndTransformBody(UpsertSiteSettingSchema)],
    },
    {
      matcher: "/store/contact",
      method: "POST",
      // Throttle first, so a flood is rejected before we spend anything on it.
      middlewares: [rateLimitContact, validateAndTransformBody(ContactSchema)],
    },
  ],
})
