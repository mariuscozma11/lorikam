"use strict"

const http = require("node:http")
const { EventEmitter, once } = require("node:events")
const { isDeepStrictEqual } = require("node:util")
const { deflateSync } = require("node:zlib")

const marker = "W1 QA Tricou 85"
const catalogSize = 100
const teamCount = 10
const routes = {
  home: "/ro", product: "/ro/products/w1-tricou-85", cart: "/ro/cart",
  checkout: "/ro/checkout?step=review", details: "/ro/account/orders/details/order_w1",
  invoice: "/api/lrk-orders/order_w1/invoice", guest: "/ro/order-progress",
}
const imageWidth = 640
const imageHeight = 800
const crcTable = Array.from({ length: 256 }, (_, value) => {
  for (let bit = 0; bit < 8; bit++) value = (value >>> 1) ^ (value & 1 ? 0xedb88320 : 0)
  return value
})
function pngChunk(type, bytes) {
  const data = Buffer.concat([Buffer.from(type), bytes])
  let crc = 0xffffffff
  for (const byte of data) crc = (crc >>> 8) ^ crcTable[(crc ^ byte) & 255]
  const chunk = Buffer.alloc(data.length + 8)
  chunk.writeUInt32BE(bytes.length)
  data.copy(chunk, 4)
  chunk.writeUInt32BE((crc ^ 0xffffffff) >>> 0, chunk.length - 4)
  return chunk
}
function fixtureImage(seed) {
  const header = Buffer.alloc(13)
  header.writeUInt32BE(imageWidth)
  header.writeUInt32BE(imageHeight, 4)
  header[8] = 8
  header[9] = 2
  const stride = 1 + imageWidth * 3
  const pixels = Buffer.alloc(stride * imageHeight)
  for (let y = 0; y < imageHeight; y++) {
    for (let x = 0; x < imageWidth; x++) {
      const offset = y * stride + 1 + x * 3
      pixels[offset] = (81 * seed + Math.floor(x / 8) + y) & 255
      pixels[offset + 1] = (61 * seed + Math.floor(y / 5)) & 255
      pixels[offset + 2] = (31 * seed + Math.floor(x / 3)) & 255
    }
  }
  return Buffer.concat([Buffer.from("89504e470d0a1a0a", "hex"), pngChunk("IHDR", header),
    pngChunk("IDAT", deflateSync(pixels)), pngChunk("IEND", Buffer.alloc(0))])
}
const images = Array.from({ length: teamCount }, (_, index) => fixtureImage(index))
const pdfObjects = [
  "<< /Type /Catalog /Pages 2 0 R >>", "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
  "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] /Contents 4 0 R >>",
  "<< /Length 0 >>\nstream\n\nendstream",
]
function syntheticPdf() {
  let contents = "%PDF-1.4\n"
  const offsets = pdfObjects.map((entry, index) => {
    const offset = contents.length
    contents += `${index + 1} 0 obj\n${entry}\nendobj\n`
    return offset
  })
  return Buffer.from(contents + "xref\n0 5\n0000000000 65535 f \n" +
    offsets.map(offset => String(offset).padStart(10, "0") + " 00000 n \n").join("") +
    `trailer\n<< /Size 5 /Root 1 0 R >>\nstartxref\n${contents.length}\n%%EOF\n`)
}
const pdf = syntheticPdf()
const region = { id: "reg_w1", name: "România", currency_code: "ron", countries: [{ iso_2: "ro", display_name: "România" }] }
const pickup = {
  id: "so_w1", name: "Ridicare personală", amount: 0, price_type: "flat",
  type: { code: "pickup" }, service_zone: { fulfillment_set: { type: "shipping" } },
}
const address = {
  id: "addr_w1", first_name: "W1", last_name: "Sintetic", address_1: "Strada Fixture 1",
  city: "Timișoara", province: "Timiș", postal_code: "300001", country_code: "ro", phone: "+40700000000",
}
const owner = { id: "cus_w1_owner", first_name: "W1", last_name: "Owner", email: "owner@example.test", addresses: [], orders: [] }
const foreign = { ...owner, id: "cus_w1_other", email: "other@example.test" }
const stages = ["Plasată", "Validată", "În producție", "În ambalare", "Gata de ridicare", "Finalizată"]
const providerId = "pp_stripe_stripe"
const variantId = "variant_w1_m"

