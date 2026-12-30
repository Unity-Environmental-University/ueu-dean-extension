import { expect, it } from "vitest"
import { review } from "./standards"

const state = "src/content/state.ts"
const bridge = "src/content/bridge.ts"

it.each([
  [state, 'if ("loading" in patch) state.loading = patch.loading!'],
  [state, 'state[key] = patch[key] as any'],
  [state, 'const error = patch.error!'],
  [bridge, "export const injectBridge = () => inject()"],
  [state, 'state["loading"] = patch["loading"]'],
  [state, "state.loading = (patch.loading)"],
  [bridge, "const injectBridge = () => (inject())"],
  [state, 'state.error = patch.error'],
  [bridge, "export function injectBridge() { inject() }"],
])("rejects a regression in %s for %s", (path, source) => {
  expect(review(path, source)).toContainEqual(expect.objectContaining({ line: 1, severity: "error" }))
})

it("allows narrowing, aliases and wrappers that actually add behavior", () => {
  expect(review(state, "if (value !== undefined) target[key] = value")).toEqual([])
  expect(review(bridge, "export { inject as injectBridge }")).toEqual([])
  expect(review(bridge, "export function injectBridge() { if (ready) inject() }")).toEqual([])
})

it("ignores examples in strings and recognizes JSX", () => {
  expect(review(state, 'const example = "state.error = patch.error!"')).toEqual([])
  expect(review("src/example.tsx", "const label = <span>class Example</span>")).toEqual([])
})

it.each([
  "const value = ready ? (active ? first : second) : null",
  "const handler = () => " + "item.".repeat(20) + "name",
  "function load(x: string) {\n  work()\n  return x\n}",
  "/**\n * one\n * two\n * three\n * four\n */\nconst value = 1",
  "class Example {}",
])("leaves a review note for %s", source => {
  expect(review("src/example.ts", source)).toEqual([
    expect.objectContaining({ severity: "warning" }),
  ])
})
