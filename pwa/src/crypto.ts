/**
 * Kassim-Spec v1.0 — Implementación normativa en TypeScript (Web Crypto API).
 * Incluye verificador local seguro (PBKDF2-600k + salt aleatorio), Identicon visual
 * y contenedor encapsulado de sesión efímera en RAM.
 * Cero dependencias externas. Compatible con navegadores modernos y Node.js 22+.
 */

export type RhythmBucket = "R" | "N" | "L" | "OFF";
export type ClassicProfileId = "safe_16" | "safe_32" | "safe_64" | "alnum_12" | "alnum_8";
export type ProfileId = ClassicProfileId | `custom_${number}_${string}`;
export type KdfId = "v1-pbkdf2-600k" | "v1-pbkdf2-100k";

export interface DeriveInput {
  pattern: number[];
  rhythm: RhythmBucket;
  service: string;
  account?: string;
  version?: number;
  profile?: ProfileId;
  kdf?: KdfId;
}

export interface DeriveResult {
  nodePath: string;
  dkHex: string;
  fingerprint: string;
  password: string;
}

export interface LocalVerifier {
  salt_hex: string;
  hash_hex: string;
  identicon: string;
}

const UPPER = "ABCDEFGHJKLMNPQRSTUVWXYZ";
const LOWER = "abcdefghijkmnopqrstuvwxyz";
const DIGITS = "23456789";
const DIGITS_FULL = "0123456789";
const SYMBOLS = "!@#$%^&*()-_=+[]{}";

export const PROFILES: Record<ClassicProfileId, { length: number; flags: string; label: string }> = {
  safe_16: { length: 16, flags: "ulds", label: "Reforzada (16)" },
  safe_32: { length: 32, flags: "ulds", label: "Avanzada (32)" },
  safe_64: { length: 64, flags: "ulds", label: "Blindada (64)" },
  alnum_12: { length: 12, flags: "uld", label: "Alfanumérica (12)" },
  alnum_8: { length: 8, flags: "uld", label: "Legacy (8)" },
};

const CUSTOM_PROFILE_RE = /^custom_(\d+)_(u?l?d?s?)$/;

export function resolveProfile(profile: string): { length: number; flags: string } {
  if (profile in PROFILES) {
    const p = PROFILES[profile as ClassicProfileId];
    return { length: p.length, flags: p.flags };
  }
  const m = CUSTOM_PROFILE_RE.exec(profile);
  if (!m) {
    throw new Error(`Perfil inválido: ${profile}`);
  }
  const length = Number(m[1]);
  const flags = m[2];
  if (!flags) {
    throw new Error("El perfil personalizado requiere al menos un conjunto (A-Z, a-z, 0-9 o símbolos).");
  }
  if (!Number.isInteger(length) || length < 4 || length > 64) {
    throw new Error("La longitud debe estar entre 4 y 64 caracteres.");
  }
  if (length < flags.length) {
    throw new Error("La longitud no puede ser menor que los conjuntos seleccionados.");
  }
  return { length, flags };
}

export function isValidProfileId(profile: unknown): profile is ProfileId {
  if (typeof profile !== "string") return false;
  try {
    resolveProfile(profile);
    return true;
  } catch {
    return false;
  }
}

export function buildProfileId(
  length: number,
  opts: { upper: boolean; lower: boolean; digits: boolean; symbols: boolean }
): ProfileId {
  const flags =
    (opts.upper ? "u" : "") +
    (opts.lower ? "l" : "") +
    (opts.digits ? "d" : "") +
    (opts.symbols ? "s" : "");
  if (!flags) {
    throw new Error("Selecciona al menos un conjunto de caracteres.");
  }
  if (length === 16 && flags === "ulds") return "safe_16";
  if (length === 32 && flags === "ulds") return "safe_32";
  if (length === 64 && flags === "ulds") return "safe_64";
  if (length === 12 && flags === "uld") return "alnum_12";
  if (length === 8 && flags === "uld") return "alnum_8";
  const id = `custom_${length}_${flags}` as ProfileId;
  resolveProfile(id);
  return id;
}

