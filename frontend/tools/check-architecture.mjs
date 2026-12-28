import fs from "node:fs";
import path from "node:path";
import postcss from "postcss";
import ts from "typescript";

const root = path.resolve(import.meta.dirname, "../src");
const failures = [];
let heads = 0;
const fail = (file, message) => failures.push(`${path.relative(root, file)}: ${message}`);
function files(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
    const file = path.join(dir, entry.name);
    return entry.isDirectory() ? files(file) : [file];
  });
}
const baseDirs = ["components/overlays/", "components/layout/", "components/common/"];
const businessDirs = ["chat", "composer", "tasks", "ideas", "terminal", "menus", "inbox", "media", "pending", "usage", "browser", "navigation"];
const isBase = rel => baseDirs.some(dir => rel.startsWith(dir));
const isBusiness = rel => rel.startsWith("screens/") || businessDirs.some(dir => rel.startsWith(`components/${dir}/`));
const importTarget = (file, spec) => {
  if (!spec.startsWith(".")) return spec;
  return path.relative(root, path.resolve(path.dirname(file), spec)).split(path.sep).join("/");
};
const forbiddenForBase = target =>
  target.startsWith("store/") || target.startsWith("transport/") || target.startsWith("screens/") ||
  businessDirs.some(dir => target.startsWith(`components/${dir}/`)) || target.startsWith("components/navigation/");
const scrollWriteAllowed = new Set(["hooks/useStickToBottom.ts", "store/routeSnapshot.ts", "components/layout/ScrollArea.tsx"]);

for (const file of files(root)) {
  const source = fs.readFileSync(file, "utf8");
  const rel = path.relative(root, file).split(path.sep).join("/");
  if (/\.(tsx?|css)$/.test(file) && !file.endsWith(".d.ts") && source.trimEnd().split(/\r?\n/).length > 300) fail(file, "exceeds 300 lines");
  if (file.endsWith(".css")) {
    try {
      const css = postcss.parse(source, { from: file });
      css.walkDecls(node => {
        if (!file.endsWith("/tokens.css") && /#[0-9a-f]{3,8}\b|\b(?:rgba?|hsla?|oklch|lab)\(/i.test(node.value)) fail(file, `${node.source.start.line}: use design tokens instead of raw colors`);
        if (node.prop === "scroll-behavior" && node.value === "smooth") fail(file, `${node.source.start.line}: automatic scrolling must be instant`);
        if (node.prop === "position" && node.value === "sticky" && !node.parent.selector?.includes("#sticky-head")) fail(file, `${node.source.start.line}: only #sticky-head can own sticky titles`);
      });
      css.walkRules(rule => {
        // Zero-placeholder scrollbars: a sizing ::-webkit-scrollbar rule reintroduces layout shift.
        if (rule.selector.includes("::-webkit-scrollbar")) {
          for (const node of rule.nodes ?? []) {
            if (node.type === "decl" && (node.prop === "width" || node.prop === "height"))
              fail(file, `${node.source.start.line}: native scrollbars must stay zero-placeholder (display: none only)`);
          }
        }
        if (!/:hover\b/.test(rule.selector)) return;
        for (let node = rule.parent; node; node = node.parent) {
          if (node.type === "atrule" && node.name === "media" && /\(\s*hover:\s*hover\s*\)/.test(node.params)) return;
        }
        fail(file, `${rule.source.start.line}: hover requires a hover-capable media query`);
      });
    } catch (error) { fail(file, error.message); }
  }
  if (!/\.tsx?$/.test(file)) continue;
  if (!scrollWriteAllowed.has(rel) && /\.scrollTop\s*(?:\+|-)?=(?!=)/.test(source)) fail(file, "scroll writes must go through useStickToBottom or store/routeSnapshot");
  if (/\.(?:innerHTML|outerHTML)\s*=|dangerouslySetInnerHTML/.test(source)) fail(file, "raw HTML writes are forbidden");
  if (/\/(?:components|screens)\//.test(file) && /\bfetch\s*\(|\bws\.send\s*\(/.test(source)) fail(file, "UI must use store/transport commands");

  const imports = [...source.matchAll(/from\s+["']([^"']+)["']/g)].map(match => match[1]);
  if (isBase(rel) && imports.some(spec => forbiddenForBase(importTarget(file, spec)))) fail(file, "base layers may not import store/transport/screens or business components");
  if (isBusiness(rel)) {
    if (/\brole\s*=\s*(?:"dialog"|'dialog'|\{\s*["']dialog["']\s*\})/.test(source)) fail(file, "business code must use overlays/ base instead of declaring role=dialog");
    if (/["'`]Escape["'`]/.test(source)) fail(file, "business code must register with overlays/backStack instead of listening for Escape");
    if (/\bhistory\s*\.\s*back\s*\(/.test(source)) fail(file, "business code must use navigate/backStack instead of history.back()");
    if (/\bpopstate\b/.test(source)) fail(file, "business code must not listen for popstate; backStack/runtime owns it");
    if (/\bcreatePortal\b/.test(source)) fail(file, "business code must use overlays/ base instead of createPortal");
    // Visible back buttons must go through overlays/BackButton so they share handleBack()
    // with the system back key; a raw arrowLeft + navigate() in one element forges a back.
    // NavigationScreens' "上级目录" is directory navigation, not a back button.
    if (rel !== "screens/NavigationScreens.tsx") {
      const ast = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true);
      const checkBack = (node) => {
        if (ts.isJsxElement(node) && node.openingElement.getText().includes("navigate(") && node.children.some(child => child.getText().includes("ui.arrowLeft"))) {
          fail(file, "visible back buttons must use overlays/BackButton instead of arrowLeft + navigate()");
        }
        ts.forEachChild(node, checkBack);
      };
      checkBack(ast);
    }
  }

  const ast = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true);
  function visit(node) {
    if (node.kind === ts.SyntaxKind.AnyKeyword) fail(file, "explicit any is forbidden");
    if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
      const attrs = node.attributes.properties;
      const id = attrs.find(attr => ts.isJsxAttribute(attr) && attr.name.getText() === "id");
      const value = id?.initializer?.getText();
      if (value === '"sticky-head"') heads++;
      if (value === '"chat-input"' && attrs.some(attr => ts.isJsxAttribute(attr) && attr.name.getText() === "placeholder")) fail(file, "chat input cannot have a placeholder");
    }
    ts.forEachChild(node, visit);
  }
  visit(ast);
}
if (heads !== 1) failures.push(`Expected one sticky-head, found ${heads}`);
if (failures.length) { console.error(failures.join("\n")); process.exitCode = 1; }
else console.log("PASS: React architecture guardrails");
