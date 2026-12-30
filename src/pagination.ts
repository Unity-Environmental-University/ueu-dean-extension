/** Keep opaque Canvas bookmarks. Never send a continuation to a different endpoint. */
export function nextCanvasPath(header: string | null, origin: string, path: string) {
  const link = header?.split(/,(?=\s*<)/).find(part => /\brel="?next"?/.test(part))
  if (!link) return null
  const target = link.match(/<([^>]+)>/)?.[1]
  if (!target) throw new Error("Incomplete Canvas response")
  const next = new URL(target, origin)
  if (next.origin !== origin || next.pathname !== new URL(path, origin).pathname ||
      next.username || next.password || next.hash) throw new Error("Invalid Canvas continuation")
  return next.pathname + next.search
}
