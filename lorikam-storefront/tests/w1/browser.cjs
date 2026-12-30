"use strict"

const assert = require("node:assert/strict")
const fs = require("node:fs/promises")
const path = require("node:path")
const { routes, marker, variantId, address, pdf } = require("./fixture.cjs")

const viewports = [
  { width: 320, height: 740 }, { width: 390, height: 844 }, { width: 1280, height: 800 },
]
const stripeScript = `
window.Stripe = function () {
  let card;
  const stripe = {
    _registerWrapper() {},
    registerAppInfo() {},
    createToken() {},
    createPaymentMethod() {},
    elements() {
      return {
        update() {},
        getElement() { return card || null; },
        create() {
          const events = {};
          card = {
            on(name, callback) { events[name] = callback; },
            off(name) { delete events[name]; },
            mount(target) {
              const label = document.createElement('span');
              label.textContent = 'Card sintetic W1';
              target.append(label);
              events.ready?.();
              queueMicrotask(() => events.change?.({ complete: true, empty: false, brand: 'visa' }));
            },
            update() {},
            unmount() {},
            destroy() { card = undefined; }
          };
          return card;
        }
      };
    },
    async confirmCardPayment(secret) {
      return window.w1Confirm(secret);
    }
  };
  return stripe;
};
`

function playwright() {
  if (!process.env.W1_PLAYWRIGHT_MODULE) throw new Error("W1_PLAYWRIGHT_MODULE must point to the separately installed playwright package")
  const modulePath = path.resolve(process.env.W1_PLAYWRIGHT_MODULE)
  const version = require(path.join(modulePath, "package.json")).version
  assert.equal(version, "1.58.2", "Unexpected Playwright version")
  return require(modulePath)
}

async function launchBrowser(engine = "chromium") {
  return playwright().chromium.launch({
    channel: engine === "edge" ? "msedge" : undefined,
    args: [
      "--no-proxy-server", "--disable-background-networking", "--disable-quic",
      "--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1, EXCLUDE localhost",
    ],
  })
}

async function openContext(browser, runtime, { viewport, user = "guest", cart = false, preserveHttpCache = false } = {}) {
  const context = await browser.newContext({ viewport, locale: "ro-RO", serviceWorkers: "block", acceptDownloads: true })
  const { origin, fixture } = runtime
  const unexpected = []
  function disposition(input, method) {
    const url = new URL(input)
    if (url.protocol === "data:" || url.protocol === "blob:") return "allow"
    if (url.hostname === "js.stripe.com" && url.pathname.endsWith("/stripe.js")) {
      return "stripe"
    }
    if (url.origin === origin || url.origin === fixture.origin ||
      (url.hostname === "localhost" && url.port === new URL(fixture.origin).port)) return "allow"
    unexpected.push({ method, origin: url.origin })
    return "deny"
  }
  await context.exposeBinding("w1Confirm", async (_, secret) => {
    const response = await fetch(fixture.origin + "/fixtures/confirm", {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ secret }),
    })
    if (!response.ok) throw new Error("Synthetic Stripe endpoint returned " + response.status)
    return response.json()
  })
  const cookies = []
  if (cart) cookies.push({ name: "_medusa_cart_id", value: fixture.ids().cart })
  if (user !== "guest") cookies.push({ name: "_medusa_jwt", value: "w1-" + user })
  if (cookies.length) await context.addCookies(cookies.map(cookie => ({ ...cookie, url: origin, httpOnly: true, sameSite: "Strict" })))
  const page = await context.newPage()
  const pageErrors = []
  const cacheEvidence = { disk: 0, servedFromCache: 0, revalidated: 0 }
  page.on("pageerror", error => pageErrors.push(error.name))
  if (preserveHttpCache) {
    // Playwright routing turns off the HTTP cache. Direct CDP interception
    // leaves Network.setCacheDisabled untouched.
    const cdp = await context.newCDPSession(page)
    await cdp.send("Network.enable")
    await cdp.send("Fetch.enable", { patterns: [{ urlPattern: "*" }] })
    cdp.on("Network.requestServedFromCache", () => { cacheEvidence.servedFromCache++ })
    cdp.on("Network.responseReceived", ({ response }) => {
      if (response.fromDiskCache) cacheEvidence.disk++
    })
    cdp.on("Network.responseReceivedExtraInfo", ({ statusCode }) => {
      if (statusCode === 304) cacheEvidence.revalidated++
    })
    cdp.on("Fetch.requestPaused", async ({ requestId, request }) => {
      try {
        const action = disposition(request.url, request.method)
        if (action === "stripe") {
          await cdp.send("Fetch.fulfillRequest", {
            requestId, responseCode: 200, body: Buffer.from(stripeScript).toString("base64"),
            responseHeaders: [{ name: "Content-Type", value: "application/javascript" }],
          })
        } else if (action === "deny") {
          await cdp.send("Fetch.failRequest", { requestId, errorReason: "BlockedByClient" })
        } else await cdp.send("Fetch.continueRequest", { requestId })
      } catch {
        if (!page.isClosed()) pageErrors.push("NetworkInterceptionError")
      }
    })
  } else {
    await context.route("**/*", route => {
      const action = disposition(route.request().url(), route.request().method())
      if (action === "stripe") return route.fulfill({ contentType: "application/javascript", body: stripeScript })
      if (action === "deny") return route.abort("blockedbyclient")
      return route.continue()
    })
  }
  page.setDefaultTimeout(15000)
  return { context, page, unexpected, pageErrors, cacheEvidence, close: () => context.close() }
}

