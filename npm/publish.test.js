// Copyright © 2026 Ory Corp
// SPDX-License-Identifier: Apache-2.0

"use strict"

const { test } = require("node:test")
const assert = require("node:assert/strict")
const { spawnSync } = require("node:child_process")
const fs = require("node:fs")
const os = require("node:os")
const path = require("node:path")

const version = "1.2.3"
const platformPackages = [
  "@ory/cli-darwin-arm64",
  "@ory/cli-darwin-x64",
  "@ory/cli-linux-arm64",
  "@ory/cli-linux-x64",
  "@ory/cli-win32-arm64",
  "@ory/cli-win32-x64",
]

// The npm stand-in appends every call to $FAKE_NPM_LOG and answers
// `npm view <name>@<version>` from the registry in $FAKE_NPM_REGISTRY, the way
// npm 11 does with --json: a listed version prints it, a package mapped to
// "error" fails with a non-404 error, and anything else is an E404.
const fakeNpm = `#!/usr/bin/env node
"use strict"
const fs = require("node:fs")
const args = process.argv.slice(2)
fs.appendFileSync(
  process.env.FAKE_NPM_LOG,
  JSON.stringify({ args, cwd: process.cwd() }) + "\\n",
)
if (args[0] === "view") {
  const at = args[1].lastIndexOf("@")
  const name = args[1].slice(0, at)
  const requested = args[1].slice(at + 1)
  const state = JSON.parse(
    fs.readFileSync(process.env.FAKE_NPM_REGISTRY, "utf8"),
  )[name]
  if (state === "error") {
    console.log(JSON.stringify({ error: { code: "ETIMEDOUT" } }))
    process.exitCode = 1
  } else if (Array.isArray(state) && state.includes(requested)) {
    console.log(JSON.stringify(requested))
  } else {
    console.log(JSON.stringify({ error: { code: "E404" } }))
    process.exitCode = 1
  }
}
`

// Lays out the repository files publish.js reads next to a copy of it, so the
// script runs unchanged against a stand-in npm instead of the registry.
function stage(t, registry) {
  const root = fs.realpathSync(
    fs.mkdtempSync(path.join(os.tmpdir(), "ory-cli-publish-")),
  )
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))

  fs.mkdirSync(path.join(root, "npm"))
  fs.copyFileSync(
    path.join(__dirname, "publish.js"),
    path.join(root, "npm", "publish.js"),
  )
  for (const file of ["package.json", "LICENSE"]) {
    fs.copyFileSync(path.join(__dirname, "..", file), path.join(root, file))
  }

  const fakeBin = path.join(root, "fake-bin")
  fs.mkdirSync(fakeBin)
  fs.writeFileSync(path.join(fakeBin, "npm"), fakeNpm, { mode: 0o755 })
  fs.writeFileSync(path.join(root, "registry.json"), JSON.stringify(registry))
  return root
}

function publish(root, ...args) {
  const log = path.join(root, "npm.log")
  const result = spawnSync(
    process.execPath,
    [path.join(root, "npm", "publish.js"), ...args],
    {
      encoding: "utf8",
      env: {
        ...process.env,
        PATH: path.join(root, "fake-bin") + path.delimiter + process.env.PATH,
        FAKE_NPM_LOG: log,
        FAKE_NPM_REGISTRY: path.join(root, "registry.json"),
      },
    },
  )
  const calls = fs.existsSync(log)
    ? fs
        .readFileSync(log, "utf8")
        .split("\n")
        .filter(Boolean)
        .map((line) => JSON.parse(line))
    : []
  return { ...result, calls }
}

const opts = { skip: process.platform === "win32" && "no shebang support" }

function published(names) {
  return Object.fromEntries(names.map((name) => [name, [version]]))
}

test("skips every package that is already published", opts, (t) => {
  const root = stage(t, published([...platformPackages, "@ory/cli"]))
  const packageJSON = fs.readFileSync(path.join(root, "package.json"), "utf8")

  const result = publish(root, "v" + version)

  assert.equal(result.status, 0, result.stderr)
  assert.deepEqual(
    result.calls.map((call) => call.args[0]),
    Array(platformPackages.length + 1).fill("view"),
  )
  assert.equal(
    fs.readFileSync(path.join(root, "package.json"), "utf8"),
    packageJSON,
  )
})

test("publishes @ory/cli when only it is missing", opts, (t) => {
  const root = stage(t, published(platformPackages))

  const result = publish(root, version)

  assert.equal(result.status, 0, result.stderr)
  const publishes = result.calls.filter((call) => call.args[0] === "publish")
  assert.deepEqual(publishes, [
    {
      args: ["publish", "--access", "public", "--tag", "latest"],
      cwd: root,
    },
  ])
  const rootPkg = JSON.parse(
    fs.readFileSync(path.join(root, "package.json"), "utf8"),
  )
  assert.equal(rootPkg.version, version)
  assert.deepEqual(
    rootPkg.optionalDependencies,
    Object.fromEntries(platformPackages.map((name) => [name, version])),
  )
})

test("stops when the registry lookup fails", opts, (t) => {
  const root = stage(t, { "@ory/cli-darwin-arm64": "error" })

  const result = publish(root, version)

  assert.notEqual(result.status, 0)
  assert.match(
    result.stderr,
    /unable to look up @ory\/cli-darwin-arm64@1\.2\.3 on the npm registry/,
  )
  assert.deepEqual(
    result.calls.filter((call) => call.args[0] !== "view"),
    [],
  )
})
