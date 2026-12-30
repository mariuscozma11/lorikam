import type { HttpTypes } from "@medusajs/types"
import type { WebsiteProgress } from "@lib/data/lrk-orders"
import { pickupLocation, isPickupMethod } from "@lib/util/checkout-handoff"
import customizationLabel from "@lib/util/customization-label"
import LocalizedClientLink from "@modules/common/components/localized-client-link"
import Thumbnail from "@modules/products/components/thumbnail"
import { PAYMENT_STATUS, FULFILLMENT_STATUS, PICKUP_STATUS } from "../components/order-details"
import Icon from "./order-icon"
import s from "./order-details.module.css"

type Props = {
  order: HttpTypes.StoreOrder
  progress?: WebsiteProgress | null
  invoice?: { series: string; number: number } | null
}

function formatDate(value: string | Date | null | undefined, weekday = false) {
  if (!value) return null
  const date = new Date(value)
  if (!Number.isFinite(date.getTime())) return null
  const formatted = new Intl.DateTimeFormat("ro-RO", {
    timeZone: weekday ? "UTC" : "Europe/Bucharest",
    day: "numeric", month: "long", year: "numeric",
    ...(weekday ? { weekday: "long" } : {}),
  }).format(date)
  return formatted[0].toUpperCase() + formatted.slice(1)
}

const names: Record<string, string> = {
  "Plasată": "Plasare", "Validată": "Validare", "În producție": "Producție",
  "În ambalare": "Ambalare", "Finalizată": "Finalizare",
}
const messages: Record<string, string> = {
  "Plasată": "Verificăm detaliile. Îți comunicăm termenul estimat prin email la validare.",
  "Validată": "Urmează producția. Te anunțăm prin email când începem lucrul la comandă.",
  "În producție": "Lucrăm la comanda ta. Te anunțăm când trece în etapa următoare.",
  "În ambalare": "Pregătim pachetul. Vei primi un email când este gata.",
  "Gata de ridicare": "Poți veni la sediu în timpul programului. Ai nevoie de numărul comenzii.",
  "Gata de livrare": "Comanda este pregătită pentru predarea către curier.",
  "Finalizată": "Îți mulțumim pentru comandă!",
  "Anulată": "Comanda a fost anulată. Dacă ai întrebări, ne poți scrie pe WhatsApp.",
}
const states = { completed: "Încheiată", current: "În curs", pending: "În așteptare", skipped: "Etapă sărită" }

function Progress({ order, progress, pickup }: Pick<Props, "order" | "progress"> & { pickup: boolean }) {
  const cancelled = order.status === "canceled" || progress?.status === "Anulată"
  const status = cancelled ? "Anulată" : progress?.status ||
    (pickup ? PICKUP_STATUS : FULFILLMENT_STATUS)[order.fulfillment_status] || "Comandă primită"
  const stages = cancelled ? [] : progress?.stages ?? []
  const current = stages.findIndex(stage => stage.state === "current")
  const active = current >= 0 ? current : stages.findIndex(stage => stage.label === status)
  const date = !cancelled && status !== "Finalizată" && formatDate(progress?.dueDate, true)
  const note = cancelled || progress ? messages[status] : "Progresul detaliat nu este disponibil momentan."
  return <section className={s.card} aria-label="Progresul comenzii">
    <div className={s.hero}>
      <div className={s.label}>Progresul comenzii</div>
      <h2>{status}</h2>
      {date && <div className={s.row}><Icon name="calendar" />
        <div><small>{pickup ? "Ridicare estimată" : "Livrare estimată"}</small>
          <time dateTime={progress?.dueDate ?? undefined}>{date}</time></div>
      </div>}
      {!!stages.length && <>
        <div className={s.rail} aria-hidden="true">
          {stages.map((stage, i) => <span key={i} data-state={stage.state}>
            <i>{stage.state === "completed" && <Icon name="tick" />}</i>
          </span>)}
        </div>
        <details className={s.timeline}>
          <summary>
            <span>{active >= 0 ? `Etapa ${active + 1}/${stages.length}: ${names[status] ?? status}` : "Istoric comandă"}</span>
            <b><span className={s.show}>Vezi etapele</span><span className={s.hide}>Ascunde etapele</span><Icon name="down" /></b>
          </summary>
          <ol aria-label="Etapele comenzii">
            {stages.map((stage,i) => <li key={i} data-state={stage.state}
              aria-current={stage.state === "current" ? "step" : undefined}>
              {stage.label}<small>{states[stage.state]}</small>
            </li>)}
          </ol>
        </details>
      </>}
    </div>
    {note && <div className={s.note}><Icon name="bell" />{note}</div>}
  </section>
}

function Handoff({order, pickup}: {order: Props["order"]; pickup: boolean}) {
  const a = order.shipping_address
  const location = pickupLocation()
  return <section className={s.card + " " + s.pad}>
    <h2 className={s.row}><span className={s.icon}><Icon name={pickup ? "pin" : "truck"}/></span>
      {pickup ? "Ridicare personală" : order.shipping_methods?.[0]?.name || "Livrare prin curier"}</h2>
    {pickup ? <>
      <div className={s.address}>{location.address}</div>
      <p className={s.hours}><Icon name="clock" />{location.hours}</p>
      <div className={s.maps}>
        <a href={location.waze} target="_blank" rel="noreferrer"><Icon name="nav"/>Waze</a>
        <a href={location.googleMaps} target="_blank" rel="noreferrer"><Icon name="map"/>Google Maps</a>
      </div></> : <div data-testid="shipping-address-summary" className={s.address}>
      {a ? <>{a.first_name} {a.last_name}<br/>{[a.address_1,a.address_2,a.postal_code,a.city,a.province,a.country_code?.toUpperCase()].filter(Boolean).join(", ")}</> : "Adresa nu este disponibilă."}
    </div>}
  </section>
}

