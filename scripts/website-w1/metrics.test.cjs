const test = require("node:test")
const assert = require("node:assert/strict")
const { routes, profiles, caches, distribution, summarize, summarizeBackend, check } = require("./metrics.cjs")
const { cacheProof, runMatrix } = require("./measure-browser.cjs")
const fs = require("node:fs")
const {join} = require("node:path")
const {tmpdir} = require("node:os")
test("cache evidence requires a matching downloaded script and no second transfer",()=>{
  const first = {name:"/synthetic/a.js",transferSize:500,decodedBodySize:1200}
  const hit = {...first,transferSize:0}
  assert.match(cacheProof([first],[hit])[0],/^[a-f0-9]{64}$/)
  for(const sample of [first,{...hit,name:"/synthetic/b.js"},{...hit,decodedBodySize:50}]) {
    assert.throws(()=>cacheProof([first],[sample]))
  }
  assert.throws(()=>cacheProof([hit],[hit]))
})
test("interrupted runs distinguish redacted failures from untouched cases",async t=>{
  const dir=fs.mkdtempSync(join(tmpdir(),"w1-metrics-"))
  t.after(()=>{
    for (const name of ["warmup.ndjson","samples.ndjson","not-run.json"]) {
      if(fs.existsSync(join(dir,name)))fs.unlinkSync(join(dir,name))
    }
    fs.rmdirSync(dir)
  })
  let count=0
  await assert.rejects(runMatrix(dir,{},async (_app,_route,_profile,_cache,phase)=>{
    if(++count===12) {
      phase("isolation")
      throw new Error("private-test-value")
    }
    return {}
  }))
  const raw=fs.readFileSync(join(dir,"samples.ndjson"),"utf8")
  assert(!raw.includes("private-test-value"))
  const samples=raw.trim().split("\n").map(line=>JSON.parse(line))
  assert.equal(samples.length,2)
  assert.equal(samples[0].ok,true)
  assert.equal(samples[1].ok,false)
  assert.deepEqual(samples[1].failure,{phase:"isolation",reason:"operation_failed"})
  assert.equal(JSON.parse(fs.readFileSync(join(dir,"not-run.json"),"utf8")).length,598)
  assert(!fs.existsSync(join(dir,"summary.json")))
})
function fixture() {
  const rows = []
  for (const route of routes) for (const profile of profiles) for (const cache of caches) {
    for (let run = 1; run <= 30; run++) rows.push({route,profile,cache,run,ok:true,
      ttfb:run,lcp:100+run,cls:0,jsBytes:1000,originRequests:3,teams:1,actionMs:100})
  }
  return rows
}
test("nearest ranks do not mutate samples", () => {
  const samples = [4,1,2,3]
  assert.deepEqual(distribution(samples),{n:4,min:1,median:2,p95:4,max:4,iqr:2})
  assert.equal(samples[0],4)
})
test("an extra origin request trips the approved budget", () => {
  const rows = fixture()
  assert.equal(rows.length,600)
  const initial = summarize(rows)
  const limits = Object.fromEntries(Object.keys(initial).map(k=>[k,{originRequests:3}]))
  assert.deepEqual(check(initial,limits),[])
  rows.filter(r=>r.route==="checkout" && r.cache==="cold" && r.profile==="mobile").forEach(r=>r.originRequests++)
  assert.deepEqual(check(summarize(rows),limits),[{key:"checkout/mobile/cold",name:"originRequests",observed:4,limit:3}])
})
test("missing, failed, duplicate or incomplete samples fail rather than disappearing", () => {
  const rows=fixture()
  assert.throws(()=>summarize(rows.slice(1)))
  assert.throws(()=>summarize([...rows,rows[0]]))
  for (const change of [{ok:false},{lcp:0},{cls:null},{jsBytes:-1}]) {
    assert.throws(()=>summarize([{...rows[0],...change},...rows.slice(1)]))
  }
  assert.throws(()=>check(summarize(rows),{}))
  assert.throws(()=>summarizeBackend([]))
})