function fixtureProducts(origin) {
  return Array.from({ length: catalogSize }, (_, index) => {
    const image = origin + "/fixtures/product-" + (index % images.length) + ".png"
    const id = "prod_w1_" + index
    const opt = { id: "opt_w1_" + index, product_id: id, title: "Mărime" }
    const variants = ["M", "L"].map(size => {
      const option = { id: opt.id + "_" + size, option_id: opt.id, option: opt, value: size }
      const variant = {
        id: index === 0 ? "variant_w1_" + size.toLowerCase() : id + "_" + size, title: size, product_id: id,
        manage_inventory: true, allow_backorder: false, inventory_quantity: size === "M" ? 9 : 0,
        calculated_price: {
          calculated_amount: 85, original_amount: 85, currency_code: "ron",
          calculated_price: { price_list_type: null }, original_price: { price_list_type: null },
        },
        options: [option], images: [], metadata: {},
      }
      return variant
    })
    return {
      id, title: index === 0 ? marker : "W1 QA Produs " + index,
      handle: index === 0 ? "w1-tricou-85" : "w1-produs-" + index,
      description: "Produs sintetic pentru verificarea storefront", thumbnail: image,
      images: [{ id: "img_w1_" + index, url: image }],
      variants, options: [{ ...opt, values: variants.flatMap(variant => variant.options) }],
      metadata: {}, tags: [], categories: [], status: "published",
    }
  })
}

function startState(options = {}) {
  return {
    seed: { cart: "empty", user: "guest", ...options },
    carts: new Map(), orders: new Map(), addresses: new Map(), calls: [], unknown: [],
    intents: new Set(), ordersCreated: new Set(), captures: new Set(), emails: new Set(), events: new Set(),
    verify: "ok", stripe: "ok", complete: "ok", guest: "active", progress: "active", cartAdd: "ok", nextLine: 0,
    confirmationWaiters: new Set(),
  }
}

function paymentCollection(cartId) {
  return {
    id: "paycol_" + cartId, currency_code: "ron", amount: 85,
    payment_sessions: [{
      id: "payses_" + cartId, provider_id: providerId, status: "pending",
      data: { client_secret: "pi_" + cartId + "_secret_w1" },
    }],
  }
}

function lineFor(product, variant, quantity) {
  return {
    id: "item_" + variant.id, product_id: product.id, variant_id: variant.id,
    title: product.title, product_title: product.title, variant_title: variant.title,
    thumbnail: product.thumbnail, quantity, unit_price: 85, subtotal: 85 * quantity, total: 85 * quantity,
    variant: { ...variant, product }, product, detail: { quantity }, metadata: {},
  }
}

function totalCart(cart) {
  const total = cart.items.reduce((sum, item) => sum + item.unit_price * item.quantity, 0)
  return {
    ...cart, total, subtotal: total, item_total: total, item_subtotal: total,
    original_total: total, original_item_total: total, original_item_subtotal: total,
    shipping_total: 0, shipping_subtotal: 0, tax_total: total ? 14.75 : 0, discount_total: 0,
  }
}

function orderFor(cart, orderId, actor) {
  return {
    ...totalCart(cart), id: orderId, display_id: 8, customer_id: actor?.id ?? null,
    created_at: "2026-01-05T10:00:00Z", status: "pending", payment_status: "awaiting", fulfillment_status: "not_fulfilled",
    payment_collections: [], fulfillments: [],
  }
}

function makeCart(id, product, seed) {
  const cart = {
    id, region, region_id: region.id, currency_code: "ron",
    email: seed.user === "owner" ? owner.email : "guest@example.test",
    customer_id: seed.user === "owner" ? owner.id : null,
    items: seed.cart === "empty" ? [] : [lineFor(product, product.variants[0], 1)],
    shipping_methods: [], promotions: [], gift_cards: [], metadata: {},
  }
  if (seed.cart === "address") {
    cart.shipping_address = { ...address, phone: seed.phone ?? "" }
  } else if (seed.cart === "review") {
    cart.shipping_address = { ...address, phone: seed.phone ?? address.phone }
    cart.billing_address = { ...address }
    cart.shipping_methods = [{
      id: "ship_w1", name: pickup.name, shipping_option_id: pickup.id, amount: 0, total: 0,
      data: { lorikam_handoff: "pickup" },
    }]
    cart.payment_collection = paymentCollection(id)
  }
  return cart
}

function summary(state) {
  const { calls, unknown, intents, ordersCreated, captures, emails, events } = state
  return {
    calls: [...calls], unknown: [...unknown], uniqueIntents: [...intents], uniqueOrders: [...ordersCreated],
    captures: [...captures], emails: [...emails], events: [...events],
  }
}

