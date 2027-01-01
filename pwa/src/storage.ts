/**
 * Almacenamiento local de metadatos públicos del catálogo de cuentas.
 * NUNCA almacena patrones, ritmos, claves derivadas ni contraseñas.
 */

import type { KdfId, ProfileId } from "./crypto.js";

export interface AccountMetadata {
  id: string;
  nombre: string;
  cuenta: string;
  categoria: string;
  version: number;
  perfil: ProfileId;
  usar_ritmo: boolean;
  actualizado: string;
}

export interface VaultStorageSchema {
  schema_version: "1.0";
  kdf_default: KdfId;
  clipboard_timeout_sec: number;
  theme: "dark" | "light";
  accounts: AccountMetadata[];
}

const STORAGE_KEY = "kassim_pwa_vault_v1";

export const CATEGORIES = [
  "Desarrollo",
  "Finanzas",
  "Productividad",
  "Infraestructura",
  "Social & Media",
  "Sistemas Críticos",
] as const;

function todayIso(): string {
  return new Date().toISOString().slice(0, 10);
}

function generateId(): string {
  if (typeof globalThis.crypto?.randomUUID === "function") {
    return globalThis.crypto.randomUUID();
  }
  return `acc_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
}

export function defaultVaultState(): VaultStorageSchema {
  return {
    schema_version: "1.0",
    kdf_default: "v1-pbkdf2-600k",
    clipboard_timeout_sec: 45,
    theme: "dark",
    accounts: [
      {
        id: generateId(),
        nombre: "github",
        cuenta: "",
        categoria: "Desarrollo",
        version: 1,
        perfil: "safe_16",
        usar_ritmo: true,
        actualizado: todayIso(),
      },
      {
        id: generateId(),
        nombre: "banca-digital",
        cuenta: "",
        categoria: "Finanzas",
        version: 1,
        perfil: "alnum_12",
        usar_ritmo: true,
        actualizado: todayIso(),
      },
    ],
  };
}

export function loadVault(): VaultStorageSchema {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return defaultVaultState();
    const parsed = JSON.parse(raw) as Partial<VaultStorageSchema>;
    if (!parsed || !Array.isArray(parsed.accounts)) {
      return defaultVaultState();
    }
    return {
      schema_version: "1.0",
      kdf_default: parsed.kdf_default === "v1-pbkdf2-100k" ? "v1-pbkdf2-100k" : "v1-pbkdf2-600k",
      clipboard_timeout_sec:
        typeof parsed.clipboard_timeout_sec === "number" &&
        parsed.clipboard_timeout_sec >= 10 &&
        parsed.clipboard_timeout_sec <= 180
          ? parsed.clipboard_timeout_sec
          : 45,
      theme: parsed.theme === "light" ? "light" : "dark",
      accounts: parsed.accounts.map(sanitizeAccount),
    };
  } catch {
    return defaultVaultState();
  }
}

export function saveVault(vault: VaultStorageSchema): void {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(vault));
}

export function createAccount(
  data: Omit<AccountMetadata, "id" | "actualizado">
): AccountMetadata {
  return {
    id: generateId(),
    nombre: data.nombre.trim().toLowerCase(),
    cuenta: data.cuenta.trim().toLowerCase(),
    categoria: data.categoria || "Productividad",
    version: Math.max(1, Math.floor(data.version || 1)),
    perfil: data.perfil || "safe_16",
    usar_ritmo: Boolean(data.usar_ritmo),
    actualizado: todayIso(),
  };
}

function sanitizeAccount(raw: Partial<AccountMetadata>): AccountMetadata {
  const validProfiles = new Set<ProfileId>([
    "safe_16",
    "safe_32",
    "safe_64",
    "alnum_12",
    "alnum_8",
  ]);
  const perfil: ProfileId =
    raw.perfil && validProfiles.has(raw.perfil) ? raw.perfil : "safe_16";
  return {
    id: typeof raw.id === "string" && raw.id.trim() ? raw.id : generateId(),
    nombre: String(raw.nombre ?? "").trim().toLowerCase() || "servicio",
    cuenta: String(raw.cuenta ?? "").trim().toLowerCase(),
    categoria: typeof raw.categoria === "string" && raw.categoria ? raw.categoria : "Productividad",
    version:
      typeof raw.version === "number" && Number.isInteger(raw.version) && raw.version >= 1
        ? raw.version
        : 1,
    perfil,
    usar_ritmo: typeof raw.usar_ritmo === "boolean" ? raw.usar_ritmo : true,
    actualizado: typeof raw.actualizado === "string" ? raw.actualizado : todayIso(),
  };
}

export function exportVaultJson(vault: VaultStorageSchema): string {
  return JSON.stringify(vault, null, 2);
}

export function mergeImportedVault(
  current: VaultStorageSchema,
  jsonText: string
): { vault: VaultStorageSchema; importedCount: number } {
  const parsed = JSON.parse(jsonText) as unknown;
  let incomingRaw: Partial<AccountMetadata>[] = [];

  if (Array.isArray(parsed)) {
    incomingRaw = parsed as Partial<AccountMetadata>[];
  } else if (
    parsed &&
    typeof parsed === "object" &&
    Array.isArray((parsed as { accounts?: unknown }).accounts)
  ) {
    incomingRaw = (parsed as { accounts: Partial<AccountMetadata>[] }).accounts;
  } else {
    throw new Error("El archivo JSON no contiene una lista válida de cuentas.");
  }

  const accounts = [...current.accounts];
  let importedCount = 0;

  for (const item of incomingRaw) {
    const acc = sanitizeAccount(item);
    const idx = accounts.findIndex(
      (a) => a.id === acc.id || (a.nombre === acc.nombre && a.cuenta === acc.cuenta)
    );
    if (idx >= 0) {
      accounts[idx] = { ...acc, id: accounts[idx].id };
    } else {
      accounts.push(acc);
    }
    importedCount += 1;
  }

  return {
    vault: { ...current, accounts },
    importedCount,
  };
}
