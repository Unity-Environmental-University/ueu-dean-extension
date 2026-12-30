// Only vite.preview.config.ts defines this constant. Production and tests default to Unity.
declare const __LOCAL_CANVAS_URL__: string
export const LOCAL_PREVIEW = typeof __LOCAL_CANVAS_URL__ !== "undefined"

/** Canvas instance hostname — all Canvas API calls and links use this. */
export const CANVAS_HOST = "unity.instructure.com"

/** Full Canvas base URL for building links. */
export const CANVAS_URL = LOCAL_PREVIEW ? __LOCAL_CANVAS_URL__ : `https://${CANVAS_HOST}`

/** Detect Canvas 401 errors from error messages. Normalizes three prior detection variants. */
export function isCanvasAuthError(e: unknown): boolean {
  const msg = e instanceof Error ? e.message : String(e)
  return msg.includes("401")
}

/** Only these Salesforce origins may initiate a change in Unity Canvas. */
export function isGradingOrigin(origin: string) {
  return origin === "https://unityenvironmentaluniversity.lightning.force.com" ||
    origin === "https://unityenvironmentaluniversity.my.salesforce.com"
}
