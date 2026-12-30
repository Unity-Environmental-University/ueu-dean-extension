import { defineConfig, type InlineConfig } from "vite"
import solid from "vite-plugin-solid"
import webExtension from "vite-plugin-web-extension"
import { origin, previewManifest } from "./build/preview"
import manifest from "./manifest.json"

// The extension plugin runs Vite again for every entry. Never let those builds
// discover the default (production) config or write to its output directory.
const preview = {
  envDir: false,
  publicDir: "build/preview-assets",
  build: { outDir: "dist-local/chrome" },
  define: { __LOCAL_CANVAS_URL__: JSON.stringify(origin) },
} as const

function entry(): InlineConfig {
  return {
    ...preview,
    configFile: false,
    plugins: [
      solid(),
      {
        name: "local-popup-title",
        transformIndexHtml: html => html.replace("<title>UEU Dean Tools</title>", "<title>Dean Tools — Local Dev</title>"),
      },
    ],
  }
}

export default defineConfig({
  ...preview,
  plugins: [
    solid(),
    webExtension({
      browser: "chrome",
      manifest: () => previewManifest(manifest.version),
      htmlViteConfig: entry(),
      scriptViteConfig: entry(),
    }),
  ],
})
