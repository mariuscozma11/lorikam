import type { pickupLocation } from "@lib/util/checkout-handoff"

export default function PickupLocation({ location }: { location: ReturnType<typeof pickupLocation> }) {
  return (
    <div className="space-y-1 text-sm leading-5 text-ui-fg-subtle" data-testid="pickup-location">
      <p>{location.address}</p>
      <p>{location.hours}</p>
      <p className="flex flex-wrap gap-x-4">
        <a className="underline" href={location.waze} target="_blank" rel="noreferrer">Waze</a>
        <a className="underline" href={location.googleMaps} target="_blank" rel="noreferrer">Google Maps</a>
      </p>
    </div>
  )
}