export function formatProfileBadge(profile: ProfileId): string | null {
  if (profile === "safe_16") return null;
  if (profile === "custom_4_d") return "PIN4";
  if (profile === "custom_6_d") return "PIN6";
  if (profile.startsWith("safe_")) return profile.slice(5);
  if (profile.startsWith("alnum_")) return `A${profile.slice(6)}`;
  const { length, flags } = resolveProfile(profile);
  return flags === "d" ? `PIN${length}` : `${length}·${flags}`;
}

export const KDF_ITERATIONS: Record<KdfId, number> = {
  "v1-pbkdf2-600k": 600_000,
  "v1-pbkdf2-100k": 100_000,
};

const VALID_RHYTHMS = new Set<string>(["R", "N", "L", "OFF"]);
const encoder = new TextEncoder();

function getSubtle(): SubtleCrypto {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) {
    throw new Error(
      "Web Crypto requiere HTTPS o http://localhost (no funciona en http://IP ni file://)."
    );
  }
  return subtle;
}

export function pythagorasValue(firstNode: number, currentNode: number): number {
  const rowOffset = Math.floor((firstNode - 1) / 3) * 3;
  const colOffset = ((firstNode - 1) % 3) * 3;
  const localRow = Math.floor((currentNode - 1) / 3) + 1;
  const localCol = ((currentNode - 1) % 3) + 1;
  return (rowOffset + localRow) * (colOffset + localCol);
}

export function rhythmFromDuration(durationMs: number, useRhythm = true): RhythmBucket {
  if (!useRhythm) return "OFF";
  if (durationMs < 3000) return "R";
  if (durationMs > 6000) return "L";
  return "N";
}

export function isBorderlineDuration(durationMs: number): boolean {
  return (
    (durationMs >= 2700 && durationMs <= 3300) ||
    (durationMs >= 5700 && durationMs <= 6300)
  );
}

export function validatePattern(pattern: number[]): number[] {
  if (pattern.length < 3) {
    throw new Error("El patrón debe contener al menos 3 nodos.");
  }
  for (let i = 0; i < pattern.length; i++) {
    const node = pattern[i];
    if (!Number.isInteger(node) || node < 1 || node > 9) {
      throw new Error(`Nodo fuera de rango (1..9): ${node}`);
    }
    if (i > 0 && pattern[i - 1] === node) {
      throw new Error("No se permiten nodos duplicados consecutivos.");
    }
  }
  return pattern;
}

function bytesToHex(bytes: Uint8Array): string {
  let out = "";
  for (let i = 0; i < bytes.length; i++) {
    out += bytes[i].toString(16).padStart(2, "0");
  }
  return out;
}

