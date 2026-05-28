// @vitest-environment node
/**
 * Manifest path safety net.
 *
 * Telos: catch a reorg that moves a file referenced by a runtime string
 *   path — manifest.json paths, browser.runtime.getURL(...) strings.
 *   tsc cannot see these; they resolve at extension-load time, and a
 *   broken path fails silently (the bridge just never injects).
 * Arete: when this fails, the message says exactly which path is dead.
 *   No riddles — the test exists because the failure-mode it covers is
 *   silent at every other layer of the stack.
 */
import { describe, it, expect } from "vitest"
import { readFileSync, existsSync } from "node:fs"
import { resolve } from "node:path"

const REPO_ROOT = resolve(__dirname, "..")
const manifest = JSON.parse(readFileSync(resolve(REPO_ROOT, "manifest.json"), "utf8")) as {
  background?: { service_worker?: string }
  content_scripts?: Array<{ js?: string[] }>
  web_accessible_resources?: Array<{ resources?: string[] }>
}

describe("manifest.json runtime paths resolve to real files", () => {
  it("background service_worker exists", () => {
    const sw = manifest.background?.service_worker
    expect(sw).toBeTruthy()
    expect(existsSync(resolve(REPO_ROOT, sw!))).toBe(true)
  })

  it("every content_scripts js path exists", () => {
    for (const cs of manifest.content_scripts ?? []) {
      for (const js of cs.js ?? []) {
        expect(existsSync(resolve(REPO_ROOT, js)), `content_scripts js path missing: ${js}`).toBe(true)
      }
    }
  })

  it("web_accessible_resources paths exist (or have a .ts source if listed as .js)", () => {
    for (const war of manifest.web_accessible_resources ?? []) {
      for (const resource of war.resources ?? []) {
        if (resource.includes("*")) continue // skip glob entries
        const srcPath = resolve(REPO_ROOT, resource)
        if (existsSync(srcPath)) continue
        // Listed as .js but tsc compiles from .ts — accept the .ts source as valid
        const tsPath = srcPath.replace(/\.js$/, ".ts")
        expect(existsSync(tsPath), `web_accessible_resources path has no .js or .ts source: ${resource}`).toBe(true)
      }
    }
  })
})

describe("page-bridge runtime URL points to a file that will exist in the build", () => {
  it("bridge.ts injects a page-bridge.js path that has a corresponding .ts source", () => {
    // The bridge calls browser.runtime.getURL("<path-to-page-bridge.js>"). The
    // string literal must resolve to a real .ts source so the build emits a .js
    // at the expected location. This test catches a reorg that moves page-bridge.ts
    // without updating the runtime string in bridge.ts.
    const bridgeSrc = readFileSync(resolve(REPO_ROOT, "src/content/bridge.ts"), "utf8")
    const match = bridgeSrc.match(/browser\.runtime\.getURL\(\s*["']([^"']+)["']/)
    expect(match, "bridge.ts must call browser.runtime.getURL with a string literal").not.toBeNull()
    const jsPath = match![1]
    const tsPath = resolve(REPO_ROOT, jsPath.replace(/\.js$/, ".ts"))
    expect(existsSync(tsPath), `bridge.ts points at ${jsPath} but no corresponding .ts source exists`).toBe(true)
  })
})
