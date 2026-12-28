import type { MedusaContainer } from "@medusajs/framework/types"
import { processLrkStageEmail } from "../integrations/lrk-website/stage-worker"

export default async function processStageEmail(container: MedusaContainer) {
  if (process.env.LRK_WEBSITE_STAGE_EMAIL_ENABLED === "true") await processLrkStageEmail(container)
}

export const config = { name: "lorikam-lrk-stage-email", schedule: "* * * * *" }
