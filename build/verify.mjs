// Verify the files Chrome/Firefox will load, including Vite's nested entry builds.
import assert from "node:assert/strict"
import { existsSync, readFileSync, readdirSync } from "node:fs"
import { join } from "node:path"

const source = JSON.parse(readFileSync("manifest.json", "utf8"))
const localOrigin = "http://127.0.0.1:8900"
const productionHosts = ["https://*.salesforce.com/*", "https://*.force.com/*", "https://unity.instructure.com/*"]

function verify(dir, local) {
  const read = file => readFileSync(join(dir, file), "utf8")
  const m = JSON.parse(read("manifest.json"))
  assert.equal(m.version, source.version)
  assert.equal(m.name, local ? "Dean Tools — Local Dev" : source.name)
  const matches = local ? ["http://127.0.0.1/*"] : productionHosts
  assert.deepEqual(m.host_permissions, matches)
  assert.equal(m.content_scripts.length, 1)
  assert.deepEqual(m.content_scripts[0].matches, matches)
  const worker = m.background.service_worker ?? m.background.scripts[0]
  const popup = read(m.action.default_popup)
  const script = popup.match(/<script[^>]+src="\/?([^"]+)"/)?.[1]
  assert.ok(script, "Missing popup bundle")
  for (const file of [worker, ...m.content_scripts[0].js, script]) {
    assert.ok(read(file).includes(local ? localOrigin : "unity.instructure.com"), "Wrong Canvas host in " + file)
  }
  for (const file of readdirSync(dir, { recursive: true }).filter(name => name.endsWith(".js"))) {
    assert.doesNotMatch(read(file), local ? /instructure\.com|salesforce\.com|\.force\.com/ : /127\.0\.0\.1|LOCAL DEV/, file)
  }
  if (local) {
    assert.deepEqual(m.permissions, ["cookies"])
    for (const field of ["key", "commands", "web_accessible_resources", "optional_host_permissions"]) {
      assert.ok(!(field in m), "Unexpected preview manifest field " + field)
    }
    assert.deepEqual(m.content_scripts[0].include_globs, [localOrigin + "/courses/*"])
    assert.equal(m.content_security_policy.extension_pages,
      "script-src 'self'; object-src 'none'; connect-src " + localOrigin)
    assert.ok(m.action.default_title.includes("Local Dev"))
    assert.match(read(script), /LOCAL DEV/)
    assert.deepEqual(m.action.default_icon, m.icons)
    for (const size of [16, 32, 48, 128]) {
      const png = readFileSync(join(dir, m.icons[size]))
      assert.equal(png.subarray(0, 8).toString("hex"), "89504e470d0a1a0a")
      assert.equal(png.readUInt32BE(16), size)
      assert.equal(png.readUInt32BE(20), size)
    }
  } else {
    assert.deepEqual(m.action, source.action)
    assert.deepEqual(m.permissions, source.permissions)
    assert.ok(!existsSync(join(dir, "src/preview")))
    assert.ok(!existsSync(join(dir, "icons/lab-128.png")))
    assert.ok(existsSync(join(dir, "src/page/page-bridge.js")))
  }
  console.log("Verified", dir, m.name, m.version)
}

switch (process.argv[2]) {
  case "local": verify("dist-local/chrome", true); break
  case "production":
    verify("dist/chrome", false)
    verify("dist/firefox", false)
    break
  default: throw new Error("Expected local or production")
}
