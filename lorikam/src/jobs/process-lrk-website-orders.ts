
import type { MedusaContainer } from "@medusajs/framework/types"
import { lrkReconciliationEnabled } from "../integrations/lrk-website/config"
import { processLrkWebsiteOrders } from "../integrations/lrk-website/worker"

export default async function processWebsiteOrders(container: MedusaContainer) {
  if (lrkReconciliationEnabled()) await processLrkWebsiteOrders(container)
}

export const config = { name: "lorikam-lrk-website-orders", schedule: "* * * * *" }
