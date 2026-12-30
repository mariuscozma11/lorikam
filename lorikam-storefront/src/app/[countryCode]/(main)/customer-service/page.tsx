import type { Metadata } from "next"
import { pickupLocation } from "@lib/util/checkout-handoff"
import Breadcrumbs from "@modules/common/components/breadcrumbs"
import InteractiveLink from "@modules/common/components/interactive-link"
import PickupLocation from "@modules/order/components/pickup-location"

export const metadata: Metadata = {
  title: "Relații cu clienții",
  description: "Ajutor pentru comenzile Lorikam, ridicare, facturi, retururi și schimburi.",
}

const questions = [
  {
    title: "Cum urmăresc comanda?",
    answer: (
      <>
        <p>Deschide linkul din emailul de confirmare. Dacă ai plasat comanda din cont, o găsești și în secțiunea „Comenzi”. Alege comanda pentru a vedea etapa curentă.</p>
        <InteractiveLink href="/account/orders">Vezi comenzile</InteractiveLink>
      </>
    ),
  },
  {
    title: "Când aflu termenul de livrare sau de ridicare?",
    answer: <p>Verificăm detaliile după ce primim comanda. Îți comunicăm termenul estimat prin email când o validăm. Pentru ridicare personală, așteaptă mesajul că este gata înainte să vii la sediu.</p>,
  },
  {
    title: "De unde îmi ridic comanda?",
    answer: <PickupLocation location={pickupLocation()} />,
  },
  {
    title: "Cum pot modifica mărimea sau culoarea după ce am comandat?",
    answer: <p>Scrie-ne cât mai repede. Include numărul comenzii, produsul și modificarea dorită. Verificăm dacă mai putem face schimbarea în etapa curentă.</p>,
  },
  {
    title: "Unde găsesc factura?",
    answer: <p>Intră în contul folosit la comandă, deschide „Comenzi” și alege comanda. După emitere, poți descărca factura în format PDF din „Factură și plată”.</p>,
  },
  {
    title: "Cum solicit un retur sau un schimb?",
    answer: <InteractiveLink href="/retururi">Vezi condițiile și pașii pentru retururi și schimburi</InteractiveLink>,
  },
]

export default function CustomerServicePage() {
  return (
    <div className="content-container py-8">
      <Breadcrumbs items={[{ label: "Relații cu clienții" }]} className="mb-6" />
      <div className="max-w-3xl">
        <h1 className="text-2xl-semi mb-6">Relații cu clienții</h1>
        <h2 className="text-xl-semi mb-3">Întrebări frecvente</h2>
        <div className="divide-y border-y border-ui-border-base">
          {questions.map(({ title, answer }) => (
            <details key={title} className="group">
              <summary className="flex items-center justify-between gap-4 py-4 cursor-pointer font-medium [&::-webkit-details-marker]:hidden">
                {title}
                <span aria-hidden="true" className="text-xl group-open:rotate-45">+</span>
              </summary>
              <div className="space-y-3 pb-5 text-ui-fg-subtle leading-6">{answer}</div>
            </details>
          ))}
        </div>
        <h2 className="text-xl-semi mt-8 mb-2">Mai ai întrebări?</h2>
        <p className="text-ui-fg-subtle">Dacă ne scrii despre o comandă, include numărul ei în mesaj.</p>
        <div className="mt-4 flex flex-wrap items-center gap-5">
          <InteractiveLink href="/contact">Formular de contact</InteractiveLink>
          <a className="underline underline-offset-4" href="https://wa.me/40728029477" target="_blank" rel="noreferrer">
            Scrie-ne pe WhatsApp
          </a>
        </div>
      </div>
    </div>
  )
}
