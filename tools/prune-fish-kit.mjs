// Removes per-species data for fish that are not shipped in public/fish,
// so the browser parses far less JavaScript. Run: node tools/prune-fish-kit.mjs
import fs from "node:fs";
import * as acorn from "acorn";

const file = new URL("../src/vendor/fish-kit.js", import.meta.url);
const src = fs.readFileSync(file, "utf8");
const keep = new Set(
  fs.readdirSync(new URL("../public/fish/", import.meta.url))
    .filter((f) => f.endsWith(".glb"))
    .map((f) => f.replace(/\.glb$/, "")),
);
const TABLES = new Set(["FILES", "GILLS", "HEAD_FILES", "MOUTHS", "GILL_OPEN", "TAIL_TAPER"]);
const ast = acorn.parse(src, { ecmaVersion: "latest", sourceType: "module" });
const cuts = [];
const keyOf = (p) => (p.key.type === "Identifier" ? p.key.name : p.key.value);
for (const node of ast.body) {
  if (node.type !== "VariableDeclaration") continue;
  for (const d of node.declarations) {
    const name = d.id.name;
    // object tables keyed by fish id
    if (TABLES.has(name) && d.init?.type === "ObjectExpression") {
      d.init.properties.forEach((p, i, all) => {
        if (p.type !== "Property" || keep.has(String(keyOf(p)).split("@")[0])) return;
        const end = i + 1 < all.length ? all[i + 1].start : p.end;
        cuts.push([p.start, end]);
      });
    }
    // ALL_SPECIES: array of { id: ... }
    if (name === "ALL_SPECIES" && d.init?.type === "ArrayExpression") {
      d.init.elements.forEach((e, i, all) => {
        const idp = e.properties.find((p) => keyOf(p) === "id");
        if (keep.has(idp.value.value)) return;
        const end = i + 1 < all.length ? all[i + 1].start : e.end;
        cuts.push([e.start, end]);
      });
    }
  }
}
cuts.sort((a, b) => b[0] - a[0]);
let out = src;
for (const [s, e] of cuts) out = out.slice(0, s) + out.slice(e);
fs.writeFileSync(file, out);
console.log(`kept ${keep.size} fish, removed ${cuts.length} entries: ${src.length} -> ${out.length} bytes`);
