// @vitest-environment node
/**
 * Telos: assert the Firefox-transformed manifest (vite.config.ts's
 *   browserManifest()) is coherent — background.scripts instead of
 *   service_worker, browser_specific_settings present, and the same
 *   host_permissions as Chrome. This is the one truth vite.config.ts
 *   actually encodes about Firefox; nothing more is claimed.
 * Arete: a broken transform (wrong key, dropped permission, missing
 *   gecko id) fails here instead of surfacing as a silent
 *   "extension won't load in Firefox" support call.
 *
 * Scope note: this only checks the manifest shape. Full Firefox e2e
 * (loading the built extension in a real Firefox and driving it) is
 * OUT OF SCOPE — the e2e harness (e2e/) uses puppeteer, which is
 * Chrome-only. Chrome is the only browser with end-to-end coverage;
 * Firefox coverage stops at "the manifest we hand it is well-formed."
 */
import { describe, it, expect, beforeAll } from "vitest"
import manifest from "../manifest.json"

describe("Firefox manifest transform (vite.config.ts browserManifest)", () => {
  let firefoxManifest: Record<string, any>
  let chromeManifest: Record<string, any>

  beforeAll(async () => {
    const originalTarget = process.env.TARGET_BROWSER

    process.env.TARGET_BROWSER = "firefox"
    const firefoxConfig = await import(`../vite.config.ts?firefox`)
    firefoxManifest = firefoxConfig.browserManifest()

    process.env.TARGET_BROWSER = "chrome"
    const chromeConfig = await import(`../vite.config.ts?chrome`)
    chromeManifest = chromeConfig.browserManifest()

    process.env.TARGET_BROWSER = originalTarget
  })

  it("uses background.scripts, not service_worker", () => {
    expect(firefoxManifest.background.scripts).toEqual([manifest.background.service_worker])
    expect(firefoxManifest.background.service_worker).toBeUndefined()
  })

  it("keeps background.type module", () => {
    expect(firefoxManifest.background.type).toBe("module")
  })

  it("carries browser_specific_settings.gecko with an id", () => {
    expect(firefoxManifest.browser_specific_settings?.gecko?.id).toBe(manifest.browser_specific_settings.gecko.id)
  })

  it("has the same host_permissions as the Chrome manifest", () => {
    expect(firefoxManifest.host_permissions).toEqual(chromeManifest.host_permissions)
    expect(firefoxManifest.host_permissions).toEqual(manifest.host_permissions)
  })

  it("Chrome manifest has no browser_specific_settings (Chrome doesn't want gecko keys)", () => {
    expect(chromeManifest.browser_specific_settings).toBeUndefined()
  })
})
