"use strict"

const assert = require("node:assert/strict")
const { execFileSync } = require("node:child_process")
const fs = require("node:fs")
const path = require("node:path")

const sha = /^[a-f0-9]{40}$/
const toolPaths = ["lorikam-storefront/tests/w1", "scripts/website-w1"]
const git = (cwd, ...args) => execFileSync("git", args, { cwd, encoding: "utf8", windowsHide: true })
const records = output => output.split("\0").filter(Boolean)

function verifySources({ root, appTree, toolsSha, toolsRoot = path.resolve(__dirname, "../../..") }, runGit = git) {
  assert.match(appTree ?? "", sha, "Set W1_APP_TREE to the expected full application tree")
  assert.match(toolsSha ?? "", sha, "Set W1_TOOLS_HEAD to the expected full tools commit or tree")

  const appHead = runGit(root, "rev-parse", "HEAD").trim()
  const appHeadTree = runGit(root, "rev-parse", "HEAD^{tree}").trim()
  assert.equal(appHeadTree, appTree, "Application HEAD tree does not match the requested benchmark")
  assert.equal(runGit(root, "status", "--porcelain=v1", "--untracked-files=all").trim(), "",
    "Use a clean checkout for the application build")

  // The runner may be pinned separately while building an older application.
  // Compare the files it actually imports with the independently supplied tree.
  const toolsTree = runGit(toolsRoot, "rev-parse", "--verify", toolsSha + "^{tree}").trim()
  const expected = new Map(records(runGit(toolsRoot, "ls-tree", "-r", "-z", toolsTree, "--", ...toolPaths)).map(entry => {
    const match = /^(100644|100755) blob ([a-f0-9]{40})\t([^\0]+)$/.exec(entry)
    assert.ok(match, "Unexpected entry in the instruments tree")
    return [match[3], match[2]]
  }))
  for (const required of [
    "lorikam-storefront/tests/w1/runtime.cjs", "lorikam-storefront/tests/w1/performance.cjs",
    "scripts/website-w1/measure-browser.cjs",
  ]) assert.ok(expected.has(required), "Missing instrument in supplied tree: " + required)
  const files = records(runGit(toolsRoot, "ls-files", "-z", "--cached", "--others", "--exclude-standard", "--", ...toolPaths))
  assert.deepEqual([...new Set(files)].sort(), [...expected.keys()].sort(), "Instrument paths differ from the supplied tree")
  for (const [file, blob] of expected) {
    assert.ok(fs.lstatSync(path.join(toolsRoot, file)).isFile(), "Instrument is not a regular file: " + file)
    assert.equal(runGit(toolsRoot, "hash-object", "--path=" + file, "--", file).trim(), blob,
      "Instrument content differs from the supplied tree: " + file)
  }
  return { appHead, appHeadTree, appTree, toolsHead: toolsSha, toolsTree }
}

module.exports = { verifySources }
