
import type { WebsiteProgress } from "@lib/data/lrk-orders"

const statusNames = { current: "În curs", completed: "Finalizată", skipped: "Omisa", pending: "În așteptare" }

export default function OrderProgress({ progress }: { progress: WebsiteProgress }) {
  return (
    <section className="space-y-3">
      <h2 className="text-xl-semi">Progresul comenzii</h2>
      {progress.dueDate && <p>Termen estimat {progress.dueDate}</p>}
      <ol className="space-y-2">
        {progress.stages.map((stage, index) => (
          <li key={stage.id ?? stage.key ?? index} aria-current={stage.state === "current" ? "step" : undefined}>
            {stage.label} · {statusNames[stage.state]}
          </li>
        ))}
      </ol>
    </section>
  )
}
