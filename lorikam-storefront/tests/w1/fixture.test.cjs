"use strict"

const assert = require("node:assert/strict")
const { spawnSync } = require("node:child_process")
const path = require("node:path")
const test = require("node:test")
const { startFixture, catalogSize, teamCount, pdf, variantId } = require("./fixture.cjs")
const { setTimeout: delay } = require("node:timers/promises")

test("isolated catalog, authorization and idempotent order fixture", async () => {
  const fixture = await startFixture()
  const load = (route, options) => fetch(fixture.origin + route, options)
  const post = (route, payload) => load(route, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload),
  })
  try {
    const { products, count } = await (await load("/store/products?limit=100")).json()
    assert.equal(count, catalogSize)
    assert.equal(products.length, catalogSize)
    assert.equal(products[0].variants[0].id, variantId)
    assert.equal(products[0].variants[1].inventory_quantity, 0)
    assert.equal((await (await load("/store/teams")).json()).teams.length, teamCount)
    const image = await fetch(products[0].thumbnail)
    assert.equal(image.headers.get("content-type"), "image/png")
    assert.ok((await image.arrayBuffer()).byteLength > 100)
    const invoice = "/store/lrk-orders/order_w1/invoice"
    assert.equal((await load(invoice)).status, 401)
    assert.equal((await load(invoice, { headers: { Authorization: "Bearer w1-other" } })).status, 404)
    const result = await load(invoice, { headers: { Authorization: "Bearer w1-owner" } })
    assert.deepEqual(Buffer.from(await result.arrayBuffer()), pdf)
    fixture.reset({ cart: "review", user: "guest" })
    const ids = fixture.ids()
    const complete = "/store/carts/" + ids.cart + "/complete"
    assert.equal((await post(complete, {})).status, 400)
    await post("/fixtures/confirm", { secret: "pi_" + ids.cart + "_secret_w1" })
    const both = await Promise.all([post(complete, {}), post(complete, {})])
    assert.deepEqual(both.map(response => response.status), [200, 200])
    assert.deepEqual(fixture.inspect().uniqueOrders, [ids.order])
    assert.deepEqual(fixture.inspect().uniqueIntents, ["pi_" + ids.cart])
    assert.deepEqual(fixture.inspect().captures, [])
    assert.deepEqual(fixture.inspect().unknown, [])
    assert.equal((await load("/store/unknown")).status, 501)
    assert.deepEqual(fixture.inspect().unknown, [{ method: "GET", path: "/store/unknown" }])
    fixture.reset({ cart: "empty" })
    assert.notEqual(fixture.ids().cart, ids.cart)
    assert.equal((await load("/store/carts/" + ids.cart)).status, 404)
    assert.deepEqual(fixture.inspect().uniqueOrders, [])
  } finally {
    await fixture.stop()
  }
})

test("server guard rejects a non-loopback socket before resolving it", () => {
  const result = spawnSync(process.execPath, ["--require", path.join(__dirname, "loopback.cjs"), "-e",
    'require("node:net").connect({ host: "not-connected.example.test", port: 80 })'], { encoding: "utf8" })
  assert.notEqual(result.status, 0)
  assert.match(result.stderr, /W1 denied non-loopback network connection/)
})

test("rejected cart add does not mutate and repeated deliberate actions merge quantities", async () => {
  const fixture = await startFixture()
  try {
    fixture.reset({ cart: "empty" })
    const id = fixture.ids().cart
    const post = () => fetch(fixture.origin + "/store/carts/" + id + "/line-items", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ variant_id: variantId, quantity: 1 }),
    })
    fixture.set({ cartAdd: "rejected" })
    assert.equal((await post()).status, 400)
    assert.deepEqual(fixture.lines(id), [])
    fixture.set({ cartAdd: "ok" })
    assert.equal((await post()).status, 200)
    assert.equal((await post()).status, 200)
    assert.deepEqual(fixture.lines(id), [{ variantId, quantity: 2 }])
    assert.deepEqual(fixture.inspect().calls.map(call => call.status), [400, 200, 200])
  } finally {
    await fixture.stop()
  }
})

test("fixture settles only after held requests close and reports bounded timeouts", async () => {
  const fixture = await startFixture()
  try {
    fixture.set({ stripe: "held" })
    const request = fetch(fixture.origin + "/fixtures/confirm", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ secret: "pi_" + fixture.ids().cart + "_secret_w1" }),
    })
    const deadline = AbortSignal.timeout(2000)
    while (!fixture.inspect().calls.length) await delay(10, undefined, { signal: deadline })
    await assert.rejects(() => fixture.settled({ timeoutMs: 30 }), /did not settle: POST \/fixtures\/confirm/)
    const draining = fixture.settled()
    fixture.release()
    await draining
    assert.equal((await request).status, 200)
    assert.ok(fixture.inspect().calls[0].ms >= 0)
    await fixture.settled()
  } finally {
    await fixture.stop()
  }
})
