/**
 * Permission gates — user must explicitly consent before we touch the Salesforce API.
 *
 * Telos: keep Salesforce API access opt-in and revocable, so the extension
 *   never touches student data on a page until the user has explicitly
 *   agreed — consent lives in storage, not in a session flag that
 *   resets on reload.
 * Arete: revokeAll() removes the whole permissions record rather than
 *   flipping a flag to false, so a revoked user reverts to the same
 *   un-consented default a first-time install would see.
 *
 * Stored in extension storage so it persists across sessions.
 * Can be revoked from the overlay at any time.
 */

import browser from "webextension-polyfill"

const STORAGE_KEY = "ueu_permissions"

export interface Permissions {
  /** User has consented to Salesforce API access */
  sfApi: boolean
}

const defaults: Permissions = {
  sfApi: false,
}

export async function getPermissions(): Promise<Permissions> {
  const result = await browser.storage.local.get(STORAGE_KEY)
  return { ...defaults, ...result[STORAGE_KEY] as Partial<Permissions> }
}

export async function setPermissions(perms: Partial<Permissions>): Promise<Permissions> {
  const current = await getPermissions()
  const updated = { ...current, ...perms }
  await browser.storage.local.set({ [STORAGE_KEY]: updated })
  return updated
}

export async function revokeAll(): Promise<void> {
  await browser.storage.local.remove(STORAGE_KEY)
}

const SETTINGS_KEY = "ueu_settings"

export interface Settings {
  /** Canvas user ID to receive diagnostic messages */
  supportCanvasId: string
}

export async function getSettings(): Promise<Settings> {
  const result = await browser.storage.local.get(SETTINGS_KEY)
  return { supportCanvasId: __SUPPORT_CANVAS_ID__, ...result[SETTINGS_KEY] as Partial<Settings> }
}

export async function saveSettings(settings: Partial<Settings>): Promise<Settings> {
  const current = await getSettings()
  const updated = { ...current, ...settings }
  await browser.storage.local.set({ [SETTINGS_KEY]: updated })
  return updated
}