function hexToBytes(hex: string): Uint8Array {
  const bytes = new Uint8Array(hex.length / 2);
  for (let i = 0; i < bytes.length; i++) {
    bytes[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return bytes;
}

function constantTimeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

function buildCanonicalNodePath(nodes: number[]): string {
  const first = nodes[0];
  return nodes.map((n) => `${n}:${pythagorasValue(first, n)}`).join("|");
}

class HmacByteStream {
  private readonly hmacKey: CryptoKey;
  private counter = 0;
  private buf: Uint8Array = new Uint8Array(0);
  private pos = 0;

  constructor(hmacKey: CryptoKey) {
    this.hmacKey = hmacKey;
  }

  async nextByte(): Promise<number> {
    if (this.pos >= this.buf.length) {
      this.counter += 1;
      const prefix = encoder.encode("kassim:v1:expand:");
      const msg = new Uint8Array(prefix.length + 4);
      msg.set(prefix, 0);
      const view = new DataView(msg.buffer);
      view.setUint32(prefix.length, this.counter, false); // big-endian
      const sig = await getSubtle().sign("HMAC", this.hmacKey, msg);
      this.buf = new Uint8Array(sig);
      this.pos = 0;
    }
    const b = this.buf[this.pos];
    this.pos += 1;
    return b;
  }

  async sampleUniform(n: number): Promise<number> {
    if (n < 1 || n > 256) {
      throw new Error(`n fuera de rango: ${n}`);
    }
    const limit = Math.floor(256 / n) * n;
    while (true) {
      const b = await this.nextByte();
      if (b < limit) {
        return b % n;
      }
    }
  }
}

export async function deriveCredential(input: DeriveInput): Promise<DeriveResult> {
  const nodes = validatePattern(input.pattern);
  const rhythm = input.rhythm.trim().toUpperCase() as RhythmBucket;
  if (!VALID_RHYTHMS.has(rhythm)) {
    throw new Error(`Ritmo inválido: ${input.rhythm}`);
  }

  const service = input.service.trim().toLowerCase();
  if (!service) {
    throw new Error("El nombre del servicio no puede estar vacío.");
  }

  const account = (input.account ?? "").trim().toLowerCase();
  const version = input.version ?? 1;
  if (!Number.isInteger(version) || version < 1) {
    throw new Error("La versión debe ser un entero >= 1.");
  }

  const profile: ProfileId = input.profile ?? "safe_16";
  const kdf: KdfId = input.kdf ?? "v1-pbkdf2-600k";
  const { length, flags } = resolveProfile(profile);
  const iterations = KDF_ITERATIONS[kdf];
  if (!iterations) throw new Error(`KDF inválido: ${kdf}`);

  const nodePath = buildCanonicalNodePath(nodes);
  const passwordInput = encoder.encode(`kassim:v1:${nodePath}#${rhythm}`);
  const salt = encoder.encode(`kassim:v1:${service}:${account}:${version}:${profile}`);

  const subtle = getSubtle();
  const baseKey = await subtle.importKey("raw", passwordInput, "PBKDF2", false, ["deriveBits"]);
  const dkBits = await subtle.deriveBits(
    { name: "PBKDF2", hash: "SHA-256", salt, iterations },
    baseKey,
    256
  );
  const dk = new Uint8Array(dkBits);
  const dkHex = bytesToHex(dk);

  const fpPrefix = encoder.encode("kassim:v1:fp:");
  const fpInput = new Uint8Array(fpPrefix.length + dk.length);
  fpInput.set(fpPrefix, 0);
  fpInput.set(dk, fpPrefix.length);
  const fpHash = new Uint8Array(await subtle.digest("SHA-256", fpInput));
  const fingerprint = bytesToHex(fpHash.subarray(0, 2)).toUpperCase();

  const hmacKey = await subtle.importKey(
    "raw",
    dk,
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const stream = new HmacByteStream(hmacKey);

  const digitsSet = flags === "d" ? DIGITS_FULL : DIGITS;
  const poolMap: Record<string, string> = {
    u: UPPER,
    l: LOWER,
    d: digitsSet,
    s: SYMBOLS,
  };
  const activeSets = Array.from(flags).map((f) => poolMap[f]);
  const alphabet = activeSets.join("");

  const chars: string[] = [];
  for (const set of activeSets) {
    chars.push(set[await stream.sampleUniform(set.length)]);
  }
  while (chars.length < length) {
    chars.push(alphabet[await stream.sampleUniform(alphabet.length)]);
  }

  for (let i = length - 1; i > 0; i--) {
    const j = await stream.sampleUniform(i + 1);
    const tmp = chars[i];
    chars[i] = chars[j];
    chars[j] = tmp;
  }

  dk.fill(0);
  passwordInput.fill(0);

  return {
    nodePath,
    dkHex,
    fingerprint,
    password: chars.join(""),
  };
}

/**
 * Crea un verificador local seguro (PBKDF2-HMAC-SHA256, 600k iteraciones + salt aleatorio).
 * Nunca guarda el trazo sin ritmo para evitar oráculos de ritmo.
 */
export async function createLocalVerifier(
  pattern: number[],
  rhythm: RhythmBucket,
  existingSaltHex?: string
): Promise<LocalVerifier> {
  const nodes = validatePattern(pattern);
  const nodePath = buildCanonicalNodePath(nodes);
  const passwordInput = encoder.encode(`kassim:v1:${nodePath}#${rhythm}`);

  const saltBytes = existingSaltHex
    ? hexToBytes(existingSaltHex)
    : globalThis.crypto.getRandomValues(new Uint8Array(16));
  const saltPrefix = encoder.encode("kassim:v1:verifier:");
  const fullSalt = new Uint8Array(saltPrefix.length + saltBytes.length);
  fullSalt.set(saltPrefix, 0);
  fullSalt.set(saltBytes, saltPrefix.length);

  const subtle = getSubtle();
  const baseKey = await subtle.importKey("raw", passwordInput, "PBKDF2", false, ["deriveBits"]);
  const hashBits = await subtle.deriveBits(
    { name: "PBKDF2", hash: "SHA-256", salt: fullSalt, iterations: KDF_ITERATIONS["v1-pbkdf2-600k"] },
    baseKey,
    256
  );
  const hashBytes = new Uint8Array(hashBits);
  const hashHex = bytesToHex(hashBytes);

  const idPrefix = encoder.encode("kassim:v1:identicon:");
  const idInput = new Uint8Array(idPrefix.length + hashBytes.length);
  idInput.set(idPrefix, 0);
  idInput.set(hashBytes, idPrefix.length);
  const idHash = new Uint8Array(await subtle.digest("SHA-256", idInput));
  const identicon = bytesToHex(idHash.subarray(0, 2)).toUpperCase();

  passwordInput.fill(0);
  hashBytes.fill(0);

  return {
    salt_hex: bytesToHex(saltBytes),
    hash_hex: hashHex,
    identicon,
  };
}

export async function verifyLocalPattern(
  pattern: number[],
  rhythm: RhythmBucket,
  stored: LocalVerifier
): Promise<boolean> {
  const candidate = await createLocalVerifier(pattern, rhythm, stored.salt_hex);
  return constantTimeEqual(candidate.hash_hex, stored.hash_hex);
}

/**
 * Contenedor efímero en RAM para la sesión desbloqueada.
 * Permite derivar cuentas en 1 toque sin almacenar secretos en disco.
 */
export class EphemeralSession {
  private patternBuf: Uint8Array | null = null;
  private rhythm: RhythmBucket | null = null;
  private identicon = "----";

  public open(pattern: number[], rhythm: RhythmBucket, identicon: string): void {
    this.purge();
    this.patternBuf = new Uint8Array(pattern);
    this.rhythm = rhythm;
    this.identicon = identicon;
  }

  public isActive(): boolean {
    return this.patternBuf !== null && this.rhythm !== null;
  }

  public getIdenticon(): string {
    return this.identicon;
  }

  public async deriveForAccount(params: {
    service: string;
    account?: string;
    version: number;
    profile: ProfileId;
    kdf: KdfId;
  }): Promise<DeriveResult> {
    if (!this.patternBuf || !this.rhythm) {
      throw new Error("La sesión está bloqueada.");
    }
    return deriveCredential({
      pattern: Array.from(this.patternBuf),
      rhythm: this.rhythm,
      service: params.service,
      account: params.account,
      version: params.version,
      profile: params.profile,
      kdf: params.kdf,
    });
  }

  public purge(): void {
    if (this.patternBuf) {
      this.patternBuf.fill(0);
      this.patternBuf = null;
    }
    this.rhythm = null;
    this.identicon = "----";
  }
}
