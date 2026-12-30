import { readFileSync } from "node:fs"
import ts from "typescript"
import { modules, review } from "./standards"

const files = ts.sys.readDirectory(".", [".ts", ".tsx"], ["**/*.test.*", "**/*.d.ts"],
  ["src/**/*", "build/**/*", "vite*.ts"])
for (const path of Object.values(modules)) {
  if (!files.includes(path)) throw new Error("Update the standards check for the missing module " + path)
}

let errors = 0
let warnings = 0
for (const path of files) {
  const source = readFileSync(path, "utf8")
  for (const { severity, line, message } of review(path, source)) {
    if (severity === "error") errors++
    else warnings++
    if (process.env.GITHUB_ACTIONS) {
      const name = encodeURIComponent(path).replaceAll("%2F", "/")
      console.log(`::${severity} file=${name},line=${line}::${message}`)
    } else {
      console.log(`${path}:${line} ${severity} ${message}`)
    }
  }
}
console.log(`Reviewed ${files.length} files. ${errors} errors, ${warnings} review notes.`)
if (errors) process.exitCode = 1
