/**
 * Controlador principal de Kassim PWA (Zero-Backend / Offline-First).
 */

import {
  deriveCredential,
  PROFILES,
  rhythmFromDuration,
  type KdfId,
  type ProfileId,
} from "./crypto.js";
import { ChromaticMatrix, type PatternCapture } from "./matrix.js";
import {
  CATEGORIES,
  createAccount,
  exportVaultJson,
  loadVault,
  mergeImportedVault,
  saveVault,
  type AccountMetadata,
  type VaultStorageSchema,
} from "./storage.js";

function qs<T extends HTMLElement>(selector: string): T {
  const el = document.querySelector<T>(selector);
  if (!el) throw new Error(`Elemento no encontrado: ${selector}`);
  return el;
}

class KassimApp {
  private vault: VaultStorageSchema;
  private matrix: ChromaticMatrix;
  private selectedAccountId: string | null = null;
  private currentPassword: string | null = null;
  private isRevealed = false;
  private clearTimerId: number | null = null;
  private countdownId: number | null = null;
  private clearAtMs = 0;

  // Elementos UI
  private readonly serviceInput = qs<HTMLInputElement>("#service-input");
  private readonly accountInput = qs<HTMLInputElement>("#account-input");
  private readonly versionInput = qs<HTMLInputElement>("#version-input");
  private readonly profileSelect = qs<HTMLSelectElement>("#profile-select");
  private readonly kdfSelect = qs<HTMLSelectElement>("#kdf-select");
  private readonly rhythmToggle = qs<HTMLInputElement>("#rhythm-toggle");
  private readonly matrixBox = qs<HTMLDivElement>("#matrix-box");
  private readonly matrixStatus = qs<HTMLParagraphElement>("#matrix-status");
  private readonly resultCard = qs<HTMLDivElement>("#result-card");
  private readonly passwordDisplay = qs<HTMLOutputElement>("#password-display");
  private readonly fingerprintBadge = qs<HTMLSpanElement>("#fingerprint-badge");
  private readonly clipboardNotice = qs<HTMLParagraphElement>("#clipboard-notice");
  private readonly toggleRevealBtn = qs<HTMLButtonElement>("#toggle-reveal-btn");
  private readonly copyBtn = qs<HTMLButtonElement>("#copy-btn");
  private readonly clearResultBtn = qs<HTMLButtonElement>("#clear-result-btn");
  private readonly saveQuickBtn = qs<HTMLButtonElement>("#save-quick-btn");
  private readonly vaultList = qs<HTMLDivElement>("#vault-list");
  private readonly searchInput = qs<HTMLInputElement>("#search-input");
  private readonly themeBtn = qs<HTMLButtonElement>("#theme-btn");
  private readonly exportBtn = qs<HTMLButtonElement>("#export-btn");
  private readonly importInput = qs<HTMLInputElement>("#import-input");
  private readonly importBtn = qs<HTMLButtonElement>("#import-btn");
  private readonly kbdSubmitBtn = qs<HTMLButtonElement>("#kbd-submit-btn");
  private readonly kbdClearBtn = qs<HTMLButtonElement>("#kbd-clear-btn");
  private readonly toastEl = qs<HTMLDivElement>("#toast");

  constructor() {
    this.vault = loadVault();
    this.applyTheme(this.vault.theme);
    this.kdfSelect.value = this.vault.kdf_default;

    const canvas = qs<HTMLCanvasElement>("#matrix-canvas");
    this.matrix = new ChromaticMatrix(canvas, {
      onComplete: (capture) => {
        void this.handlePatternComplete(capture);
      },
      onProgress: (count) => {
        this.matrixStatus.textContent =
          count === 0
            ? "Traza tu patrón (mín. 3 nodos) o usa el teclado 1–9 + Enter"
            : `Nodos capturados: ${count}`;
      },
      onRhythmPulse: (tier) => {
        this.matrixBox.classList.remove("pulse-1", "pulse-2");
        void this.matrixBox.offsetWidth;
        this.matrixBox.classList.add(tier === 1 ? "pulse-1" : "pulse-2");
      },
    });

    this.bindUiEvents();
    this.renderVaultList();
    this.registerServiceWorker();
  }

