// @vitest-environment node
/**
 * Firefox manifest transform tests.
 * Telos: Check background scripts, browser settings and host permissions.
 * Arete: Compare generated manifests without launching either browser.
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
