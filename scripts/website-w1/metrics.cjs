const assert = require("node:assert/strict")
const { readFileSync } = require("node:fs")

const routes = ["home", "product", "cart", "checkout", "order"]
const profiles = ["mobile", "desktop"]
const caches = ["cold", "warm"]
const fields = ["ttfb", "lcp", "cls", "jsBytes", "originRequests", "teams"]
const keyOf = row => [row.route, row.profile, row.cache].join("/")
const valid = n => Number.isFinite(n) && n >= 0

function distribution(values) {
  assert(values.length > 0 && values.every(valid), "Missing or invalid observations")
  const sorted = [...values].sort((a,b) => a-b)
  const rank = q => sorted[Math.ceil(sorted.length * q) - 1]
  return { n: sorted.length, min: rank(.001), median: rank(.5), p95: rank(.95),
    max: rank(1), iqr: rank(.75) - rank(.25) }
}

function summarize(rows, repeats = 30) {
  assert(Number.isSafeInteger(repeats) && repeats > 0)
  const groups = new Map()
  for (const route of routes) for (const profile of profiles) for (const cache of caches) {
    groups.set(keyOf({route,profile,cache}), new Map())
  }
  for (const row of rows) {
    const key = keyOf(row), group = groups.get(key)
    assert(group && row.ok === true, "Failed or unexpected observation for " + key)
    assert(Number.isInteger(row.run) && row.run >= 1 && row.run <= repeats && !group.has(row.run),
      "Duplicate or invalid run for " + key)
    assert(row.lcp > 0 && row.ttfb > 0 && row.teams <= row.originRequests, "Incomplete trace for " + key)
    group.set(row.run, row)
  }
  return Object.fromEntries([...groups].map(([key, group]) => {
    assert.equal(group.size, repeats, "Incomplete group " + key)
    const metrics = fields.slice()
    if (key.startsWith("product/") || key.startsWith("checkout/")) metrics.push("actionMs")
    return [key, Object.fromEntries(metrics.map(name =>
      [name, distribution([...group.values()].map(row => row[name]))]))]
  }))
}

// Each approved budget is an absolute upper bound, per route, profile and cache state.
function check(summary, budgets) {
  assert.deepEqual(Object.keys(budgets).sort(), Object.keys(summary).sort(), "Budget groups differ")
  const failures = []
  for (const [key, limits] of Object.entries(budgets)) {
    assert(Object.keys(limits).length > 0, "Empty budget " + key)
    for (const [name, limit] of Object.entries(limits)) {
      const observed = summary[key][name]?.p95
      assert(valid(observed) && valid(limit), "Unknown or invalid metric " + name)
      if (observed > limit) failures.push({key, name, observed, limit})
    }
  }
  return failures
}

function summarizeBackend(rows) {
  const grouped = new Map()
  for (const {scenario, operation, ms, queries, ok} of rows) {
    assert(ok === true && valid(ms) && Number.isSafeInteger(queries) && queries >= 0)
    const key = scenario + "/" + operation
    if (!grouped.has(key)) grouped.set(key, {ms: [], queries: []})
    grouped.get(key).ms.push(ms)
    grouped.get(key).queries.push(queries)
  }
  for (const scenario of ["account","guest","refusal"]) {
    for (const operation of ["verify","complete","import-send"]) {
      assert(grouped.has(scenario + "/" + operation), "Missing " + scenario + "/" + operation)
    }
  }
  assert(grouped.has("guest/refund") && grouped.has("guest/replay"))
  return Object.fromEntries([...grouped].map(([key, data]) =>
    [key, {ms: distribution(data.ms), queries: distribution(data.queries)}]))
}

module.exports = { routes, profiles, caches, fields, distribution, summarize, summarizeBackend, check }
if (require.main === module) {
  const [mode, input, budgets] = process.argv.slice(2)
  assert(["browser", "backend"].includes(mode))
  const rows = readFileSync(input,"utf8").trim().split(/\r?\n/).map(line => JSON.parse(line))
  const summary = mode === "browser" ? summarize(rows) : summarizeBackend(rows)
  const failures = budgets ? check(summary,JSON.parse(readFileSync(budgets,"utf8"))) : []
  console.log(JSON.stringify({summary, failures}, null, 2))
  if (failures.length) process.exitCode = 1
}
