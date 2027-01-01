#!/usr/bin/env node
/**
 * Build script Zero-Dependencies para Kassim PWA.
 * Usa `module.stripTypeScriptTypes` nativo de Node.js 22+ para emitir ES Modules limpios en dist/.
 */

import { cpSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import { join, resolve } from "node:path";

const root = resolve(import.meta.dirname, "..");
const srcDir = join(root, "pwa", "src");
const publicDir = join(root, "pwa", "public");
const distDir = join(root, "dist");
const distJsDir = join(distDir, "js");

rmSync(distDir, { recursive: true, force: true });
mkdirSync(distJsDir, { recursive: true });

// 1. Copiar recursos estáticos públicos
cpSync(publicDir, distDir, { recursive: true });

// 2. Transpilar archivos TypeScript -> JavaScript estándar (ESM)
const tsFiles = readdirSync(srcDir).filter((f) => f.endsWith(".ts"));
for (const file of tsFiles) {
  const source = readFileSync(join(srcDir, file), "utf-8");
  const js = stripTypeScriptTypes(source, { mode: "transform" });
  const outName = file.replace(/\.ts$/, ".js");
  writeFileSync(join(distJsDir, outName), js, "utf-8");
}

// 3. Calcular tamaño total del bundle en dist/
function dirSize(dir) {
  let total = 0;
  for (const entry of readdirSync(dir)) {
    const p = join(dir, entry);
    const st = statSync(p);
    total += st.isDirectory() ? dirSize(p) : st.size;
  }
  return total;
}

const totalBytes = dirSize(distDir);
console.log(`Build completado en dist/ (${tsFiles.length} módulos TS compilados).`);
console.log(`Tamaño total del sitio estático: ${(totalBytes / 1024).toFixed(2)} KB`);

