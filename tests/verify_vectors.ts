import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  createLocalVerifier,
  deriveCredential,
  EphemeralSession,
  verifyLocalPattern,
  type DeriveInput,
} from "../pwa/src/crypto.ts";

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

// Prueba adicional: Verificador local PBKDF2-600k + Ritmo obligatorio + Sesión efímera en RAM
const verifier = await createLocalVerifier([1, 5, 9, 6], "N");
const okExact = await verifyLocalPattern([1, 5, 9, 6], "N", verifier);
const failRhythm = await verifyLocalPattern([1, 5, 9, 6], "R", verifier);
const failPath = await verifyLocalPattern([1, 5, 9, 3], "N", verifier);

if (!okExact || failRhythm || failPath) {
  console.error("[FAIL] Verificador local falló validación de patrón+ritmo.");
  process.exit(1);
}
console.log(`[PASS] Verificador local PBKDF2-600k + Identicon (${verifier.identicon})`);

const session = new EphemeralSession();
session.open([1, 5, 9, 6], "N", verifier.identicon);
const derivedViaSession = await session.deriveForAccount({
  service: "github",
  account: "vigmar@example.com",
  version: 1,
  profile: "safe_16",
  kdf: "v1-pbkdf2-600k",
});
if (derivedViaSession.password !== data.vectors[0].expected.password) {
  console.error("[FAIL] EphemeralSession no coincide con el vector #1.");
  process.exit(1);
}
session.purge();
if (session.isActive()) {
  console.error("[FAIL] EphemeralSession no se purgó correctamente.");
  process.exit(1);
}
console.log("[PASS] Sesión efímera en RAM y purga verificadas.");

console.log(`\nParidad 100% verificada: ${passed}/${data.vectors.length} vectores + sesión local OK.`);
