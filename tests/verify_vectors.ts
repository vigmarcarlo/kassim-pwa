import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { deriveCredential, type DeriveInput } from "../pwa/src/crypto.ts";

interface TestVector {
  name: string;
  input: DeriveInput;
  expected: {
    node_path: string;
    dk_hex: string;
    fingerprint: string;
    password: string;
  };
}

const vectorsPath = resolve(import.meta.dirname, "..", "spec", "test_vectors.json");
const data = JSON.parse(readFileSync(vectorsPath, "utf-8")) as { vectors: TestVector[] };

let passed = 0;
for (let i = 0; i < data.vectors.length; i++) {
  const vec = data.vectors[i];
  const got = await deriveCredential(vec.input);

  const checks: Array<[string, string, string]> = [
    ["node_path", vec.expected.node_path, got.nodePath],
    ["dk_hex", vec.expected.dk_hex, got.dkHex],
    ["fingerprint", vec.expected.fingerprint, got.fingerprint],
    ["password", vec.expected.password, got.password],
  ];

  for (const [field, expected, actual] of checks) {
    if (expected !== actual) {
      console.error(
        `[FAIL] Vector #${i + 1} (${vec.name}) campo '${field}':\n  esperado: ${expected}\n  obtenido: ${actual}`
      );
      process.exit(1);
    }
  }
  passed += 1;
  console.log(`[PASS] Vector #${i + 1}: ${vec.name} (fp=${got.fingerprint})`);
}

console.log(`\nParidad 100% verificada: ${passed}/${data.vectors.length} vectores coinciden bit a bit con Python.`);
