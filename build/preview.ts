// Fixed at build time. Never derive these values from an environment file or the active tab.
export const origin = "http://127.0.0.1:8900"
const matches = ["http://127.0.0.1/*"]
const icons = Object.fromEntries([16, 32, 48, 128].map(size => [size, `icons/lab-${size}.png`]))

export function previewManifest(version: string) {
  return {
    manifest_version: 3,
    version,
    name: "Dean Tools — Local Dev",
    description: "Local Canvas only (127.0.0.1:8900). No Salesforce or production Canvas access.",
    icons,
    action: {
      default_title: "Dean Tools — Local Dev · 127.0.0.1:8900",
      default_icon: icons,
      default_popup: "src/popup/index.html",
    },
    permissions: ["cookies"],
    host_permissions: matches,
    background: { service_worker: "src/preview/background.ts", type: "module" },
    content_scripts: [{
      matches,
      include_globs: [origin + "/courses/*"],
      js: ["src/preview/content.ts"],
      run_at: "document_idle",
    }],
    content_security_policy: {
      extension_pages: `script-src 'self'; object-src 'none'; connect-src ${origin}`,
    },
  }
}
