// Run only with the isolated W1 production fixture. A development server is not comparable.
const fs = require("node:fs")
const { join } = require("node:path")
const { cpus, totalmem, platform, release } = require("node:os")
const { performance } = require("node:perf_hooks")
const { createHash } = require("node:crypto")
const assert = require("node:assert/strict")
const { routes, profiles, caches, summarize } = require("./metrics.cjs")

function installObservers() {
  const m = { lcp:0, cls:0 }
  window.__w1Metrics = m
  let first = -Infinity, last = -Infinity, sum = 0
  new PerformanceObserver(list => {
    for (const item of list.getEntries()) m.lcp = item.startTime
  }).observe({type:"largest-contentful-paint", buffered:true})
  new PerformanceObserver(list => {
    for (const item of list.getEntries()) {
      if (item.hadRecentInput) continue
      if (item.startTime - last >= 1000 || item.startTime - first >= 5000) {
        first = item.startTime
        sum = 0
      }
      sum += item.value
      m.cls = Math.max(m.cls,sum)
      last = item.startTime
    }
  }).observe({type:"layout-shift", buffered:true})
}

function cacheProof(first, second) {
  const downloaded = new Map(first.filter(r=>r.transferSize>0 && r.decodedBodySize>0)
    .map(r=>[r.name,r.decodedBodySize]))
  const reused = new Set(second.filter(r=>r.transferSize===0 && r.decodedBodySize>0 &&
    downloaded.get(r.name)===r.decodedBodySize).map(r=>r.name))
  assert(reused.size>0, "Warm visit did not reuse a previously downloaded script")
  return [...reused].sort().map(name=>createHash("sha256").update(name).digest("hex"))
}

function staticScripts() {
  return performance.getEntriesByType("resource").filter(e=>{
    const url = new URL(e.name)
    return url.origin===location.origin && url.pathname.startsWith("/_next/static/") &&
      url.pathname.endsWith(".js")
  }).map(({name,transferSize,decodedBodySize})=>({name,transferSize,decodedBodySize}))
}

async function observe(app, route, profile, cache, phase) {
  phase("context")
  const fixture = await app.newCase(route,profile)
  const { page, url } = fixture
  try {
    const target = new URL(url)
    assert(["localhost","127.0.0.1","[::1]"].includes(target.hostname) && target.protocol === "http:")
    const mobile = profile === "mobile"
    await page.setViewportSize(mobile ? {width:390,height:844} : {width:1280,height:800})
    const cdp = await page.context().newCDPSession(page)
    await cdp.send("Network.enable")
    await cdp.send("Network.setCacheDisabled",{cacheDisabled:false})
    if (mobile) {
      await cdp.send("Emulation.setCPUThrottlingRate",{rate:4})
      await cdp.send("Network.emulateNetworkConditions",{
        offline:false,latency:150,downloadThroughput:200000,uploadThroughput:93750,
      })
    }
    await page.addInitScript(installObservers)
    async function visit() {
      phase("navigation")
      const response = await page.goto(url,{waitUntil:"load"})
      assert.equal(response?.status(),200)
      assert.equal(new URL(page.url()).origin,target.origin)
      phase("ready")
      await fixture.ready()
      await page.evaluate(async () => {
        await document.fonts.ready
        await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve())))
      })
      await page.waitForFunction(()=>window.__w1Metrics.lcp>0,undefined,{timeout:15000})
      phase("settle")
      await fixture.settled()
      phase("isolation")
      await app.assertIsolated()
      return page.evaluate(staticScripts)
    }
    const first = cache === "warm" ? await visit() : []
    await fixture.settled()
    const before = await fixture.counts()
    const cacheStart = fixture.cache()
    const scriptsSeen = await visit()
    phase("timings")
    const result = await page.evaluate(()=>{
      const nav = performance.getEntriesByType("navigation")[0]
      const scripts = performance.getEntriesByType("resource").filter(e=>e.initiatorType==="script" || /\.js($|\?)/.test(e.name))
      return {...window.__w1Metrics,ttfb:nav.responseStart-nav.startTime,
        jsBytes:scripts.reduce((bytes,e)=>bytes+e.transferSize,0),
        cachedScripts:scripts.filter(e=>e.transferSize===0 && e.decodedBodySize>0).length,
        scripts:scripts.length}
    })
    assert(result.scripts > 0, "No JS timing evidence")
    const after = await fixture.counts()
    const cacheEnd = fixture.cache()
    result.cacheEvidence = Object.fromEntries(Object.entries(cacheEnd).map(([k,v])=>[k,v-cacheStart[k]]))
    phase("cache")
    if (cache === "warm") result.reusedScriptHashes = cacheProof(first,scriptsSeen)
    result.originRequests = after.originRequests - before.originRequests
    result.teams = after.teams - before.teams
    if (route === "product" || route === "checkout") {
      phase("action")
      const start = performance.now()
      await fixture.action()
      result.actionMs = performance.now() - start
    }
    phase("isolation")
    await app.assertIsolated()
    phase("cleanup")
    return result
  } finally { await fixture.close() }
}

function diagnostic(error) {
  if (error?.name==="TimeoutError") return "timeout"
  if (error?.code==="ERR_ASSERTION") return "assertion"
  return "operation_failed"
}

async function runMatrix(folder, app, visit = observe) {
  const rows = [], pending = []
  for (let run=0;run<=30;run++) for (const route of routes) for (const profile of profiles) for (const cache of caches) {
    if (run===0 && cache==="warm") continue
    pending.push({route,profile,cache,run})
  }
  while (pending.length) {
    const row = {...pending.shift(),ok:false}
    let phase = "start"
    try {
      Object.assign(row,await visit(app,row.route,row.profile,row.cache,key=>{phase=key}),{ok:true})
    } catch (error) {
      row.failure={phase,reason:diagnostic(error)}
      fs.writeFileSync(join(folder,"not-run.json"),JSON.stringify(pending))
      throw error
    } finally {
      fs.appendFileSync(join(folder,row.run===0?"warmup.ndjson":"samples.ndjson"), JSON.stringify(row)+"\n")
    }
    if (row.run>0) rows.push(row)
  }
  return summarize(rows)
}

async function main() {
  const [folder,sha,toolSha] = process.argv.slice(2)
  assert(folder && [sha,toolSha].every(s=>/^[a-f0-9]{40}$/.test(s)), "Pass a fresh folder and application and instrument hashes")
  fs.mkdirSync(folder,{recursive:false})
  process.env.W1_APP_TREE = sha
  process.env.W1_TOOLS_HEAD = toolSha
  const app = await require("../../lorikam-storefront/tests/w1/performance.cjs").start({output:join(folder,"runtime")})
  let summary
  try {
    await app.assertIsolated()
    assert.equal(app.manifest.appHeadTree,sha,"Benchmark requires a clean checkout of the specified application tree")
    assert.equal(app.manifest.catalogSize,100)
    assert.equal(app.manifest.teamCount,10)
    const metadata={...app.manifest,sha,toolSha,node:process.version,platform:platform(),release:release(),memory:totalmem(),
      cpu:cpus()[0]?.model,cores:cpus().length,started:new Date().toISOString()}
    fs.writeFileSync(join(folder,"run.json"), JSON.stringify(metadata,null,2))
    summary=await runMatrix(folder,app)
    await app.assertIsolated()
  } finally { await app.close() }
  fs.writeFileSync(join(folder,"summary.json"), JSON.stringify(summary,null,2))
}
module.exports={cacheProof,runMatrix}
if(require.main===module) main().catch(error=>{console.error("W1 measurement failed",diagnostic(error));process.exitCode=1})
