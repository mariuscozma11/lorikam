type PickupOption = {
  type?: { code?: string | null } | null
  service_zone?: { fulfillment_set?: { type?: string | null } | null } | null
}

export function isPickupOption(option: PickupOption) {
  const code = option.type?.code
  return code ? code === "pickup" : option.service_zone?.fulfillment_set?.type === "pickup"
}

export function pickupLocation() {
  const address = process.env.LORIKAM_PICKUP_ADDRESS?.replace(/,?\s*\bSAD\s*1\b/gi, "").trim() || "Str. George Pop de B\u0103se\u0219ti 41, Timi\u0219oara, Timi\u0219"
  const hours = process.env.LORIKAM_PICKUP_HOURS?.trim() || "Luni\u2013vineri 08:30\u201311:30"
  const query = encodeURIComponent("Lorikam, Timișoara")
  return {
    address, hours,
    waze: "https://www.waze.com/ul?q=" + query + "&navigate=yes",
    googleMaps: "https://www.google.com/maps/search/?api=1&query=" + query,
  }
}

export function isPickupMethod(method?: { name?: string; data?: Record<string, unknown> | null } | null) {
  if (!method) return false
  if (method.data?.lorikam_handoff === "pickup") return true
  if (method.data?.lorikam_handoff === "delivery") return false
  return method.name === "Ridicare personal\u0103"
}
