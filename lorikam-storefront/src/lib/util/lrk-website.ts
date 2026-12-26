
import "server-only"

export const websiteOrderAccess = () =>
  process.env.LRK_WEBSITE_CHECKOUT_ENABLED === "true" || process.env.LRK_WEBSITE_RECONCILE_ENABLED === "true"
