// Writes src/*.ts to dist/*.js for the npm package, because Node does not run TypeScript inside node_modules.
// It removes the types the same way Node does when it runs src/.
import { copyFileSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import { join } from "node:path";

const src = join(import.meta.dirname, "src");
const dist = join(import.meta.dirname, "dist");

rmSync(dist, { recursive: true, force: true });
mkdirSync(dist);
for (const file of readdirSync(src)) {
  const code = stripTypeScriptTypes(readFileSync(join(src, file), "utf8"));
  writeFileSync(join(dist, file.replace(/\.ts$/, ".js")), code.replace(/( from "\.\/\w+)\.ts"/g, '$1.js"'));
}
// npm packs only what is inside node/.
copyFileSync(join(import.meta.dirname, "../LICENSE"), join(import.meta.dirname, "LICENSE"));
