
import { MedusaService, Module, model } from "@medusajs/framework/utils"

const LrkWebsiteCheckout = model.define("lrk_website_checkout", {
  id: model.id().primaryKey(),
  payment_reference: model.text().unique(),
  order_id: model.text().unique().nullable(),
  stage: model.text(),
  envelope: model.json().nullable(),
  processor: model.json().nullable(),
  guest_nonce: model.text().nullable(),
  guest_expires_at: model.dateTime().nullable(),
  attempts: model.number().default(0),
  next_attempt_at: model.dateTime(),
  lease: model.text().nullable(),
  lease_until: model.dateTime().nullable(),
  incident: model.text().nullable(),
})

class LrkWebsiteService extends MedusaService({ LrkWebsiteCheckout }) {}

export default Module("lrkWebsite", { service: LrkWebsiteService })