const locator = (page, id) => page.getByTestId(id)
async function visible(target) { await target.waitFor({ state: "visible" }) }
async function visibleText(target, expression) {
  await visible(target)
  await target.filter({ hasText: expression }).waitFor({ state: "visible" })
}
async function enabled(target) {
  await target.and(target.page().locator(":enabled")).waitFor({ state: "visible" })
}
async function fit(page) {
  const widths = await page.evaluate(() => {
    const root = document.documentElement
    const result = { viewport: root.clientWidth, content: root.scrollWidth }
    if (result.content <= result.viewport + 1) return result
    const details = element => {
      const { left, right } = element.getBoundingClientRect()
      return {
        tag: element.tagName, class: element.getAttribute("class"), testId: element.getAttribute("data-testid"),
        left, right, clientWidth: element.clientWidth, scrollWidth: element.scrollWidth,
        overflowX: getComputedStyle(element).overflowX,
      }
    }
    result.elements = []
    for (const element of document.querySelectorAll("*")) {
      if (element.getBoundingClientRect().right <= result.viewport + 1) continue
      const ancestors = []
      for (let parent = element.parentElement; parent; parent = parent.parentElement) ancestors.push(details(parent))
      result.elements.push({ ...details(element), ancestors })
      if (result.elements.length === 8) break
    }
    return result
  })
  assert.ok(widths.content <= widths.viewport + 1, JSON.stringify(widths))
}
async function go(page, origin, url) {
  const response = await page.goto(origin + url, { waitUntil: "domcontentloaded" })
  assert.ok(response?.ok(), url + " returned " + response?.status())
}
async function signIn(page, email) {
  const form = locator(page, "login-page")
  await visible(form)
  await form.locator('input[name="email"]').fill(email)
  await form.locator('input[name="password"]').fill("w1-synthetic")
  await form.locator('button[type="submit"]').click()
}
async function selectAndAdd(page) {
  const size = locator(page, "option-button").filter({ hasText: /^M$/ }).filter({ visible: true }).first()
  if (await size.count()) await size.click()
  const add = locator(page, "add-product-button")
  await enabled(add)
  await add.click()
}
async function checkoutSubmit(page) {
  const submit = locator(page, "submit-order-button")
  await enabled(submit)
  await submit.click()
}
async function selectPickupAndReview(page, origin) {
  await go(page, origin, "/ro/checkout?step=delivery")
  const pickup = locator(page, "delivery-option-radio").filter({ hasText: /Ridicare personală/ }).first()
  await visible(pickup)
  await pickup.click()
  const continueDelivery = locator(page, "submit-delivery-option-button")
  await enabled(continueDelivery)
  await continueDelivery.click()
  await fillCardAndReview(page)
}
async function fillCardAndReview(page) {
  await page.waitForURL(/step=payment/)
  await visible(page.getByText("Card sintetic W1"))
  await page.getByPlaceholder("Ion Popescu").fill("W1 Sintetic")
  const continuePayment = locator(page, "submit-payment-button")
  await enabled(continuePayment)
  await continuePayment.click()
  await page.waitForURL(/step=review/)
}
async function openPaymentAndReview(page, origin) {
  await go(page, origin, "/ro/checkout?step=payment")
  await fillCardAndReview(page)
}
function callCount(fixture, suffix) {
  return fixture.inspect().calls.filter(call => call.method === "POST" && call.path.endsWith(suffix)).length
}
function completedCalls(fixture, suffix) {
  return fixture.inspect().calls.filter(call => call.method === "POST" && call.path.endsWith(suffix) && call.ms !== null).length
}

