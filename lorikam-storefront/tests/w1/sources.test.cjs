"use strict"

const assert = require("node:assert/strict")
const fs = require("node:fs")
const os = require("node:os")
const path = require("node:path")
const test = require("node:test")
const { verifySources } = require("./sources.cjs")

test("checks application tree and cleanliness separately from instrument files", () => {
  const toolsRoot = fs.mkdtempSync(path.join(os.tmpdir(), "w1-source-probe-"))
  const root = path.join(toolsRoot, "application-storefront")
  const appHead = "a".repeat(40)
  const appTree = "b".repeat(40)
  const toolsSha = "c".repeat(40)
  const toolsTree = "d".repeat(40)
  const blob = "e".repeat(40)
  const files = [
    "lorikam-storefront/tests/w1/performance.cjs",
    "lorikam-storefront/tests/w1/runtime.cjs",
    "scripts/website-w1/measure-browser.cjs",
  ]
  let status = ""
  let listed = files
  let actualBlob = blob
  const runGit = (cwd, command, ...args) => {
    if (cwd === root) {
      if (command === "rev-parse") return args[0] === "HEAD" ? appHead : appTree
      if (command === "status") return status
    } else {
      assert.equal(cwd, toolsRoot)
      if (command === "rev-parse") {
        assert.deepEqual(args, ["--verify", toolsSha + "^{tree}"])
        return toolsTree
      }
      if (command === "ls-tree") return files.map(file => "100644 blob " + blob + "\t" + file + "\0").join("")
      if (command === "ls-files") return listed.join("\0")
      if (command === "hash-object") return actualBlob
    }
    throw new Error("Unexpected Git call: " + command)
  }
  try {
    for (const file of files) {
      const target = path.join(toolsRoot, file)
      fs.mkdirSync(path.dirname(target), { recursive: true })
      fs.writeFileSync(target, "")
    }
    const options = { root, appTree, toolsRoot, toolsSha }
    assert.deepEqual(verifySources(options, runGit), { appHead, appHeadTree: appTree, appTree, toolsHead: toolsSha, toolsTree })
    assert.throws(() => verifySources({ ...options, appTree: "0".repeat(40) }, runGit), /HEAD tree/)
    status = " M src/app/page.tsx"
    assert.throws(() => verifySources(options, runGit), /clean checkout/)
    status = "?? src/app/untracked.js"
    assert.throws(() => verifySources(options, runGit), /clean checkout/)
    status = ""
    listed = [...files, "lorikam-storefront/tests/w1/untracked.cjs"]
    assert.throws(() => verifySources(options, runGit), /paths differ/)
    listed = files
    actualBlob = "f".repeat(40)
    assert.throws(() => verifySources(options, runGit), /content differs/)
  } finally {
    fs.rmSync(toolsRoot, { recursive: true, force: true })
  }
})
