import ts from "typescript"

export interface Finding {
  line: number
  severity: "warning" | "error"
  message: string
}

export const modules = {
  state: "src/content/state.ts",
  bridge: "src/content/bridge.ts",
}

const conventional = new Set(["_", "i", "j", "e", "a", "b", "r", "T"])

function unwrap(value: ts.Expression): ts.Expression {
  while (ts.isParenthesizedExpression(value)) value = value.expression
  return value
}

function field(value: ts.Expression, owner: string) {
  const access = unwrap(value)
  if (!ts.isPropertyAccessExpression(access) && !ts.isElementAccessExpression(access)) return
  const object = unwrap(access.expression)
  if (!ts.isIdentifier(object) || object.text !== owner) return
  if (ts.isPropertyAccessExpression(access)) return access.name.text
  const key = unwrap(access.argumentExpression)
  if (ts.isStringLiteralLike(key)) return key.text
}

function forwardsInjection(node: ts.Node) {
  if (!ts.isFunctionDeclaration(node) && !ts.isVariableDeclaration(node)) return false
  if (node.name?.getText() !== "injectBridge") return false
  const implementation = ts.isVariableDeclaration(node) ? node.initializer : node
  if (!implementation || !ts.isFunctionLike(implementation) || !("body" in implementation)) return false
  const body = implementation.body
  if (!body) return false
  let call: ts.Expression | undefined
  if (ts.isBlock(body)) {
    if (body.statements.length !== 1) return false
    const [only] = body.statements
    if (!ts.isExpressionStatement(only) && !ts.isReturnStatement(only)) return false
    call = only.expression
  } else {
    call = body
  }
  if (!call) return false
  const invocation = unwrap(call)
  if (!ts.isCallExpression(invocation) || invocation.arguments.length) return false
  const target = unwrap(invocation.expression)
  return ts.isIdentifier(target) && target.text === "inject"
}

function copiesPatchField(node: ts.Node) {
  if (!ts.isBinaryExpression(node) || node.operatorToken.kind !== ts.SyntaxKind.EqualsToken) return false
  const key = field(node.left, "state")
  const right = unwrap(node.right)
  const value = ts.isNonNullExpression(right) ? right.expression : right
  return key !== undefined && field(value, "patch") === key
}

export function review(path: string, source: string): Finding[] {
  const file = ts.createSourceFile(path, source, ts.ScriptTarget.Latest, true)
  const findings: Finding[] = []
  const line = (offset: number) => file.getLineAndCharacterOfPosition(offset).line + 1

  function report(offset: number, message: string, severity: Finding["severity"] = "warning") {
    findings.push({ line: line(offset), severity, message })
  }

  const checked = new Set<number>()
  function checkComments(offset: number) {
    if (checked.has(offset)) return
    checked.add(offset)
    for (const comment of ts.getLeadingCommentRanges(source, offset) ?? []) {
      if (comment.kind !== ts.SyntaxKind.MultiLineCommentTrivia) continue
      const body = source.slice(comment.pos + 2, comment.end - 2)
      const content = body.split("\n").filter(row => /[^\s*]/.test(row))
      if (content.length > 3) report(comment.pos, "Keep the reason here. Move behavior into types, guards or tests.")
    }
  }

  function visit(node: ts.Node, enclosing?: ts.SignatureDeclaration) {
    checkComments(node.pos)
    const start = node.getStart(file)
    if (path === modules.bridge && forwardsInjection(node)) {
      report(start, "Export inject as injectBridge directly when the wrapper adds no behavior.", "error")
    }
    if (path === modules.state) {
      const assertion = ts.isNonNullExpression(node) && !copiesPatchField(node.parent)
      if (assertion || node.kind === ts.SyntaxKind.AnyKeyword) {
        report(start, "Narrow case data before writing state. Avoid any and non-null assertions.", "error")
      }
      if (copiesPatchField(node)) {
        report(start, "Use the typed case field list for direct patch copies.", "error")
      }
    }

    if (ts.isClassDeclaration(node)) {
      report(start, "Consider an interface and a factory with private state in its closure.")
    }
    if (ts.isConditionalExpression(node)) {
      const nested = [node.whenTrue, node.whenFalse].some(branch => ts.isConditionalExpression(unwrap(branch)))
      if (nested) report(start, "Name the inner decision or use an early return.")
    }
    if (ts.isArrowFunction(node) && node.end - start > 100 && line(start) === line(node.end)) {
      report(start, "Give this arrow function more room or name it.")
    }
    if (enclosing && (ts.isParameter(node) || ts.isVariableDeclaration(node)) && ts.isIdentifier(node.name)) {
      const name = node.name.text
      const counter = ts.isVariableDeclarationList(node.parent) && ts.isForStatement(node.parent.parent)
      if (!counter && name.length === 1 && !conventional.has(name) &&
          line(enclosing.end) - line(enclosing.getStart(file)) >= 3) {
        report(start, "Give this one-letter name a meaning in the surrounding function.")
      }
    }
    const scope = ts.isFunctionLike(node) ? node : enclosing
    ts.forEachChild(node, child => visit(child, scope))
  }

  visit(file)
  return findings
}
