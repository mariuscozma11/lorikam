
export const LRK_STRIPE_PROVIDER = "pp_stripe_stripe"
export const lrkCheckoutEnabled = () => process.env.LRK_WEBSITE_CHECKOUT_ENABLED === "true"
export const lrkReconciliationEnabled = () => lrkCheckoutEnabled() || process.env.LRK_WEBSITE_RECONCILE_ENABLED === "true"