function hasOneVisibleCartItem() {
  const visible = element =>
    typeof element.checkVisibility === "function"
      ? element.checkVisibility({ visibilityProperty: true, opacityProperty: true })
      : element.getClientRects().length > 0 && getComputedStyle(element).visibility === "visible"
  const links = [...document.querySelectorAll('a[data-testid="nav-cart-link"]')].filter(visible)
  if (links.length !== 1 || links[0].getAttribute("aria-label") !== "Coș (1)") return false
  const badges = [...links[0].querySelectorAll('[data-testid="cart-item-count"]')].filter(visible)
  return badges.length === 1 && badges[0].textContent.trim() === "1"
}

async function caseCart({ page, origin, fixture }) {
  await go(page, origin, routes.cart)
  await visible(locator(page, "empty-cart-message"))
  assert.equal(await locator(page, "checkout-button").count(), 0)
  assert.equal(callCount(fixture, "/fixtures/confirm"), 0)
  await fit(page)
  await go(page, origin, routes.product)
  await visibleText(page.getByRole("heading", { name: marker }).first(), /W1 QA Tricou/)
  const unavailable = locator(page, "option-button").filter({ hasText: /^L$/ }).filter({ visible: true }).first()
  await visible(unavailable)
  await unavailable.click()
  const soldOut = locator(page, "add-product-button")
  await visibleText(soldOut, /Stoc epuizat/i)
  assert.equal(await soldOut.isDisabled(), true)
  assert.equal(callCount(fixture, "/line-items"), 0)
  await selectAndAdd(page)
  await page.waitForFunction(hasOneVisibleCartItem)
  await fit(page)
  await go(page, origin, routes.cart)
  const rows = locator(page, "product-row")
  await visibleText(rows.first(), /W1 QA Tricou 85/)
  const quantity = locator(page, "product-select-button")
  assert.equal(await quantity.inputValue(), "1")
  assert.match(await rows.first().innerText(), /85[,.]00|85,?\s*RON/)
  assert.deepEqual(fixture.lines(fixture.ids().newCart), [{ variantId, quantity: 1 }])
  await page.reload({ waitUntil: "domcontentloaded" })
  await visibleText(rows.first(), /W1 QA Tricou 85/)
  assert.equal(await rows.count(), 1)
  assert.match(await locator(page, "product-variant").innerText(), /M/)
  assert.equal(await quantity.inputValue(), "1")
  await fixture.settled()
  assert.equal(callCount(fixture, "/line-items"), 1)
}

async function casePhone({ page, origin, fixture, seed }) {
  await go(page, origin, "/ro/checkout?step=address")
  for (const [field, value] of Object.entries({
    "first-name": address.first_name, "last-name": address.last_name, address: address.address_1,
    "postal-code": address.postal_code, city: address.city, province: address.province,
  })) await locator(page, `shipping-${field}-input`).fill(value)
  const country = locator(page, "shipping-country-select")
  await country.selectOption("ro")
  if (seed.user === "guest") await locator(page, "shipping-email-input").fill("guest@example.test")
  const phone = locator(page, "shipping-phone-input")
  const submit = locator(page, "submit-address-button")
  for (const value of ["", "abc"]) {
    await phone.fill(value)
    await submit.click()
    const error = locator(page, "address-error-message")
    if (!(await error.isVisible())) {
      assert.equal(await phone.evaluate(input => !input.validity.valid), true)
      assert.equal(await phone.evaluate(input => !!input.validationMessage), true)
    } else await visibleText(error, /telefon/i)
    assert.equal(callCount(fixture, "/fixtures/confirm"), 0)
    assert.equal(new URL(page.url()).searchParams.get("step"), "address")
    await fit(page)
  }
  await phone.fill("+40 700 000 000")
  await submit.click()
  await page.waitForURL(/step=delivery/)
  await visible(locator(page, "delivery-options-container").first())
}

async function caseVerify({ page, origin, fixture }) {
  await openPaymentAndReview(page, origin)
  for (const [verify, expected] of [["stock", /produsele|variantele|personalizarea/i],
    ["offline", /indisponibil/i], ["disconnect", /indisponibil/i]]) {
    fixture.set({ verify })
    const before = callCount(fixture, "/verify")
    await checkoutSubmit(page)
    await visibleText(locator(page, "stripe-payment-error-message"), expected)
    assert.ok(callCount(fixture, "/verify") > before, "Verify step did not call fixture")
    assert.equal(callCount(fixture, "/fixtures/confirm"), 0)
    await enabled(locator(page, "submit-order-button"))
    await fit(page)
  }
  fixture.set({ verify: "ok" })
  await checkoutSubmit(page)
  await completed(page, fixture)
}

