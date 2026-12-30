"use strict"

const assert = require("node:assert/strict")
const fs = require("node:fs/promises")
const os = require("node:os")
const path = require("node:path")
const { startProduction } = require("./runtime.cjs")
const { launchBrowser, openContext, viewports, matrix, fit } = require("./browser.cjs")

async function main() {
  const root = process.env.W1_APP_ROOT ?? path.join(__dirname, "../..")
  const output = process.env.W1_OUTPUT
    ? path.resolve(process.env.W1_OUTPUT)
    : await fs.mkdtemp(path.join(os.tmpdir(), "lorikam-w1-functional-"))
  let runtime, browser
  const results = []
  async function cleanup() {
    try { await browser?.close() } finally { await runtime?.stop() }
  }
  for (const [signal, code] of [["SIGINT", 130], ["SIGTERM", 143]]) {
    process.once(signal, () => { cleanup().finally(() => process.exit(code)) })
  }
  try {
    runtime = await startProduction({ root, output })
    const configurations = viewports.map(viewport => ({ engine: "chromium", viewport }))
    if (process.env.W1_EDGE === "1") configurations.push({ engine: "edge", viewport: viewports[0] })
    const manifest = { ...runtime.manifest, browser: {} }
    let current
    for (const { engine, viewport } of configurations) {
      if (engine !== current) {
        await browser?.close()
        browser = await launchBrowser(engine)
        current = engine
        manifest.browser[engine] = browser.version()
        await fs.writeFile(path.join(output, "manifest.json"), JSON.stringify(manifest, null, 2))
      }
      for (const { id, name, exercise, seed } of matrix) {
        await runtime.fixture.settled()
        runtime.fixture.reset(seed)
        const ownerCookie = seed.user === "owner" || id === "C09" && seed.user === "other"
        const session = await openContext(browser, runtime, {
          viewport, user: ownerCookie ? seed.user : "guest", cart: !!seed.cart && seed.cart !== "empty",
        })
        const label = `${engine}-${viewport.width}x${viewport.height}-${id}-${name}`
        let error = null
        try {
          await exercise({ ...session, ...runtime, seed })
          await fit(session.page)
          assert.deepEqual(session.unexpected, [], "External browser request blocked")
          assert.deepEqual(session.pageErrors, [], "Browser runtime errors")
          assert.deepEqual(runtime.fixture.inspect().unknown, [], "Unmapped fixture route")
          runtime.assertIsolated()
        } catch (failure) {
          error = failure.message
        } finally {
          await session.page.screenshot({ path: path.join(output, label + ".png"), fullPage: true }).catch(() => {})
          runtime.fixture.release()
          await session.close()
          try {
            await runtime.fixture.settled()
            runtime.assertIsolated()
          } catch (failure) {
            error = error ? error + "\n" + failure.message : failure.message
          }
          const result = {
            id, name, engine, viewport, outcome: error ? "failed" : "passed", error,
            browserErrors: session.pageErrors, externalBrowser: session.unexpected, fixture: runtime.fixture.inspect(),
          }
          results.push(result)
          await fs.writeFile(path.join(output, "results.json"), JSON.stringify(results, null, 2))
          console.log(result.outcome.toUpperCase(), label, error?.split("\n")[0] ?? "")
        }
      }
    }
    assert.equal(results.filter(result => result.outcome === "failed").length, 0, "One or more W1 browser probes failed")
  } finally {
    await cleanup()
  }
}

main().catch(error => {
  console.error(error.message)
  process.exitCode = 1
})