function Summary({order, pickup}: {order: Props["order"]; pickup: boolean}) {
  const items = order.items ?? []
  const count = items.reduce((sum,item) => sum + item.quantity,0)
  const currency = order.currency_code.toUpperCase()
  const money = (amount: number) => new Intl.NumberFormat("ro-RO", {
    style: "currency", currency,
  }).format(amount)
  const shipping = order.shipping_total ?? 0
  const productTotal = order.item_total ?? order.total - shipping
  return <section className={s.card + " " + s.pad}>
    <div className={s.split}><h2>Sumar comandă</h2><small>{count} {count === 1 ? "produs" : "produse"}</small></div>
    {items.map(item => <div className={s.item} data-testid="product-row" key={item.id}>
      <Thumbnail thumbnail={(item.variant as { images?: { url: string }[] } | null)?.images?.[0]?.url || item.thumbnail || item.variant?.product?.thumbnail} size="square" />
      <div><strong data-testid="product-name">{item.product_title || item.title}</strong>
        <small data-testid="product-variant">{(item.variant_title || item.variant?.title)?.split(" / ").join(" · ")}</small>
        {!!item.metadata?.customizations && Object.entries(item.metadata.customizations as Record<string,string>).map(([key,value]) =>
          <small key={key}>{customizationLabel(key,item.metadata?.customization_labels as Record<string,string>)}: {String(value)}</small>)}
        <small data-testid="product-quantity">{item.quantity} buc.</small></div>
      <strong>{money(item.total ?? item.unit_price * item.quantity)}</strong>
    </div>)}
    <hr/>
    <div className={s.sum}><span>Produse</span>{money(productTotal)}</div>
    {order.discount_total > 0 && <small>Reducere inclusă · {money(order.discount_total)}</small>}
    <div className={s.sum}><span>{pickup ? "Ridicare personală" : "Transport"}</span>
      {shipping === 0 ? (pickup ? "Gratuită" : "Gratuit") : money(shipping)}</div>
    {!!order.gift_card_total && <div className={s.sum}>Card cadou <span>−{money(order.gift_card_total)}</span></div>}
    <hr/>
    <div className={s.total}><span>{order.payment_status === "captured" ? "Total plătit" : "Total comandă"}</span>{money(order.total)}</div>
    <small>TVA inclus · {money(order.tax_total)}</small>
  </section>
}

export default function OrderDetailsTemplate({order,progress,invoice}: Props) {
  const pickup = progress?.handoffMethod ? progress.handoffMethod === "pickup" : isPickupMethod(order.shipping_methods?.[0])
  const paid = order.payment_status === "captured"
  const payment = PAYMENT_STATUS[order.payment_status] || "Plată în verificare"
  const phone = order.shipping_address?.phone || order.billing_address?.phone
  const whatsapp = "https://wa.me/40728029477?text=" + encodeURIComponent(`Bună ziua! Am o întrebare despre comanda #${order.display_id}.`)
  return <div className={s.page} data-testid="order-details-container">
    <LocalizedClientLink href="/account/orders" className={s.back} data-testid="back-to-overview-button">
      <Icon name="left"/>Comenzile mele
    </LocalizedClientLink>
    <div className={s.split}><h1>Comanda #{order.display_id}</h1>
      <span className={s.badge} data-paid={paid}>{paid && <Icon name="check"/>}{payment}</span></div>
    <p className={s.date}>Plasată pe {formatDate(order.created_at)}</p>
    <div className={s.grid}>
      <div className={s.stack}>
        <Progress order={order} progress={progress} pickup={pickup}/>
        {order.status !== "canceled" && progress?.status !== "Anulată" && <Handoff order={order} pickup={pickup}/>}
      </div>
      <div className={s.stack}>
        <Summary order={order} pickup={pickup}/>
        <section className={s.card + " " + s.fold}>
          <details>
            <summary><Icon name="file"/>Factură și plată<Icon name="down"/></summary>
            <div>Stare plată: {payment}<br/>
              {invoice ? <a href={`/api/lrk-orders/${encodeURIComponent(order.id)}/invoice`}>Descarcă factura {invoice.series} {invoice.number}</a>
                : "Momentan nu există o factură disponibilă pentru descărcare."}</div>
          </details>
          <details>
            <summary><Icon name="user"/>Date de contact<Icon name="down"/></summary>
            <div data-testid="shipping-contact-summary">{order.email}{phone && <><br/>{phone}</>}</div>
          </details>
        </section>
      </div>
    </div>
    <div className={s.help}><Icon name="wa"/> Ai nevoie de ajutor? <a href={whatsapp} target="_blank" rel="noreferrer">Scrie-ne pe WhatsApp</a></div>
    <div className={s.links}>
      <LocalizedClientLink href="/contact">Contact</LocalizedClientLink>
      <LocalizedClientLink href="/retururi">Retururi și schimburi</LocalizedClientLink>
      <LocalizedClientLink href="/customer-service">Întrebări frecvente</LocalizedClientLink>
    </div>
  </div>
}