  private bindUiEvents(): void {
    this.themeBtn.addEventListener("click", () => {
      const next = this.vault.theme === "dark" ? "light" : "dark";
      this.vault.theme = next;
      saveVault(this.vault);
      this.applyTheme(next);
      this.matrix.draw();
    });

    this.kdfSelect.addEventListener("change", () => {
      this.vault.kdf_default = this.kdfSelect.value as KdfId;
      saveVault(this.vault);
    });

    this.toggleRevealBtn.addEventListener("click", () => {
      this.isRevealed = !this.isRevealed;
      this.renderPasswordMask();
    });

    this.copyBtn.addEventListener("click", () => {
      if (this.currentPassword) {
        void this.copyWithAutoClear(this.currentPassword);
      }
    });

    this.clearResultBtn.addEventListener("click", () => {
      this.purgeDerivedSecret();
    });

    this.saveQuickBtn.addEventListener("click", () => {
      const service = this.serviceInput.value.trim().toLowerCase();
      if (!service) {
        this.showToast("Escribe el nombre del servicio antes de guardar.", true);
        this.serviceInput.focus();
        return;
      }
      const existing = this.selectedAccountId
        ? this.vault.accounts.find((a) => a.id === this.selectedAccountId)
        : undefined;

      if (existing) {
        existing.nombre = service;
        existing.cuenta = this.accountInput.value.trim().toLowerCase();
        existing.version = Math.max(1, parseInt(this.versionInput.value, 10) || 1);
        existing.perfil = this.profileSelect.value as ProfileId;
        existing.usar_ritmo = this.rhythmToggle.checked;
        existing.actualizado = new Date().toISOString().slice(0, 10);
        this.showToast(`Cuenta "${service}" actualizada.`);
      } else {
        const created = createAccount({
          nombre: service,
          cuenta: this.accountInput.value,
          categoria: CATEGORIES[0],
          version: parseInt(this.versionInput.value, 10) || 1,
          perfil: this.profileSelect.value as ProfileId,
          usar_ritmo: this.rhythmToggle.checked,
        });
        this.vault.accounts.unshift(created);
        this.selectedAccountId = created.id;
        this.showToast(`Cuenta "${service}" guardada en el catálogo local.`);
      }

      saveVault(this.vault);
      this.renderVaultList();
    });

    this.searchInput.addEventListener("input", () => this.renderVaultList());

    this.exportBtn.addEventListener("click", () => {
      const json = exportVaultJson(this.vault);
      const blob = new Blob([json], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `kassim-vault-${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      URL.revokeObjectURL(url);
      this.showToast("Catálogo exportado (solo metadatos públicos, sin secretos).");
    });

    this.importBtn.addEventListener("click", () => this.importInput.click());

    this.importInput.addEventListener("change", async () => {
      const file = this.importInput.files?.[0];
      if (!file) return;
      try {
        const text = await file.text();
        const { vault, importedCount } = mergeImportedVault(this.vault, text);
        this.vault = vault;
        saveVault(this.vault);
        this.renderVaultList();
        this.showToast(`Se importaron ${importedCount} cuenta(s) con éxito.`);
      } catch (err) {
        const msg = err instanceof Error ? err.message : "Error al leer JSON";
        this.showToast(msg, true);
      } finally {
        this.importInput.value = "";
      }
    });

    this.kbdSubmitBtn.addEventListener("click", () => this.matrix.submitKeyboardSequence());
    this.kbdClearBtn.addEventListener("click", () => this.matrix.reset());

    // Entrada rápida por teclado (1-9, Enter, Escape) cuando no se escribe en un input
    window.addEventListener("keydown", (ev) => {
      const tag = (ev.target as HTMLElement | null)?.tagName;
      if (tag === "INPUT" || tag === "SELECT" || tag === "TEXTAREA") return;

      if (ev.key >= "1" && ev.key <= "9") {
        ev.preventDefault();
        this.matrix.addNodeFromKeyboard(Number(ev.key));
      } else if (ev.key === "Enter" && this.matrix.hasActiveKeyboardSequence()) {
        ev.preventDefault();
        this.matrix.submitKeyboardSequence();
      } else if (ev.key === "Escape") {
        this.matrix.reset();
        this.purgeDerivedSecret();
      }
    });

    // Purga automática si la pestaña pasa a segundo plano
    document.addEventListener("visibilitychange", () => {
      if (document.hidden) {
        this.purgeDerivedSecret();
      }
    });
  }

  private async handlePatternComplete(capture: PatternCapture): Promise<void> {
    const service = this.serviceInput.value.trim();
    if (!service) {
      this.showToast("Primero indica el nombre del servicio (ej. github).", true);
      this.serviceInput.focus();
      return;
    }

    if (capture.pattern.length < 3) {
      this.showToast("El patrón requiere al menos 3 nodos.", true);
      return;
    }

    const rhythm = rhythmFromDuration(capture.durationMs, this.rhythmToggle.checked);
    const version = Math.max(1, parseInt(this.versionInput.value, 10) || 1);
    const profile = this.profileSelect.value as ProfileId;
    const kdf = this.kdfSelect.value as KdfId;

    this.matrixStatus.textContent = "Derivando credencial con PBKDF2-HMAC-SHA256...";
    try {
      const result = await deriveCredential({
        pattern: capture.pattern,
        rhythm,
        service,
        account: this.accountInput.value,
        version,
        profile,
        kdf,
      });

      this.currentPassword = result.password;
      this.isRevealed = false;
      this.fingerprintBadge.textContent = `FP: ${result.fingerprint}`;
      this.resultCard.hidden = false;
      this.renderPasswordMask();
      await this.copyWithAutoClear(result.password);
      this.matrixStatus.textContent = "Credencial derivada localmente (cero almacenamiento).";
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Error al derivar credencial";
      this.showToast(msg, true);
      this.matrixStatus.textContent = "Traza tu patrón (mín. 3 nodos) o usa el teclado 1–9 + Enter";
    }
  }

  private renderPasswordMask(): void {
    if (!this.currentPassword) {
      this.passwordDisplay.textContent = "";
      return;
    }
    this.passwordDisplay.textContent = this.isRevealed
      ? this.currentPassword
      : "•".repeat(Math.min(this.currentPassword.length, 24));
    this.toggleRevealBtn.textContent = this.isRevealed ? "Ocultar" : "Mostrar";
  }

  private async copyWithAutoClear(secret: string): Promise<void> {
    try {
      await navigator.clipboard.writeText(secret);
      const timeoutSec = this.vault.clipboard_timeout_sec;
      this.startAutoClearCountdown(timeoutSec);
      this.showToast(`Copiada al portapapeles. Se limpiará en ${timeoutSec}s.`);
    } catch {
      this.clipboardNotice.textContent =
        "No se pudo copiar automáticamente; usa 'Mostrar' o el botón 'Copiar'.";
    }
  }

  private startAutoClearCountdown(timeoutSec: number): void {
    this.stopTimers();
    this.clearAtMs = Date.now() + timeoutSec * 1000;

    const updateText = (): void => {
      const rem = Math.max(0, Math.ceil((this.clearAtMs - Date.now()) / 1000));
      this.clipboardNotice.textContent = `Autolimpieza de memoria y portapapeles en ${rem}s`;
    };
    updateText();
    this.countdownId = window.setInterval(updateText, 1000);

    this.clearTimerId = window.setTimeout(async () => {
      try {
        await navigator.clipboard.writeText("");
      } catch {
        // Algunos navegadores bloquean clipboard en segundo plano
      }
      this.purgeDerivedSecret();
      this.showToast("Memoria y portapapeles limpiados.");
    }, timeoutSec * 1000);
  }

  private stopTimers(): void {
    if (this.clearTimerId !== null) {
      window.clearTimeout(this.clearTimerId);
      this.clearTimerId = null;
    }
    if (this.countdownId !== null) {
      window.clearInterval(this.countdownId);
      this.countdownId = null;
    }
  }

  private purgeDerivedSecret(): void {
    this.stopTimers();
    this.currentPassword = null;
    this.isRevealed = false;
    this.passwordDisplay.textContent = "";
    this.fingerprintBadge.textContent = "FP: ----";
    this.clipboardNotice.textContent = "";
    this.resultCard.hidden = true;
  }

  private selectAccount(acc: AccountMetadata): void {
    this.selectedAccountId = acc.id;
    this.serviceInput.value = acc.nombre;
    this.accountInput.value = acc.cuenta;
    this.versionInput.value = String(acc.version);
    this.profileSelect.value = acc.perfil;
    this.rhythmToggle.checked = acc.usar_ritmo;
    this.purgeDerivedSecret();
    this.renderVaultList();
    this.showToast(`Listo para derivar "${acc.nombre}" (v${acc.version}). Traza tu patrón.`);
  }

  private renderVaultList(): void {
    const query = this.searchInput.value.trim().toLowerCase();
    const filtered = this.vault.accounts.filter(
      (a) =>
        !query ||
        a.nombre.includes(query) ||
        a.cuenta.includes(query) ||
        a.categoria.toLowerCase().includes(query)
    );

    this.vaultList.innerHTML = "";
    if (filtered.length === 0) {
      const empty = document.createElement("p");
      empty.className = "muted";
      empty.textContent = "No hay cuentas guardadas que coincidan.";
      this.vaultList.appendChild(empty);
      return;
    }

    for (const acc of filtered) {
      const card = document.createElement("div");
      card.className = `vault-item${acc.id === this.selectedAccountId ? " active" : ""}`;

      const info = document.createElement("button");
      info.type = "button";
      info.className = "vault-item-main";
      info.addEventListener("click", () => this.selectAccount(acc));

      const title = document.createElement("strong");
      title.textContent = acc.nombre;

      const meta = document.createElement("span");
      meta.className = "vault-meta";
      const profileLabel = PROFILES[acc.perfil]?.label ?? acc.perfil;
      meta.textContent = `${acc.cuenta || "sin usuario"} · v${acc.version} · ${profileLabel}${acc.usar_ritmo ? "" : " · sin ritmo"}`;

      info.append(title, meta);

      const actions = document.createElement("div");
      actions.className = "vault-item-actions";

      const rotateBtn = document.createElement("button");
      rotateBtn.type = "button";
      rotateBtn.className = "btn-icon";
      rotateBtn.title = "Rotar versión (+1)";
      rotateBtn.textContent = "+v";
      rotateBtn.addEventListener("click", () => {
        acc.version += 1;
        acc.actualizado = new Date().toISOString().slice(0, 10);
        saveVault(this.vault);
        if (this.selectedAccountId === acc.id) {
          this.versionInput.value = String(acc.version);
        }
        this.renderVaultList();
        this.showToast(`"${acc.nombre}" rotado a v${acc.version}.`);
      });

      const delBtn = document.createElement("button");
      delBtn.type = "button";
      delBtn.className = "btn-icon danger";
      delBtn.title = "Eliminar cuenta";
      delBtn.textContent = "×";
      delBtn.addEventListener("click", () => {
        this.vault.accounts = this.vault.accounts.filter((a) => a.id !== acc.id);
        if (this.selectedAccountId === acc.id) this.selectedAccountId = null;
        saveVault(this.vault);
        this.renderVaultList();
      });

      actions.append(rotateBtn, delBtn);
      card.append(info, actions);
      this.vaultList.appendChild(card);
    }
  }

  private applyTheme(theme: "dark" | "light"): void {
    document.documentElement.dataset.theme = theme;
    this.themeBtn.textContent = theme === "dark" ? "Tema claro" : "Tema oscuro";
  }

  private showToast(message: string, isError = false): void {
    this.toastEl.textContent = message;
    this.toastEl.className = `toast visible${isError ? " error" : ""}`;
    window.setTimeout(() => {
      this.toastEl.classList.remove("visible");
    }, 3200);
  }

  private registerServiceWorker(): void {
    if ("serviceWorker" in navigator) {
      navigator.serviceWorker.register("./sw.js").catch(() => {
        // Silencioso en entornos sin HTTPS/localhost
      });
    }
  }
}

window.addEventListener("DOMContentLoaded", () => {
  new KassimApp();
});