async function completed(page, fixture) {
  await page.waitForURL("**/order/" + fixture.ids().order + "/confirmed")
  await visible(locator(page, "order-complete-container"))
  assert.deepEqual(fixture.inspect().uniqueOrders, [fixture.ids().order])
  assert.deepEqual(fixture.inspect().uniqueIntents, ["pi_" + fixture.ids().cart])
  assert.deepEqual(fixture.inspect().captures, [], "Frontend fixture does not capture payments")
}
async function casePickup({ page, origin, fixture, seed }) {
  await selectPickupAndReview(page, origin)
  await visibleText(page.getByText(/cardul este autorizat/i), /acceptarea comenzii/i)
  await visible(page.getByText(/Ridicare personală/i).first())
  await visible(page.getByText(/08:30/).first())
  await fit(page)
  await checkoutSubmit(page)
  await completed(page, fixture)
  await visible(page.getByText(/85[,.]00|85,?\s*RON/i).first())
  const route = seed.user === "owner"
    ? "/ro/account/orders/details/" + fixture.ids().order : routes.guest + "#w1-guest-progress"
  await go(page, origin, route)
  await visible(page.getByRole("region", { name: "Progresul comenzii" }))
}
async function caseRetry({ page, origin, fixture }) {
  await openPaymentAndReview(page, origin)
  for (const stripe of ["decline", "abandon"]) {
    fixture.set({ stripe })
    const confirmations = completedCalls(fixture, "/fixtures/confirm")
    await checkoutSubmit(page)
    await waitForFixture(() => completedCalls(fixture, "/fixtures/confirm") > confirmations)
    if (stripe === "decline") await visibleText(locator(page, "stripe-payment-error-message"), /card|refuz/i)
    else await page.waitForFunction(() => {
      const el = document.querySelector('[data-testid="submit-order-button"]')
      return el && !el.disabled && el.getAttribute("aria-busy") !== "true"
    })
    assert.deepEqual(fixture.inspect().uniqueOrders, [])
    await fit(page)
  }
  fixture.set({ stripe: "ok" })
  await checkoutSubmit(page)
  await completed(page, fixture)
}

async function caseLost({ page, origin, fixture }) {
  fixture.set({ stripe: "held", complete: "lost" })
  await openPaymentAndReview(page, origin)
  const button = locator(page, "submit-order-button")
  await enabled(button)
  const suffixes = ["/verify", "/fixtures/confirm", "/complete"]
  const before = suffixes.map(suffix => callCount(fixture, suffix))
  await button.evaluate(element => { element.click(); element.click() })
  await waitForFixture(() => callCount(fixture, "/fixtures/confirm") > before[1])
  fixture.release()
  await visible(locator(page, "stripe-payment-error-message"))
  await fixture.settled()
  const attempts = Object.fromEntries(suffixes.map((suffix, index) => [suffix, callCount(fixture, suffix) - before[index]]))
  assert.deepEqual(attempts, { "/verify": 1, "/fixtures/confirm": 1, "/complete": 1 })
  assert.deepEqual(fixture.inspect().uniqueOrders, [fixture.ids().order])
  assert.ok(!page.url().includes("/confirmed"), "Lost response showed a false confirmation")
  await page.reload({ waitUntil: "domcontentloaded" })
  await visible(locator(page, "submit-order-button"))
  assert.ok(!page.url().includes("/confirmed"), "Reload showed a false confirmation")
  assert.deepEqual(fixture.inspect().uniqueOrders, [fixture.ids().order])
  await locator(page, "edit-payment-button").click()
  await fillCardAndReview(page)
  fixture.set({ stripe: "ok" })
  await checkoutSubmit(page)
  await completed(page, fixture)
}

