"use strict"

const assert = require("node:assert/strict")
const { mkdtempSync } = require("node:fs")
const { tmpdir } = require("node:os")
const path = require("node:path")
const { startProduction } = require("./runtime.cjs")
const { routes, marker } = require("./fixture.cjs")
const { launchBrowser, openContext, visible, selectAndAdd } = require("./browser.cjs")

async function start(options = {}) {
  const runtime = await startProduction({
    root: options.root ?? process.env.W1_APP_ROOT ?? path.join(__dirname, "../.."),
    output: options.output ?? process.env.W1_OUTPUT ?? mkdtempSync(path.join(tmpdir(), "lorikam-w1-performance-")),
  })
  let browser
  try { browser = await launchBrowser() } catch (error) {
    await runtime.stop()
    throw error
  }
  let active = false
  const configs = {
    home: { route: routes.home, cart: "empty", selector: '[data-testid="nav-store-link"]' },
    product: { route: routes.product, cart: "empty", selector: '[data-testid="add-product-button"]' },
    cart: { route: routes.cart, cart: "review", selector: '[data-testid="product-row"]' },
    checkout: { route: "/ro/checkout?step=delivery", cart: "review", selector: '[data-testid="submit-delivery-option-button"]' },
    order: { route: routes.details, cart: "review", selector: '[aria-label="Progresul comenzii"]' },
  }
  async function newCase(route, profile) {
    const config = configs[route]
    assert.ok(config, "Unknown W1 performance route")
    assert.ok(profile === "mobile" || profile === "desktop", "Unknown W1 performance profile")
    assert.ok(!active, "Run W1 performance cases serially")
    active = true
    const { fixture, origin } = runtime
    const user = route === "order" ? "owner" : "guest"
    let session
    try {
      runtime.assertIsolated()
      await fixture.settled()
      fixture.reset({ cart: config.cart, user })
      session = await openContext(browser, runtime, {
        viewport: profile === "mobile" ? { width: 390, height: 844 } : { width: 1280, height: 800 },
        user, cart: config.cart !== "empty" && route !== "order", preserveHttpCache: true,
      })
    } catch (error) {
      active = false
      throw error
    }
    const { page } = session
    const url = origin + config.route
    const ready = async () => {
      await visible(page.locator(config.selector).first())
      if (route === "product") await visible(page.getByRole("heading", { name: marker }).first())
    }
    const action = route === "product" ? async () => {
      await selectAndAdd(page)
      await visible(page.getByTestId("nav-cart-link").filter({ hasText: /1/ }))
    } : route === "checkout" ? async () => {
      await page.getByTestId("submit-delivery-option-button").click()
      await page.waitForURL(/step=payment/)
      await visible(page.getByTestId("submit-payment-button"))
    } : undefined
    const counts = () => {
      const reads = fixture.inspect().calls.filter(call => call.method === "GET" && call.path.startsWith("/store/"))
      return { originRequests: reads.length, teams: reads.filter(call => call.path === "/store/teams").length }
    }
    const close = async () => {
      try {
        await fixture.settled()
        assert.deepEqual(session.unexpected, [], "External browser requests")
        assert.deepEqual(session.pageErrors, [], "Browser runtime errors")
        assert.deepEqual(fixture.inspect().unknown, [], "Unmapped fixture routes")
      } finally {
        try {
          await session.close()
          await fixture.settled()
        } finally {
          active = false
          runtime.assertIsolated()
        }
      }
    }
    const cache = () => ({ ...session.cacheEvidence })
    const settled = options => fixture.settled(options)
    return { page, url, ready, action, counts, cache, settled, close }
  }
  return {
    newCase, assertIsolated: runtime.assertIsolated,
    close: async () => { try { await browser.close() } finally { await runtime.stop() } },
    manifest: { ...runtime.manifest, browser: browser.version() },
  }
}

module.exports = { start }
