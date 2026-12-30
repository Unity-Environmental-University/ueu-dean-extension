declare const __SUPPORT_CANVAS_ID__: string
declare const __FEEDBACK_EMAIL__: string

declare const __BUILD_HASH__: string

declare module "*vite.config.ts?firefox" {
  export function browserManifest(): Record<string, unknown>
}
declare module "*vite.config.ts?chrome" {
  export function browserManifest(): Record<string, unknown>
}