async function startFixture() {
  const activity = new EventEmitter()
  const pending = new Set()
  let state = startState()
  let caseNumber = 0
  let products
  let origin
  let storefront
  const respond = (response, status, value) => {
    response.writeHead(status, { "Content-Type": "application/json", "Cache-Control": "no-store" })
    response.end(JSON.stringify(value))
  }
  const release = () => {
    if (state.stripe === "held") state.stripe = "ok"
    for (const resolve of state.confirmationWaiters) resolve()
    state.confirmationWaiters.clear()
  }
  const reset = options => {
    release()
    state = startState(options)
    state.cartId = "cart_w1_" + ++caseNumber
    state.newCartId = state.cartId + "_new"
    state.orderId = "order_w1_" + caseNumber + "_new"
    state.carts.set(state.cartId, makeCart(state.cartId, products[0], state.seed))
    state.orders.set("order_w1", orderFor(makeCart(state.cartId, products[0], { cart: "review", user: "owner" }), "order_w1", owner))
  }
  const server = http.createServer(async (request, response) => {
    const url = new URL(request.url, origin)
    const method = request.method
    const pathname = url.pathname
    const requestStarted = performance.now()
    const record = { method, path: pathname, status: null, ms: null }
    state.calls.push(record)
    pending.add(record)
    response.once("close", () => {
      record.status = response.headersSent ? response.statusCode : null
      record.ms = Math.round((performance.now() - requestStarted) * 100) / 100
      pending.delete(record)
      if (!pending.size) activity.emit("idle")
    })
    const actor = request.headers.authorization === "Bearer w1-owner" ? owner :
      request.headers.authorization === "Bearer w1-other" ? foreign : null
    const json = (value, status = 200) => respond(response, status, value)
    const failure = (status, message) => json({ message }, status)
    try {
      const image = /^\/fixtures\/product-([0-9])\.png$/.exec(pathname)
      if (image && method === "GET") {
        response.writeHead(200, { "Content-Type": "image/png" })
        return response.end(images[Number(image[1])])
      }
      if (pathname === "/fixtures/email" && method === "GET") {
        response.writeHead(200, { "Content-Type": "text/html; charset=utf-8" })
        return response.end(`<!doctype html><a href="${storefront}${routes.invoice}">Factura sintetică</a>`)
      }
      if (pathname === "/fixtures/confirm" && method === "POST") {
        const { secret } = await readBody(request)
        const cartId = /^pi_(cart_w1_\d+(?:_new)?)_secret_w1$/.exec(secret)?.[1]
        if (!cartId || !state.carts.has(cartId)) return failure(400, "Invalid synthetic intent")
        if (state.stripe === "decline") return json({ error: { message: "Your card has been declined." } })
        if (state.stripe === "abandon") return json({ paymentIntent: { status: "requires_payment_method" } })
        const caseState = state
        if (caseState.stripe === "held") await new Promise(resolve => { caseState.confirmationWaiters.add(resolve) })
        caseState.intents.add("pi_" + cartId)
        return json({ paymentIntent: { id: "pi_" + cartId, status: "requires_capture" } })
      }
      if (pathname === "/auth/customer/emailpass" && method === "POST") {
        const input = await readBody(request)
        if (input.password !== "w1-synthetic") return failure(401, "Parolă sintetică greșită")
        if (input.email === owner.email) return json({ token: "w1-owner" })
        if (input.email === foreign.email) return json({ token: "w1-other" })
        return failure(401, "Cont sintetic necunoscut")
      }
      if (pathname === "/store/customers/me/addresses") {
        if (!actor) return failure(401, "Not authenticated")
        const addresses = state.addresses.get(actor.id) ?? []
        if (method === "GET") return json({ addresses, count: addresses.length })
        if (method === "POST") {
          const input = await readBody(request)
          addresses.push({ ...input, id: "addr_w1_saved_" + (addresses.length + 1) })
          state.addresses.set(actor.id, addresses)
          return json({ customer: { ...actor, addresses } })
        }
      }
      if (method === "GET") {
        const emptyLists = {
          "/store/product-categories": { product_categories: [] }, "/store/collections": { collections: [] },
          "/store/colors": { colors: [] }, "/store/locales": { locales: [] },
          "/store/teams/products": { products: [], count: 0 }, "/store/site-settings": { settings: {} },
          "/store/customer-discount": { discount: null },
        }
        if (Object.hasOwn(emptyLists, pathname)) return json({ count: 0, ...emptyLists[pathname] })
        if (pathname.startsWith("/store/content-pages/")) return failure(404, "Optional content")
        if (pathname === "/store/regions") return json({ regions: [region], count: 1 })
        if (pathname === "/store/regions/" + region.id) return json({ region })
        if (pathname === "/store/products") {
          const handle = url.searchParams.get("handle") ?? url.searchParams.get("handle[0]")
          const matching = handle ? products.filter(product => product.handle === handle) : products
          const offset = Number(url.searchParams.get("offset") ?? 0)
          const limit = Number(url.searchParams.get("limit") ?? catalogSize)
          return json({ products: matching.slice(offset, offset + limit), count: matching.length, offset, limit })
        }
        if (pathname === "/store/teams") {
          return json({ teams: Array.from({ length: teamCount }, (_, index) => ({
            id: "team_w1_" + index, name: "Echipă QA " + index, handle: "w1-team-" + index, is_active: true,
          })) })
        }
        if (pathname === "/store/customers/me") return actor ? json({ customer: actor }) : failure(401, "Not authenticated")
        if (pathname === "/store/shipping-options") return json({ shipping_options: [pickup] })
        if (pathname === "/store/payment-providers") return json({ payment_providers: [{ id: providerId, is_enabled: true }] })
        if (pathname === "/store/orders") {
          if (!actor) return failure(401, "Not authenticated")
          return json({ orders: [...state.orders.values()].filter(order =>
            order.customer_id === actor.id && (!url.searchParams.has("id") || url.searchParams.get("id") === order.id)) })
        }
        const orderPath = /^\/store\/(lrk-orders|orders)\/(order_w1(?:_\d+_new)?)(\/invoice)?$/.exec(pathname)
        if (orderPath) {
          const [, group, id, invoice] = orderPath
          const order = state.orders.get(id)
          if (group === "orders") return order ? json({ order }) : failure(404, "Order not found")
          if (!actor) return failure(401, "Not authenticated")
          if (!order || order.customer_id !== actor.id) return failure(404, "Order not found")
          if (invoice) {
            response.writeHead(200, { "Content-Type": "application/pdf", "Cache-Control": "private, no-store" })
            return response.end(pdf)
          }
          if (state.progress === "offline") return failure(503, "LRK unavailable")
          return json({ progress: makeProgress(state.progress), invoice: { series: "W1QA", number: 8 } })
        }
      }
      if (pathname === "/store/lrk-orders/guest-progress" && method === "POST") {
        const { token } = await readBody(request)
        if (state.progress === "offline") return failure(503, "LRK unavailable")
        return token === "w1-guest-progress" && state.guest === "active"
          ? json({ progress: makeProgress(state.progress) })
          : failure(404, "Unknown or revoked guest link")
      }
      if (pathname === "/store/carts" && method === "POST") {
        const cart = makeCart(state.newCartId, products[0], { cart: "empty", user: actor === owner ? "owner" : "guest" })
        state.carts.set(cart.id, cart)
        return json({ cart: totalCart(cart) })
      }
      const verify = /^\/store\/lrk-checkout\/carts\/(cart_w1_\d+(?:_new)?)\/verify$/.exec(pathname)
      if (verify && method === "POST") {
        if (state.verify === "disconnect") return response.destroy()
        if (state.verify === "stock") return failure(400, "Stock changed")
        if (state.verify === "offline") return failure(503, "LRK unavailable")
        const cart = state.carts.get(verify[1])
        if (!cart?.shipping_address?.phone) return failure(400, "Missing phone")
        return json({ ok: true })
      }
      const payment = /^\/store\/payment-collections(?:\/(paycol_cart_w1_\d+(?:_new)?)\/payment-sessions)?$/.exec(pathname)
      if (payment && method === "POST") {
        const input = await readBody(request)
        const cart = state.carts.get(payment[1]?.replace("paycol_", "") ?? input.cart_id)
        if (!cart) return failure(404, "Cart not found")
        cart.payment_collection = paymentCollection(cart.id)
        if (!payment[1]) cart.payment_collection.payment_sessions = []
        return json({ payment_collection: cart.payment_collection })
      }
      const cartPath = /^\/store\/carts\/(cart_w1_\d+(?:_new)?)(?:\/(line-items|shipping-methods|complete|customer)(?:\/([^/]+))?)?$/.exec(pathname)
      if (cartPath) {
        const [, id, action, itemId] = cartPath
        const cart = state.carts.get(id)
        if (!cart) return failure(404, "Cart not found")
        if (method === "GET" && !action) return json({ cart: totalCart(cart) })
        if (method === "POST") {
          const input = await readBody(request)
          if (!action) Object.assign(cart, input)
          else if (action === "line-items") {
            if (!itemId && state.cartAdd === "rejected") return failure(400, "Fixture refused the add")
            const metadata = input.metadata ?? {}
            const item = itemId
              ? cart.items.find(row => row.id === itemId)
              : cart.items.find(row => row.variant_id === input.variant_id && isDeepStrictEqual(row.metadata, metadata))
            const variant = products[0].variants.find(row => row.id === input.variant_id)
            if (item) {
              const quantity = itemId ? input.quantity : item.quantity + (input.quantity ?? 1)
              const line = lineFor(products[0], item.variant, quantity)
              cart.items = cart.items.map(row => row === item ? { ...line, id: item.id, metadata: item.metadata } : row)
            } else if (variant?.inventory_quantity) {
              const line = lineFor(products[0], variant, input.quantity ?? 1)
              cart.items.push({ ...line, id: line.id + "_" + ++state.nextLine, metadata })
            } else return failure(400, "Stock changed")
          } else if (action === "shipping-methods") {
            if (input.option_id !== pickup.id) return failure(400, "Shipping option not found")
            cart.shipping_methods = makeCart(id, products[0], { cart: "review" }).shipping_methods
          } else if (action === "customer") {
            if (!actor) return failure(401, "Not authenticated")
            cart.customer_id = actor.id
          } else if (action === "complete") {
            if (!state.intents.has("pi_" + id)) return failure(400, "No authorization")
            const orderId = state.orderId
            if (!state.ordersCreated.has(orderId)) {
              state.ordersCreated.add(orderId)
              state.orders.set(orderId, orderFor(cart, orderId, actor))
            }
            if (state.complete === "lost") {
              state.complete = "ok"
              return response.destroy()
            }
            return json({ type: "order", order: state.orders.get(orderId) })
          }
          return json({ cart: totalCart(cart) })
        }
        if (method === "DELETE" && action === "line-items") {
          cart.items = cart.items.filter(item => item.id !== itemId)
          return json({ parent: totalCart(cart) })
        }
      }
      state.unknown.push({ method, path: pathname })
      return failure(501, "Unmapped W1 fixture route")
    } catch (error) {
      state.unknown.push({ method, path: pathname, error: error.name })
      if (!response.headersSent) return failure(500, "W1 fixture error")
      response.destroy()
    }
  })
  server.listen(0, "127.0.0.1")
  await once(server, "listening")
  origin = "http://127.0.0.1:" + server.address().port
  products = fixtureProducts(origin)
  reset({ cart: "review", user: "owner" })
  async function settled({ timeoutMs = 15000 } = {}) {
    const deadline = AbortSignal.timeout(timeoutMs)
    while (pending.size) {
      try {
        await once(activity, "idle", { signal: deadline })
      } catch (error) {
        if (!deadline.aborted) throw error
        throw new Error("W1 fixture did not settle: " + [...pending].map(record => record.method + " " + record.path).join(", "))
      }
    }
  }
  return {
    origin, reset, settled, inspect: () => summary(state),
    ids: () => ({ cart: state.cartId, newCart: state.newCartId, order: state.orderId }),
    lines: id => state.carts.get(id)?.items.map(item => ({ variantId: item.variant_id, quantity: item.quantity })),
    setStorefront: value => { storefront = value },
    set: options => Object.assign(state, options),
    release,
    stop: () => new Promise(resolve => {
      release()
      server.close(resolve)
      server.closeAllConnections()
    }),
  }
}

function makeProgress(disposition) {
  return {
    status: disposition === "cancelled" ? "Anulată" : "Validată", handoffMethod: "pickup",
    dueDate: "2026-01-08", stages: stages.map((label, index) => ({
      label, state: index === 0 ? "completed" : index === 1 ? "current" : "pending",
    })),
  }
}

async function readBody(request) {
  const chunks = []
  for await (const chunk of request) chunks.push(chunk)
  return chunks.length ? JSON.parse(Buffer.concat(chunks).toString()) : {}
}

module.exports = { marker, routes, catalogSize, teamCount, pdf, images, imageWidth, imageHeight, owner, foreign, address, variantId, startFixture }