async function caseInvoice({ page, origin, fixture, context, seed }) {
  if (seed.user === "expired") {
    await go(page, origin, routes.home)
    await context.addCookies([{ name: "_medusa_jwt", value: "w1-expired", url: origin, httpOnly: true, sameSite: "Strict" }])
    await page.evaluate(target => location.assign(target), origin + routes.invoice)
  } else {
    await go(page, fixture.origin.replace("127.0.0.1", "localhost"), "/fixtures/email")
    await page.getByRole("link", { name: "Factura sintetică" }).click()
  }
  await page.waitForURL("**/ro/factura/order_w1")
  await fixture.settled()
  const pdfCalls = fixture.inspect().calls.filter(call => call.path.endsWith("/order_w1/invoice"))
  assert.deepEqual(pdfCalls.map(call => call.status), seed.user === "expired" ? [401] : [])
  await fit(page)
  await signIn(page, seed.user === "other" ? "other@example.test" : "owner@example.test")
  async function checkPdf(expectedStatus) {
    const result = await page.evaluate(async url => {
      const response = await fetch(url, { redirect: "manual", credentials: "same-origin" })
      return {
        status: response.status, cache: response.headers.get("cache-control"), contentType: response.headers.get("content-type"),
        size: (await response.arrayBuffer()).byteLength,
      }
    }, routes.invoice)
    assert.equal(result.status, expectedStatus)
    const directives = result.cache?.split(",").map(value => value.trim().toLowerCase()) ?? []
    assert.ok(directives.includes("private") && directives.includes("no-store") && !directives.includes("public"),
      "Invoice response must be private and no-store")
    return result
  }
  if (seed.user === "other") {
    await visible(page.getByText(/Pagină negăsită|Pagina nu a fost găsită|404/i).first())
    assert.equal((await checkPdf(404)).size, 0)
    return
  }
  await visible(page.getByRole("heading", { name: /Factura W1QA 8/ }))
  assert.equal((await checkPdf(200)).contentType, "application/pdf")
  const pending = page.waitForEvent("download")
  await page.getByRole("link", { name: /descarcă factura pdf/i }).click()
  const file = await pending
  assert.equal(file.suggestedFilename(), "factura.pdf")
  assert.deepEqual(await fs.readFile(await file.path()), pdf)
}

async function caseProgress({ page, origin, fixture, seed }) {
  if (seed.mode === "foreign") {
    const response = await page.goto(origin + routes.details)
    assert.ok(response)
    await visible(page.getByText(/Pagină negăsită|Pagina nu a fost găsită|404/i).first())
    assert.equal(await page.getByText(/W1QA|Validată/).count(), 0)
    return
  }
  if (seed.mode === "cancelled") {
    fixture.set({ progress: "cancelled" })
    await go(page, origin, routes.details)
    await visible(page.getByText(/Anulată/i).first())
    return
  }
  if (seed.mode === "offline") fixture.set({ progress: "offline" })
  await go(page, origin, routes.guest + "#w1-guest-progress")
  if (seed.mode === "offline") {
    await visible(page.getByText(/nu este disponibil|a expirat/i).first())
  } else {
    const progress = page.getByRole("region", { name: "Progresul comenzii" })
    await visibleText(progress, /Validată/i)
    assert.equal(await page.getByText(/W1QA|Factură|owner@example.test/).count(), 0)
    assert.equal(new URL(page.url()).hash, "")
    fixture.set({ guest: "revoked" })
    await go(page, origin, routes.guest + "?revoked=1#w1-guest-progress")
    await visible(page.getByText(/nu este disponibil|a expirat/i).first())
  }
}

async function waitForFixture(condition) {
  const { setTimeout: delay } = require("node:timers/promises")
  const deadline = Date.now() + 15000
  while (Date.now() < deadline) {
    if (condition()) return
    await delay(50)
  }
  throw new Error("Timed out waiting for fixture state")
}

const matrix = [
  ["C01", "product-cart", caseCart, { cart: "empty" }],
  ["C02", "guest-phone", casePhone, { cart: "address", user: "guest" }],
  ["C02", "owner-phone", casePhone, { cart: "address", user: "owner" }],
  ["C03", "verify-recovery", caseVerify, { cart: "review", user: "owner" }],
  ["C04", "guest-pickup", casePickup, { cart: "review", user: "guest" }],
  ["C04", "owner-pickup", casePickup, { cart: "review", user: "owner" }],
  ["C05", "card-retry", caseRetry, { cart: "review", user: "owner" }],
  ["C06", "double-click-lost", caseLost, { cart: "review", user: "owner" }],
  ["C07", "invoice-owner", caseInvoice, { user: "guest" }],
  ["C07", "invoice-expired", caseInvoice, { user: "expired" }],
  ["C07", "invoice-other", caseInvoice, { user: "other" }],
  ["C08", "cancelled-display", caseProgress, { user: "owner", mode: "cancelled" }],
  ["C09", "progress-foreign", caseProgress, { user: "other", mode: "foreign" }],
  ["C09", "progress-guest-revoked", caseProgress, { mode: "revoked" }],
  ["C09", "progress-lrk-offline", caseProgress, { mode: "offline" }],
].map(([id, name, exercise, seed]) => ({ id, name, exercise, seed }))

module.exports = { launchBrowser, openContext, viewports, matrix, go, visible, visibleText, fit, selectAndAdd, variantId, hasOneVisibleCartItem }
