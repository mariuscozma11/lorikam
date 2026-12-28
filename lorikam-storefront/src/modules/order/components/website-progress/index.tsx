import type { WebsiteProgress } from "@lib/data/lrk-orders"
import type { pickupLocation } from "@lib/util/checkout-handoff"
import PickupLocation from "../pickup-location"

const stageStyles = {
  current: { icon: "\u25cf", label: "\u00cen curs", color: "bg-[#fcc900] text-[#29282b]" },
  completed: { icon: "\u2713", label: "Finalizat\u0103", color: "bg-[#29282b] text-white" },
  skipped: { icon: "\u2013", label: "Etap\u0103 s\u0103rit\u0103", color: "border border-dashed border-neutral-300 text-neutral-500" },
  pending: { icon: "", label: "\u00cen a\u0219teptare", color: "border border-neutral-300 bg-white" },
}

export default function OrderProgress({ progress, location }: {
  progress: WebsiteProgress
  location: ReturnType<typeof pickupLocation>
}) {
  const pickup = progress.handoffMethod === "pickup"
  const date = progress.dueDate && /^\d{4}-\d{2}-\d{2}$/.test(progress.dueDate) ? new Date(progress.dueDate + "T00:00:00Z") : null
  const cancelled = progress.status === "Anulat\u0103"
  const handoff = pickup ? "Ridicare personal\u0103" : progress.handoffMethod === "delivery" ? "Livrare prin curier" : null
  return (
    <section aria-label="Progresul comenzii" className="my-6 rounded-xl border border-neutral-200 bg-white">
      <div className="rounded-t-xl bg-[#29282b] px-5 py-4 text-white">
        <h2 className="text-xl font-semibold">Progresul comenzii</h2>
        <p className="mt-1 text-sm">{progress.status}</p>
      </div>
      <div className="space-y-5 px-5 py-5">
        {handoff && <p className="font-medium">{handoff}</p>}
        {!cancelled && date && Number.isFinite(date.getTime()) && (
          <p>Termen estimat <time dateTime={progress.dueDate ?? undefined}>
            {new Intl.DateTimeFormat("ro-RO", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" })
              .format(date)}
          </time></p>
        )}
        {!cancelled && pickup && <PickupLocation location={location} />}
        <ol aria-label="Etapele comenzii" className="space-y-3">
          {progress.stages.map((stage, index) => {
            const style = stageStyles[stage.state] ?? stageStyles.pending
            return (
              <li key={stage.id ?? stage.key ?? index} aria-current={stage.state === "current" ? "step" : undefined}
                className="flex items-start gap-3">
                <span aria-hidden="true" className={`grid h-7 w-7 shrink-0 place-items-center rounded-full ${style.color}`}>
                  {style.icon}
                </span>
                <div className="min-w-0">
                  <p className="break-words font-medium">{stage.label}</p>
                  <p className="text-sm text-neutral-600">{style.label}</p>
                </div>
              </li>
            )
          })}
        </ol>
      </div>
    </section>
  )
}
