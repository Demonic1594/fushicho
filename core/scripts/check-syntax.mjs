// Checks that built code only uses syntax Hermes runs: it must parse as
// ECMAScript 2016 (so no async/await, object spread, ?. or ??), and it must
// not contain classes or `with` (older Hermes rejects both). Patterns may use
// ES2018's lookbehind and named groups, which Hermes has long run
// (doc/RegExp.md in its repository).
import * as acorn from "acorn";

const PATTERNS = 9; // ES2018, as acorn counts
class HermesParser extends acorn.Parser {
  readRegexp() {
    const syntax = this.options.ecmaVersion;
    this.options.ecmaVersion = PATTERNS;
    try {
      return super.readRegexp();
    } finally {
      this.options.ecmaVersion = syntax;
    }
  }
}

export function checkHermesSyntax(code) {
  let ast;
  try {
    ast = HermesParser.parse(code, { ecmaVersion: 2016, sourceType: "script", locations: true });
  } catch (e) {
    return ["does not parse as ES2016: " + e.message];
  }
  const problems = [];
  const banned = {
    ClassDeclaration: "class declaration",
    ClassExpression: "class expression",
    WithStatement: "with statement",
  };
  (function walk(node) {
    if (!node || typeof node.type !== "string") return;
    if (banned[node.type]) problems.push(banned[node.type] + " at line " + node.loc.start.line);
    for (const key of Object.keys(node)) {
      if (key === "loc") continue;
      const v = node[key];
      if (Array.isArray(v)) v.forEach(walk);
      else if (v && typeof v.type === "string") walk(v);
    }
  })(ast);
  return problems;
}
