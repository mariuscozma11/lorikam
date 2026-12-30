"use strict"

const assert = require("node:assert/strict")
const { spawn } = require("node:child_process")
const { createHash } = require("node:crypto")
const { once } = require("node:events")
const fs = require("node:fs")
const net = require("node:net")
const os = require("node:os")
const path = require("node:path")
const { setTimeout: delay } = require("node:timers/promises")
const { startFixture, images, imageWidth, imageHeight, catalogSize, teamCount, routes, marker } = require("./fixture.cjs")
const { verifySources } = require("./sources.cjs")

function hash(bytes) {
  return createHash("sha256").update(bytes).digest("hex")
}

async function unusedPort() {
  const server = net.createServer()
  server.listen(0, "127.0.0.1")
  await once(server, "listening")
  const { port } = server.address()
  await new Promise(resolve => server.close(resolve))
  return port
}

function syntheticEnv({ home, origin, backend, denied }) {
  // The process gets no inherited application variables, user home or proxies.
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) =>
    /^(path|systemroot|windir|comspec|pathext|systemdrive|number_of_processors)$/i.test(key)))
  return {
    ...env, HOME: home, USERPROFILE: home, TMPDIR: home, TEMP: home, TMP: home,
    NEXT_TELEMETRY_DISABLED: "1",
    NODE_OPTIONS: `--require="${path.join(__dirname, "loopback.cjs").split(path.sep).join("/")}"`,
    W1_DENIED_FILE: denied,
    MEDUSA_BACKEND_URL: backend,
    NEXT_PUBLIC_BASE_URL: origin,
    NEXT_PUBLIC_MEDUSA_PUBLISHABLE_KEY: "pk_w1_fixture",
    NEXT_PUBLIC_STRIPE_KEY: "pk_test_W1fixture",
    LRK_WEBSITE_CHECKOUT_ENABLED: "true",
  }
}

function startChild(command, { root, env, log }) {
  const logFd = fs.openSync(log, "w")
  try {
    return spawn(process.execPath, [path.join(root, "node_modules", "next", "dist", "bin", "next"), ...command], {
      cwd: root, env, stdio: ["ignore", logFd, logFd], windowsHide: true,
    })
  } finally {
    fs.closeSync(logFd)
  }
}

async function stopChild(child) {
  if (!child?.pid || child.exitCode !== null || child.signalCode !== null) return
  const exited = new Promise(resolve => child.once("exit", resolve))
  child.kill()
  const stopped = await Promise.race([exited.then(() => true), delay(10000, false, { ref: false })])
  if (!stopped) {
    child.kill("SIGKILL")
    await exited
  }
}

async function ready(origin, child) {
  const deadline = Date.now() + 60000
  while (Date.now() < deadline) {
    if (child.exitCode !== null || child.signalCode !== null) throw new Error("Next start exited before readiness")
    try {
      const response = await fetch(origin + "/api/health", { signal: AbortSignal.timeout(2000) })
      if (response.ok) return
    } catch {}
    await delay(150)
  }
  throw new Error("Timed out waiting for /api/health")
}

async function startProduction({ root, output }) {
  root = path.resolve(root)
  output = path.resolve(output)
  assert.equal(process.versions.node.split(".")[0], "20", "W1 uses Node 20")
  const envFiles = fs.readdirSync(root).filter(name => /^\.env(?:$|\.)/.test(name) && name !== ".env.template")
  assert.deepEqual(envFiles, [], "W1 requires a checkout without local .env files")
  const sources = verifySources({ root, appTree: process.env.W1_APP_TREE, toolsSha: process.env.W1_TOOLS_HEAD })
  fs.mkdirSync(output, { recursive: true })
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "lorikam-w1-home-"))
  const denied = path.join(output, "server-network-denied.log")
  fs.writeFileSync(denied, "")
  let fixture, build, server
  const assertIsolated = () => {
    assert.equal(fs.readFileSync(denied, "utf8"), "", "External server request blocked; see server-network-denied.log")
  }
  let stopping
  const stop = () => stopping ??= (async () => {
    try {
      try { await stopChild(server) } finally { await stopChild(build) }
    } finally {
      try { await fixture?.stop() } finally {
        try { fs.rmSync(home, { recursive: true, force: true }) } finally { assertIsolated() }
      }
    }
  })()
  try {
    fixture = await startFixture()
    const port = await unusedPort()
    const origin = "http://127.0.0.1:" + port
    fixture.setStorefront(origin)
    const env = syntheticEnv({ home, origin, backend: fixture.origin, denied })
    build = startChild(["build"], { root, env, log: path.join(output, "next-build.log") })
    const [exitCode, signal] = await once(build, "exit")
    assert.equal(exitCode, 0, "next build failed (" + signal + "); see next-build.log")
    assertIsolated()
    server = startChild(["start", "-H", "127.0.0.1", "-p", String(port)], {
      root, env, log: path.join(output, "next-start.log"),
    })
    server.on("error", error => fs.appendFileSync(path.join(output, "next-start.log"), error.message + "\n"))
    await ready(origin, server)
    const response = await fetch(origin + routes.product)
    assert.ok(response.ok && (await response.text()).includes(marker), "Synthetic product unavailable on production artifact")
    await fixture.settled()
    assertIsolated()
    const initial = fixture.inspect()
    fs.writeFileSync(path.join(output, "startup-fixture.json"), JSON.stringify(initial, null, 2))
    assert.deepEqual(initial.unknown, [], "Unmapped routes during build/startup")
    const manifest = {
      node: process.version, os: os.platform(), osRelease: os.release(), arch: os.arch(),
      cpu: os.cpus()[0]?.model, logicalCpus: os.cpus().length, memoryBytes: os.totalmem(),
      ...sources,
      yarn: require(path.join(root, "package.json")).packageManager,
      next: require(path.join(root, "node_modules", "next", "package.json")).version,
      lockSha256: hash(fs.readFileSync(path.join(root, "yarn.lock"))),
      fixtureSha256: hash(fs.readFileSync(path.join(__dirname, "fixture.cjs"))),
      images: images.map(bytes => ({ sha256: hash(bytes), width: imageWidth, height: imageHeight })),
      catalogSize, teamCount, origin, fixtureOrigin: fixture.origin, routes,
    }
    fs.writeFileSync(path.join(output, "manifest.json"), JSON.stringify(manifest, null, 2))
    return { origin, fixture, manifest, output, denied, assertIsolated, stop }
  } catch (error) {
    if (fixture) fs.writeFileSync(path.join(output, "startup-fixture.json"), JSON.stringify(fixture.inspect(), null, 2))
    await stop()
    throw error
  }
}

module.exports = { startProduction }
