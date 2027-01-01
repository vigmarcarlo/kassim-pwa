/**
 * Almacenamiento local de metadatos públicos del catálogo de cuentas (Schema v1.1).
 * NUNCA almacena patrones, ritmos, claves derivadas ni contraseñas.
 */

import type { KdfId, LocalVerifier, ProfileId } from "./crypto.js";

export interface AccountMetadata {
  id: string;
  nombre: string;
  cuenta: string;
  version: number;
  perfil: ProfileId;
  actualizado: string;
}

export interface AppSettings {
  kdf_default: KdfId;
  session_timeout_sec: number;
  clipboard_timeout_sec: number;
  background_grace_sec: number;
  theme: "dark" | "light";
  numpad_layout: "standard" | "numpad";
}

export interface BackupMeta {
  last_exported_at: string | null;
  dirty_changes: number;
}

export interface VaultStorageSchema {
  schema_version: "1.1";
  settings: AppSettings;
  verifier: LocalVerifier | null;
  backup: BackupMeta;
  accounts: AccountMetadata[];
}

const STORAGE_KEY = "kassim_pwa_state_v1";
const LEGACY_KEY = "kassim_pwa_vault_v1";

function todayIso(): string {
  return new Date().toISOString().slice(0, 10);
}

function generateId(): string {
  if (typeof globalThis.crypto?.randomUUID === "function") {
    return globalThis.crypto.randomUUID();
  }
  return `acc_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
}

export function defaultSettings(): AppSettings {
  return {
    kdf_default: "v1-pbkdf2-600k",
    session_timeout_sec: 120,
    clipboard_timeout_sec: 45,
    background_grace_sec: 30,
    theme: "dark",
    numpad_layout: "standard",
  };
}

export function defaultAccounts(): AccountMetadata[] {
  const today = todayIso();
  return [
    {
      id: generateId(),
      nombre: "google",
      cuenta: "",
      version: 1,
      perfil: "safe_16",
      actualizado: today,
    },
    {
      id: generateId(),
      nombre: "github",
      cuenta: "",
      version: 1,
      perfil: "safe_16",
      actualizado: today,
    },
    {
      id: generateId(),
      nombre: "banca-digital",
      cuenta: "",
      version: 1,
      perfil: "alnum_12",
      actualizado: today,
    },
    {
      id: generateId(),
      nombre: "redes-sociales",
      cuenta: "",
      version: 1,
      perfil: "safe_16",
      actualizado: today,
    },
  ];
}

export function defaultVaultState(): VaultStorageSchema {
  return {
    schema_version: "1.1",
    settings: defaultSettings(),
    verifier: null,
    backup: {
      last_exported_at: null,
      dirty_changes: 0,
    },
    accounts: defaultAccounts(),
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
    version:
      typeof raw.version === "number" && Number.isInteger(raw.version) && raw.version >= 1
        ? raw.version
        : 1,
    perfil,
    actualizado: typeof raw.actualizado === "string" ? raw.actualizado : todayIso(),
  };
}

function sanitizeSettings(raw?: Partial<AppSettings>): AppSettings {
  const def = defaultSettings();
  if (!raw) return def;
  return {
    kdf_default: raw.kdf_default === "v1-pbkdf2-100k" ? "v1-pbkdf2-100k" : "v1-pbkdf2-600k",
    session_timeout_sec:
      typeof raw.session_timeout_sec === "number" &&
      raw.session_timeout_sec >= 30 &&
      raw.session_timeout_sec <= 600
        ? raw.session_timeout_sec
        : def.session_timeout_sec,
    clipboard_timeout_sec:
      typeof raw.clipboard_timeout_sec === "number" &&
      raw.clipboard_timeout_sec >= 15 &&
      raw.clipboard_timeout_sec <= 120
        ? raw.clipboard_timeout_sec
        : def.clipboard_timeout_sec,
    background_grace_sec:
      typeof raw.background_grace_sec === "number" &&
      raw.background_grace_sec >= 0 &&
      raw.background_grace_sec <= 120
        ? raw.background_grace_sec
        : def.background_grace_sec,
    theme: raw.theme === "light" ? "light" : "dark",
    numpad_layout: raw.numpad_layout === "numpad" ? "numpad" : "standard",
  };
}

export function loadVault(): VaultStorageSchema {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<VaultStorageSchema>;
      if (parsed && Array.isArray(parsed.accounts)) {
        return {
          schema_version: "1.1",
          settings: sanitizeSettings(parsed.settings),
          verifier:
            parsed.verifier &&
            typeof parsed.verifier.salt_hex === "string" &&
            typeof parsed.verifier.hash_hex === "string" &&
            typeof parsed.verifier.identicon === "string"
              ? parsed.verifier
              : null,
          backup: {
            last_exported_at:
              typeof parsed.backup?.last_exported_at === "string"
                ? parsed.backup.last_exported_at
                : null,
            dirty_changes:
              typeof parsed.backup?.dirty_changes === "number"
                ? Math.max(0, parsed.backup.dirty_changes)
                : 0,
          },
          accounts: parsed.accounts.map(sanitizeAccount),
        };
      }
    }

    // Migración suave desde v1.0 si existiera
    const legacy = localStorage.getItem(LEGACY_KEY);
    if (legacy) {
      const parsedLegacy = JSON.parse(legacy) as {
        accounts?: Partial<AccountMetadata>[];
        theme?: "dark" | "light";
        kdf_default?: KdfId;
        clipboard_timeout_sec?: number;
      };
      if (parsedLegacy && Array.isArray(parsedLegacy.accounts)) {
        const migrated = defaultVaultState();
        migrated.accounts = parsedLegacy.accounts.map(sanitizeAccount);
        migrated.settings = sanitizeSettings({
          theme: parsedLegacy.theme,
          kdf_default: parsedLegacy.kdf_default,
          clipboard_timeout_sec: parsedLegacy.clipboard_timeout_sec,
        });
        return migrated;
      }
    }
  } catch {
    // Fallback limpio
  }
  return defaultVaultState();
}

export function saveVault(vault: VaultStorageSchema): void {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(vault));
}

export function clearAllLocalData(): void {
  localStorage.removeItem(STORAGE_KEY);
  localStorage.removeItem(LEGACY_KEY);
}

export function createAccount(
  data: Omit<AccountMetadata, "id" | "actualizado">
): AccountMetadata {
  return {
    id: generateId(),
    nombre: data.nombre.trim().toLowerCase(),
    cuenta: data.cuenta.trim().toLowerCase(),
    version: Math.max(1, Math.floor(data.version || 1)),
    perfil: data.perfil || "safe_16",
    actualizado: todayIso(),
  };
}

/**
 * Exporta únicamente metadatos públicos (nunca el verifier local ni secretos).
 */
export function exportVaultJson(vault: VaultStorageSchema): string {
  const payload = {
    schema_version: "1.1",
    exported_at: new Date().toISOString(),
    settings: vault.settings,
    accounts: vault.accounts,
  };
  return JSON.stringify(payload, null, 2);
}

export function mergeImportedVault(
  current: VaultStorageSchema,
  jsonText: string
): { vault: VaultStorageSchema; importedCount: number } {
  const parsed = JSON.parse(jsonText) as unknown;
  let incomingRaw: Partial<AccountMetadata>[] = [];
  let incomingSettings: Partial<AppSettings> | undefined;

  if (Array.isArray(parsed)) {
    incomingRaw = parsed as Partial<AccountMetadata>[];
  } else if (
    parsed &&
    typeof parsed === "object" &&
    Array.isArray((parsed as { accounts?: unknown }).accounts)
  ) {
    const obj = parsed as { accounts: Partial<AccountMetadata>[]; settings?: Partial<AppSettings> };
    incomingRaw = obj.accounts;
    incomingSettings = obj.settings;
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
    vault: {
      ...current,
      settings: incomingSettings
        ? sanitizeSettings({ ...current.settings, ...incomingSettings })
        : current.settings,
      accounts,
      backup: {
        ...current.backup,
        dirty_changes: 0,
        last_exported_at: current.backup.last_exported_at ?? new Date().toISOString(),
      },
    },
    importedCount,
  };
}
