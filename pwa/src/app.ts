/**
 * Kassim PWA — Experiencia "Simple como Google Authenticator".
 * - Ritmo temporal obligatorio (R < 3s, N 3-6s, L > 6s).
 * - Sesión efímera en RAM: 1 desbloqueo -> copia en 1 toque.
 * - Multidispositivo vía Exportar / Importar JSON de metadatos.
 */

import {
  createLocalVerifier,
  deriveCredential,
  EphemeralSession,
  isBorderlineDuration,
  rhythmFromDuration,
  verifyLocalPattern,
  type KdfId,
  type ProfileId,
  type RhythmBucket,
} from "./crypto.js";
import { ChromaticMatrix, type PatternCapture } from "./matrix.js";
import {
  clearAllLocalData,
  createAccount,
  defaultVaultState,
  exportVaultJson,
  loadVault,
  mergeImportedVault,
  saveVault,
  type AccountMetadata,
  type VaultStorageSchema,
} from "./storage.js";

type AuthMode = "register" | "unlock" | "quick";

function qs<T extends HTMLElement>(selector: string): T {
  const el = document.querySelector<T>(selector);
  if (!el) throw new Error(`Elemento no encontrado: ${selector}`);
  return el;
}

function sameSequence(a: number[], b: number[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

function formatMMSS(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

class KassimApp {
  private vault: VaultStorageSchema;
  private readonly session = new EphemeralSession();
  private readonly matrix: ChromaticMatrix;

  private authMode: AuthMode = "unlock";
  private practiceMode = false;
  private regFirstCapture: { pattern: number[]; rhythm: RhythmBucket } | null = null;
  private isBusy = false;

  // Sesión y temporizadores
  private sessionExpireAt = 0;
  private sessionTickId: number | null = null;
  private bgGraceTimerId: number | null = null;

  // Barra inferior de copia
  private copiedSecret: string | null = null;
  private copiedUser: string | null = null;
  private copyRevealed = false;
  private copyExpireAt = 0;
  private copyTickId: number | null = null;
  private revealHideTimerId: number | null = null;

  // Modales y deshacer
  private editingAccountId: string | null = null;
  private rotatingAccount: AccountMetadata | null = null;
  private deletedBackup: { account: AccountMetadata; index: number } | null = null;
  private toastTimerId: number | null = null;

  // Referencias DOM
  private readonly authView = qs<HTMLElement>("#auth-view");
  private readonly vaultView = qs<HTMLElement>("#vault-view");
  private readonly authTitle = qs<HTMLHeadingElement>("#auth-title");
  private readonly authSubtitle = qs<HTMLParagraphElement>("#auth-subtitle");
  private readonly quickFields = qs<HTMLDivElement>("#quick-fields");
  private readonly quickService = qs<HTMLInputElement>("#quick-service");
  private readonly quickAccount = qs<HTMLInputElement>("#quick-account");
  private readonly quickProfile = qs<HTMLSelectElement>("#quick-profile");
  private readonly quickVersion = qs<HTMLInputElement>("#quick-version");
  private readonly practiceBar = qs<HTMLDivElement>("#practice-bar");
  private readonly practiceFill = qs<HTMLDivElement>("#practice-fill");
  private readonly zoneR = qs<HTMLSpanElement>("#zone-r");
  private readonly zoneN = qs<HTMLSpanElement>("#zone-n");
  private readonly zoneL = qs<HTMLSpanElement>("#zone-l");
  private readonly matrixBox = qs<HTMLDivElement>("#matrix-box");
  private readonly matrixStatus = qs<HTMLParagraphElement>("#matrix-status");
  private readonly kbdBar = qs<HTMLDivElement>("#kbd-bar");
  private readonly kbdSubmitBtn = qs<HTMLButtonElement>("#kbd-submit-btn");
  private readonly kbdClearBtn = qs<HTMLButtonElement>("#kbd-clear-btn");

  private readonly practiceToggleBtn = qs<HTMLButtonElement>("#practice-toggle-btn");
  private readonly regImportBtn = qs<HTMLButtonElement>("#reg-import-btn");
  private readonly quickModeBtn = qs<HTMLButtonElement>("#quick-mode-btn");
  private readonly backUnlockBtn = qs<HTMLButtonElement>("#back-unlock-btn");
  private readonly authResetBtn = qs<HTMLButtonElement>("#auth-reset-btn");

  private readonly sessionPill = qs<HTMLSpanElement>("#session-pill");
  private readonly identiconText = qs<HTMLSpanElement>("#identicon-text");
  private readonly sessionTimerEl = qs<HTMLSpanElement>("#session-timer");
  private readonly settingsBtn = qs<HTMLButtonElement>("#settings-btn");
  private readonly dirtyDot = qs<HTMLSpanElement>("#dirty-dot");
  private readonly lockBtn = qs<HTMLButtonElement>("#lock-btn");

  private readonly searchInput = qs<HTMLInputElement>("#search-input");
  private readonly vaultList = qs<HTMLDivElement>("#vault-list");
  private readonly fabAdd = qs<HTMLButtonElement>("#fab-add");

  private readonly copyBar = qs<HTMLDivElement>("#copy-bar");
  private readonly copyBarService = qs<HTMLElement>("#copy-bar-service");
  private readonly copyBarTimer = qs<HTMLSpanElement>("#copy-bar-timer");
  private readonly copyBarSecret = qs<HTMLOutputElement>("#copy-bar-secret");
  private readonly copyBarReveal = qs<HTMLButtonElement>("#copy-bar-reveal");
  private readonly copyBarUser = qs<HTMLButtonElement>("#copy-bar-user");
  private readonly copyBarClose = qs<HTMLButtonElement>("#copy-bar-close");

  private readonly accountDialog = qs<HTMLDialogElement>("#account-dialog");
  private readonly accountForm = qs<HTMLFormElement>("#account-form");
  private readonly accountModalTitle = qs<HTMLHeadingElement>("#account-modal-title");
  private readonly accService = qs<HTMLInputElement>("#acc-service");
  private readonly accUser = qs<HTMLInputElement>("#acc-user");
  private readonly accProfile = qs<HTMLSelectElement>("#acc-profile");
  private readonly accVersion = qs<HTMLInputElement>("#acc-version");
  private readonly accAdvanced = qs<HTMLDetailsElement>("#acc-advanced");
  private readonly accRotateBtn = qs<HTMLButtonElement>("#acc-rotate-btn");

  private readonly rotateDialog = qs<HTMLDialogElement>("#rotate-dialog");
  private readonly rotateTitle = qs<HTMLHeadingElement>("#rotate-title");
  private readonly rotateCopyOld = qs<HTMLButtonElement>("#rotate-copy-old");
  private readonly rotateCopyNew = qs<HTMLButtonElement>("#rotate-copy-new");
  private readonly rotateConfirm = qs<HTMLButtonElement>("#rotate-confirm");

  private readonly settingsDialog = qs<HTMLDialogElement>("#settings-dialog");
  private readonly backupStatus = qs<HTMLParagraphElement>("#backup-status");
  private readonly exportBtn = qs<HTMLButtonElement>("#export-btn");
  private readonly importBtn = qs<HTMLButtonElement>("#import-btn");
  private readonly setTheme = qs<HTMLSelectElement>("#set-theme");
  private readonly setNumpad = qs<HTMLSelectElement>("#set-numpad");
  private readonly setSession = qs<HTMLSelectElement>("#set-session");
  private readonly setClipboard = qs<HTMLSelectElement>("#set-clipboard");
  private readonly setKdf = qs<HTMLSelectElement>("#set-kdf");
  private readonly openResetBtn = qs<HTMLButtonElement>("#open-reset-btn");

  private readonly resetDialog = qs<HTMLDialogElement>("#reset-dialog");
  private readonly resetExportBtn = qs<HTMLButtonElement>("#reset-export-btn");
  private readonly resetConfirmInput = qs<HTMLInputElement>("#reset-confirm-input");
  private readonly resetConfirmBtn = qs<HTMLButtonElement>("#reset-confirm-btn");

  private readonly importInput = qs<HTMLInputElement>("#import-input");
  private readonly toastEl = qs<HTMLDivElement>("#toast");
  private readonly toastMsg = qs<HTMLSpanElement>("#toast-msg");
  private readonly toastUndo = qs<HTMLButtonElement>("#toast-undo");

  constructor() {
    this.vault = loadVault();
    this.applySettingsToUi();

    const canvas = qs<HTMLCanvasElement>("#matrix-canvas");
    this.matrix = new ChromaticMatrix(canvas, {
      onComplete: (capture) => {
        void this.handleMatrixComplete(capture);
      },
      onProgress: (count) => {
        this.kbdBar.hidden = !this.matrix.hasActiveKeyboardSequence();
        if (count > 0 && !this.isBusy) {
          this.matrixStatus.textContent = `Nodos: ${count}`;
        } else if (!this.isBusy) {
          this.resetMatrixHint();
        }
      },
      onRhythmPulse: (tier) => {
        this.matrixBox.classList.remove("pulse-1", "pulse-2");
        void this.matrixBox.offsetWidth;
        this.matrixBox.classList.add(tier === 1 ? "pulse-1" : "pulse-2");
      },
      onElapsed: (elapsedMs) => {
        if (this.practiceMode) {
          this.updatePracticeBar(elapsedMs);
        }
      },
    });
    this.matrix.setNumpadLayout(this.vault.settings.numpad_layout);

    this.bindEvents();
    this.enterAuthView(this.vault.verifier ? "unlock" : "register");
    this.registerServiceWorker();
  }

  private bindEvents(): void {
    // Cierre genérico de modales
    document.querySelectorAll<HTMLButtonElement>("[data-close]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const id = btn.dataset.close;
        if (id) qs<HTMLDialogElement>(`#${id}`).close();
      });
    });

    this.kbdSubmitBtn.addEventListener("click", () => this.matrix.submitKeyboardSequence());
    this.kbdClearBtn.addEventListener("click", () => this.matrix.reset());

    this.practiceToggleBtn.addEventListener("click", () => {
      this.practiceMode = !this.practiceMode;
      this.practiceBar.hidden = !this.practiceMode;
      this.practiceToggleBtn.textContent = this.practiceMode
        ? "Terminar práctica"
        : "Practicar ritmo";
      this.updatePracticeBar(0);
      this.resetMatrixHint();
    });

    this.regImportBtn.addEventListener("click", () => this.importInput.click());
    this.quickModeBtn.addEventListener("click", () => this.enterAuthView("quick"));
    this.backUnlockBtn.addEventListener("click", () =>
      this.enterAuthView(this.vault.verifier ? "unlock" : "register")
    );
    this.authResetBtn.addEventListener("click", () => this.openResetDialog());

    this.lockBtn.addEventListener("click", () => this.lockSession("Bóveda bloqueada."));
    this.settingsBtn.addEventListener("click", () => this.openSettingsDialog());

    this.searchInput.addEventListener("input", () => {
      this.bumpSessionTimer();
      this.renderVaultList();
    });

    this.fabAdd.addEventListener("click", () => this.openAccountDialog(null));

    // Formulario de cuenta
    this.accountForm.addEventListener("submit", (ev) => {
      ev.preventDefault();
      this.saveAccountFromForm();
    });
    this.accRotateBtn.addEventListener("click", () => {
      if (!this.editingAccountId) return;
      const target = this.vault.accounts.find((a) => a.id === this.editingAccountId);
      if (!target) return;
      this.accountDialog.close();
      this.openRotateDialog(target);
    });

    // Barra inferior de copia
    this.copyBarReveal.addEventListener("click", () => this.toggleCopyReveal());
    this.copyBarUser.addEventListener("click", () => {
      if (this.copiedUser) {
        void this.copyTextRaw(this.copiedUser, "Usuario copiado.");
      }
    });
    this.copyBarClose.addEventListener("click", () => this.purgeCopyBar());

    // Asistente de rotación
    this.rotateCopyOld.addEventListener("click", () => {
      if (this.rotatingAccount) {
        void this.deriveAndCopy(this.rotatingAccount, this.rotatingAccount.version, "Clave actual copiada.");
      }
    });
    this.rotateCopyNew.addEventListener("click", () => {
      if (this.rotatingAccount) {
        void this.deriveAndCopy(
          this.rotatingAccount,
          this.rotatingAccount.version + 1,
          "Nueva clave copiada."
        );
      }
    });
    this.rotateConfirm.addEventListener("click", () => {
      if (!this.rotatingAccount) return;
      this.rotatingAccount.version += 1;
      this.rotatingAccount.actualizado = new Date().toISOString().slice(0, 10);
      this.markVaultDirty();
      this.renderVaultList();
      this.rotateDialog.close();
      this.showToast(`"${this.rotatingAccount.nombre}" actualizado a v${this.rotatingAccount.version}.`);
      this.rotatingAccount = null;
    });

    // Ajustes y respaldo
    this.exportBtn.addEventListener("click", () => this.exportBackup());
    this.importBtn.addEventListener("click", () => this.importInput.click());
    this.importInput.addEventListener("change", () => void this.handleImportFile());

    this.setTheme.addEventListener("change", () => {
      this.vault.settings.theme = this.setTheme.value === "light" ? "light" : "dark";
      this.applySettingsToUi();
      saveVault(this.vault);
      this.matrix.draw();
    });
    this.setNumpad.addEventListener("change", () => {
      this.vault.settings.numpad_layout = this.setNumpad.value === "numpad" ? "numpad" : "standard";
      this.matrix.setNumpadLayout(this.vault.settings.numpad_layout);
      saveVault(this.vault);
    });
    this.setSession.addEventListener("change", () => {
      this.vault.settings.session_timeout_sec = Number(this.setSession.value) || 120;
      saveVault(this.vault);
      if (this.session.isActive()) this.bumpSessionTimer();
    });
    this.setClipboard.addEventListener("change", () => {
      this.vault.settings.clipboard_timeout_sec = Number(this.setClipboard.value) || 45;
      saveVault(this.vault);
    });
    this.setKdf.addEventListener("change", () => {
      this.vault.settings.kdf_default = this.setKdf.value as KdfId;
      saveVault(this.vault);
    });

    this.openResetBtn.addEventListener("click", () => {
      this.settingsDialog.close();
      this.openResetDialog();
    });

    this.resetExportBtn.addEventListener("click", () => this.exportBackup());
    this.resetConfirmInput.addEventListener("input", () => {
      this.resetConfirmBtn.disabled =
        this.resetConfirmInput.value.trim().toUpperCase() !== "ELIMINAR";
    });
    this.resetConfirmBtn.addEventListener("click", () => {
      clearAllLocalData();
      this.vault = defaultVaultState();
      this.session.purge();
      this.purgeCopyBar();
      this.applySettingsToUi();
      this.resetDialog.close();
      this.enterAuthView("register");
      this.showToast("Aplicación restablecida.");
    });

    // Deshacer eliminación
    this.toastUndo.addEventListener("click", () => {
      if (!this.deletedBackup) return;
      const { account, index } = this.deletedBackup;
      this.vault.accounts.splice(index, 0, account);
      this.deletedBackup = null;
      this.markVaultDirty();
      this.renderVaultList();
      this.showToast(`"${account.nombre}" restaurado.`);
    });

    // Teclado rápido 1-9 / Enter / Escape en pantalla de matriz
    window.addEventListener("keydown", (ev) => {
      if (this.authView.hidden) return;
      const tag = (ev.target as HTMLElement | null)?.tagName;
      if (tag === "INPUT" || tag === "SELECT" || tag === "TEXTAREA") return;
      if (document.querySelector("dialog[open]")) return;

      if (ev.key >= "1" && ev.key <= "9") {
        ev.preventDefault();
        this.matrix.addNodeFromKeyboard(Number(ev.key));
      } else if (ev.key === "Enter" && this.matrix.hasActiveKeyboardSequence()) {
        ev.preventDefault();
        this.matrix.submitKeyboardSequence();
      } else if (ev.key === "Escape") {
        this.matrix.reset();
      }
    });

    // Gracia de 30s al cambiar de app en móvil (no corta el flujo de copiar/pegar)
    document.addEventListener("visibilitychange", () => {
      if (document.hidden) {
        if (this.session.isActive() && this.bgGraceTimerId === null) {
          this.bgGraceTimerId = window.setTimeout(() => {
            this.bgGraceTimerId = null;
            this.lockSession();
          }, this.vault.settings.background_grace_sec * 1000);
        }
      } else if (this.bgGraceTimerId !== null) {
        window.clearTimeout(this.bgGraceTimerId);
        this.bgGraceTimerId = null;
      }
    });

    window.addEventListener("pagehide", () => {
      this.session.purge();
      this.purgeCopyBar();
    });
  }

  private enterAuthView(mode: AuthMode): void {
    this.authMode = mode;
    this.regFirstCapture = null;
    this.practiceMode = false;
    this.practiceBar.hidden = true;
    this.practiceToggleBtn.textContent = "Practicar ritmo";

    this.authView.hidden = false;
    this.vaultView.hidden = true;
    this.sessionPill.hidden = true;
    this.lockBtn.hidden = true;

    this.quickFields.hidden = mode !== "quick";
    this.practiceToggleBtn.hidden = mode !== "register";
    this.regImportBtn.hidden = mode !== "register";
    this.quickModeBtn.hidden = mode !== "unlock";
    this.backUnlockBtn.hidden = mode !== "quick";
    this.authResetBtn.hidden = mode !== "unlock";

    if (mode === "register") {
      this.authTitle.textContent = "Crea tu patrón maestro";
      this.authSubtitle.textContent = "Tu dibujo y tu velocidad son tu llave. Nada secreto se guarda.";
    } else if (mode === "unlock") {
      this.authTitle.textContent = "Desbloquea Kassim";
      this.authSubtitle.textContent = "Traza tu patrón con tu ritmo habitual";
    } else {
      this.authTitle.textContent = "Derivación rápida";
      this.authSubtitle.textContent = "Genera una clave al vuelo sin guardar nada";
    }

    this.resetMatrixHint();
    this.matrix.resize();
  }

  private enterVaultView(): void {
    this.authView.hidden = true;
    this.vaultView.hidden = false;
    this.sessionPill.hidden = false;
    this.lockBtn.hidden = false;
    this.identiconText.textContent = `◆ ${this.session.getIdenticon()}`;
    this.bumpSessionTimer();
    this.renderVaultList();
  }

  private resetMatrixHint(): void {
    if (this.practiceMode) {
      this.matrixStatus.textContent = "Modo práctica: prueba la velocidad de tu trazo";
    } else if (this.authMode === "register" && this.regFirstCapture) {
      this.matrixStatus.textContent = "Paso 2 de 2: repite el mismo patrón y ritmo";
    } else if (this.authMode === "register") {
      this.matrixStatus.textContent = "Paso 1 de 2: traza al menos 3 nodos";
    } else {
      this.matrixStatus.textContent = "Traza al menos 3 nodos (o usa teclado 1–9 + Enter)";
    }
  }

  private updatePracticeBar(elapsedMs: number): void {
    const pct = Math.min(100, (elapsedMs / 8000) * 100);
    this.practiceFill.style.width = `${pct}%`;
    const bucket = elapsedMs === 0 ? null : rhythmFromDuration(elapsedMs, true);
    this.zoneR.classList.toggle("active", bucket === "R");
    this.zoneN.classList.toggle("active", bucket === "N");
    this.zoneL.classList.toggle("active", bucket === "L");
  }

  private async handleMatrixComplete(capture: PatternCapture): Promise<void> {
    if (this.isBusy) return;
    if (capture.pattern.length < 3) {
      this.showToast("Traza al menos 3 nodos.", true);
      return;
    }

    const rhythm = rhythmFromDuration(capture.durationMs, true);

    if (this.practiceMode) {
      const label = rhythm === "R" ? "Rápido (<3s)" : rhythm === "N" ? "Normal (3–6s)" : "Lento (>6s)";
      this.matrixStatus.textContent = `Práctica: ${(capture.durationMs / 1000).toFixed(1)}s → Ritmo ${label}`;
      return;
    }

    if (this.authMode === "register") {
      await this.handleRegisterStep(capture.pattern, rhythm);
    } else if (this.authMode === "unlock") {
      await this.handleUnlock(capture.pattern, rhythm, capture.durationMs);
    } else {
      await this.handleQuickDerive(capture.pattern, rhythm);
    }
  }

  private async handleRegisterStep(pattern: number[], rhythm: RhythmBucket): Promise<void> {
    if (!this.regFirstCapture) {
      this.regFirstCapture = { pattern, rhythm };
      this.resetMatrixHint();
      this.showToast("Paso 1 listo. Ahora repítelo con la misma velocidad.");
      return;
    }

    const pathOk = sameSequence(this.regFirstCapture.pattern, pattern);
    const rhythmOk = this.regFirstCapture.rhythm === rhythm;

    if (!pathOk || !rhythmOk) {
      this.regFirstCapture = null;
      this.resetMatrixHint();
      const reason = !pathOk
        ? "El dibujo no coincidió. Intenta desde el paso 1."
        : "El dibujo coincidió, pero el ritmo fue diferente. Intenta desde el paso 1.";
      this.showToast(reason, true);
      return;
    }

    this.isBusy = true;
    this.matrixStatus.textContent = "Asegurando verificador local (PBKDF2-600k)...";
    try {
      const verifier = await createLocalVerifier(pattern, rhythm);
      this.vault.verifier = verifier;
      saveVault(this.vault);
      this.session.open(pattern, rhythm, verifier.identicon);
      this.regFirstCapture = null;
      this.enterVaultView();
      this.showToast(`Patrón listo (Identicon ◆ ${verifier.identicon}).`);
    } catch (err) {
      this.regFirstCapture = null;
      this.resetMatrixHint();
      this.showToast(
        err instanceof Error ? err.message : "Error al crear el verificador local.",
        true
      );
    } finally {
      this.isBusy = false;
    }
  }

  private async handleUnlock(
    pattern: number[],
    rhythm: RhythmBucket,
    durationMs: number
  ): Promise<void> {
    if (!this.vault.verifier) {
      this.enterAuthView("register");
      return;
    }

    this.isBusy = true;
    this.matrixStatus.textContent = "Verificando...";
    try {
      const ok = await verifyLocalPattern(pattern, rhythm, this.vault.verifier);
      if (!ok) {
        this.resetMatrixHint();
        const msg = isBorderlineDuration(durationMs)
          ? "Trazo muy cerca del cambio de ritmo. Inténtalo de nuevo con calma."
          : "Patrón o ritmo incorrecto.";
        this.showToast(msg, true);
        return;
      }
      this.session.open(pattern, rhythm, this.vault.verifier.identicon);
      this.enterVaultView();
    } catch (err) {
      this.resetMatrixHint();
      this.showToast(
        err instanceof Error ? err.message : "Error al verificar el patrón.",
        true
      );
    } finally {
      this.isBusy = false;
    }
  }

  private async handleQuickDerive(pattern: number[], rhythm: RhythmBucket): Promise<void> {
    const service = this.quickService.value.trim().toLowerCase();
    if (!service) {
      this.showToast("Escribe el nombre del servicio primero.", true);
      this.quickService.focus();
      return;
    }

    this.isBusy = true;
    this.matrixStatus.textContent = "Derivando clave...";
    try {
      const result = await deriveCredential({
        pattern,
        rhythm,
        service,
        account: this.quickAccount.value,
        version: Math.max(1, parseInt(this.quickVersion.value, 10) || 1),
        profile: this.quickProfile.value as ProfileId,
        kdf: this.vault.settings.kdf_default,
      });
      await this.presentCopiedSecret(service, this.quickAccount.value.trim(), result.password);
      this.resetMatrixHint();
    } catch (err) {
      this.showToast(err instanceof Error ? err.message : "Error al derivar", true);
    } finally {
      this.isBusy = false;
    }
  }

  private bumpSessionTimer(): void {
    this.stopSessionTimer();
    this.sessionExpireAt = Date.now() + this.vault.settings.session_timeout_sec * 1000;
    const tick = (): void => {
      const rem = Math.max(0, Math.ceil((this.sessionExpireAt - Date.now()) / 1000));
      this.sessionTimerEl.textContent = formatMMSS(rem);
      if (rem <= 0) {
        this.lockSession("Sesión cerrada por inactividad.");
      }
    };
    tick();
    this.sessionTickId = window.setInterval(tick, 1000);
  }

  private stopSessionTimer(): void {
    if (this.sessionTickId !== null) {
      window.clearInterval(this.sessionTickId);
      this.sessionTickId = null;
    }
  }

  private lockSession(message?: string): void {
    this.stopSessionTimer();
    if (this.bgGraceTimerId !== null) {
      window.clearTimeout(this.bgGraceTimerId);
      this.bgGraceTimerId = null;
    }
    this.session.purge();
    this.purgeCopyBar();
    this.enterAuthView(this.vault.verifier ? "unlock" : "register");
    if (message) this.showToast(message);
  }

  private renderVaultList(): void {
    const query = this.searchInput.value.trim().toLowerCase();
    const filtered = this.vault.accounts.filter(
      (a) => !query || a.nombre.includes(query) || a.cuenta.includes(query)
    );

    this.vaultList.innerHTML = "";
    if (filtered.length === 0) {
      const empty = document.createElement("p");
      empty.className = "muted-center";
      empty.textContent = query
        ? "Sin resultados. Pulsa + para agregarla."
        : "Tu lista está vacía. Pulsa + para agregar tu primera cuenta.";
      this.vaultList.appendChild(empty);
      return;
    }

    for (const acc of filtered) {
      const row = document.createElement("div");
      row.className = "account-row";
      row.setAttribute("role", "listitem");

      const mainBtn = document.createElement("button");
      mainBtn.type = "button";
      mainBtn.className = "account-main";
      mainBtn.addEventListener("click", () => {
        this.bumpSessionTimer();
        void this.deriveAndCopy(acc, acc.version);
      });

      const avatar = document.createElement("div");
      avatar.className = "avatar";
      avatar.textContent = (acc.nombre[0] || "?").toUpperCase();

      const textBox = document.createElement("div");
      textBox.className = "account-text";

      const nameLine = document.createElement("div");
      nameLine.className = "account-name-line";

      const nameEl = document.createElement("span");
      nameEl.className = "account-name";
      nameEl.textContent = acc.nombre;
      nameLine.appendChild(nameEl);

      if (acc.version > 1) {
        const vTag = document.createElement("span");
        vTag.className = "pill-tag";
        vTag.textContent = `v${acc.version}`;
        nameLine.appendChild(vTag);
      }
      if (acc.perfil !== "safe_16") {
        const pTag = document.createElement("span");
        pTag.className = "pill-tag";
        pTag.textContent = acc.perfil.replace("safe_", "").replace("alnum_", "A");
        nameLine.appendChild(pTag);
      }

      const subEl = document.createElement("span");
      subEl.className = "account-sub";
      subEl.textContent = acc.cuenta || "Toca para copiar clave";

      textBox.append(nameLine, subEl);
      mainBtn.append(avatar, textBox);

      const actions = document.createElement("div");
      actions.className = "row-actions";

      const editBtn = document.createElement("button");
      editBtn.type = "button";
      editBtn.className = "mini-btn";
      editBtn.title = "Editar";
      editBtn.textContent = "✎";
      editBtn.addEventListener("click", () => this.openAccountDialog(acc));

      const delBtn = document.createElement("button");
      delBtn.type = "button";
      delBtn.className = "mini-btn danger";
      delBtn.title = "Eliminar";
      delBtn.textContent = "×";
      delBtn.addEventListener("click", () => this.deleteAccountWithUndo(acc));

      actions.append(editBtn, delBtn);
      row.append(mainBtn, actions);
      this.vaultList.appendChild(row);
    }
  }

  private async deriveAndCopy(
    acc: AccountMetadata,
    version: number,
    customToast?: string
  ): Promise<void> {
    if (!this.session.isActive()) {
      this.lockSession();
      return;
    }
    this.bumpSessionTimer();
    try {
      const result = await this.session.deriveForAccount({
        service: acc.nombre,
        account: acc.cuenta,
        version,
        profile: acc.perfil,
        kdf: this.vault.settings.kdf_default,
      });
      await this.presentCopiedSecret(
        `${acc.nombre}${version > 1 ? ` (v${version})` : ""}`,
        acc.cuenta,
        result.password,
        customToast
      );
    } catch (err) {
      this.showToast(err instanceof Error ? err.message : "Error al derivar", true);
    }
  }

  private async presentCopiedSecret(
    label: string,
    user: string,
    secret: string,
    customToast?: string
  ): Promise<void> {
    this.copiedSecret = secret;
    this.copiedUser = user || null;
    this.copyRevealed = false;

    this.copyBarService.textContent = label;
    this.copyBarUser.hidden = !this.copiedUser;
    this.renderCopyMask();
    this.copyBar.hidden = false;

    try {
      await navigator.clipboard.writeText(secret);
      this.showToast(customToast ?? `Clave de "${label}" copiada.`);
    } catch {
      this.showToast("Usa 'Ver' para copiar la contraseña.", true);
    }

    this.startCopyCountdown();
  }

  private renderCopyMask(): void {
    if (!this.copiedSecret) return;
    this.copyBarSecret.textContent = this.copyRevealed
      ? this.copiedSecret
      : "•".repeat(Math.min(this.copiedSecret.length, 16));
    this.copyBarReveal.textContent = this.copyRevealed ? "Ocultar" : "Ver";
  }

  private toggleCopyReveal(): void {
    this.copyRevealed = !this.copyRevealed;
    this.renderCopyMask();
    if (this.revealHideTimerId !== null) {
      window.clearTimeout(this.revealHideTimerId);
      this.revealHideTimerId = null;
    }
    if (this.copyRevealed) {
      this.revealHideTimerId = window.setTimeout(() => {
        this.copyRevealed = false;
        this.renderCopyMask();
      }, 8000);
    }
  }

  private startCopyCountdown(): void {
    if (this.copyTickId !== null) window.clearInterval(this.copyTickId);
    this.copyExpireAt = Date.now() + this.vault.settings.clipboard_timeout_sec * 1000;
    const tick = (): void => {
      const rem = Math.max(0, Math.ceil((this.copyExpireAt - Date.now()) / 1000));
      this.copyBarTimer.textContent = `${rem}s`;
      if (rem <= 0) {
        void navigator.clipboard.writeText("").catch(() => {});
        this.purgeCopyBar();
      }
    };
    tick();
    this.copyTickId = window.setInterval(tick, 1000);
  }

  private purgeCopyBar(): void {
    if (this.copyTickId !== null) {
      window.clearInterval(this.copyTickId);
      this.copyTickId = null;
    }
    if (this.revealHideTimerId !== null) {
      window.clearTimeout(this.revealHideTimerId);
      this.revealHideTimerId = null;
    }
    this.copiedSecret = null;
    this.copiedUser = null;
    this.copyRevealed = false;
    this.copyBarSecret.textContent = "";
    this.copyBar.hidden = true;
  }

  private openAccountDialog(acc: AccountMetadata | null): void {
    this.bumpSessionTimer();
    this.editingAccountId = acc ? acc.id : null;
    this.accountModalTitle.textContent = acc ? "Editar cuenta" : "Nueva cuenta";
    this.accService.value = acc ? acc.nombre : "";
    this.accUser.value = acc ? acc.cuenta : "";
    this.accProfile.value = acc ? acc.perfil : "safe_16";
    this.accVersion.value = String(acc ? acc.version : 1);
    this.accAdvanced.open = Boolean(acc && (acc.perfil !== "safe_16" || acc.version > 1));
    this.accRotateBtn.hidden = !acc;
    if (acc) {
      this.accRotateBtn.textContent = `Rotar contraseña (v${acc.version} → v${acc.version + 1})`;
    }
    this.accountDialog.showModal();
    this.accService.focus();
  }

  private saveAccountFromForm(): void {
    const nombre = this.accService.value.trim().toLowerCase();
    if (!nombre) return;
    const cuenta = this.accUser.value.trim().toLowerCase();
    const perfil = this.accProfile.value as ProfileId;
    const version = Math.max(1, parseInt(this.accVersion.value, 10) || 1);

    if (this.editingAccountId) {
      const target = this.vault.accounts.find((a) => a.id === this.editingAccountId);
      if (target) {
        target.nombre = nombre;
        target.cuenta = cuenta;
        target.perfil = perfil;
        target.version = version;
        target.actualizado = new Date().toISOString().slice(0, 10);
      }
      this.showToast(`"${nombre}" actualizado.`);
    } else {
      this.vault.accounts.unshift(createAccount({ nombre, cuenta, perfil, version }));
      this.showToast(`"${nombre}" agregado.`);
    }

    this.markVaultDirty();
    this.renderVaultList();
    this.accountDialog.close();
  }

  private deleteAccountWithUndo(acc: AccountMetadata): void {
    const idx = this.vault.accounts.findIndex((a) => a.id === acc.id);
    if (idx < 0) return;
    this.deletedBackup = { account: acc, index: idx };
    this.vault.accounts.splice(idx, 1);
    this.markVaultDirty();
    this.renderVaultList();
    this.showToast(`"${acc.nombre}" eliminado.`, false, true);
  }

  private openRotateDialog(acc: AccountMetadata): void {
    this.bumpSessionTimer();
    this.rotatingAccount = acc;
    const nextV = acc.version + 1;
    this.rotateTitle.textContent = `Rotar "${acc.nombre}" (v${acc.version} → v${nextV})`;
    this.rotateCopyOld.textContent = `1. Copiar clave actual (v${acc.version})`;
    this.rotateCopyNew.textContent = `2. Copiar clave nueva (v${nextV})`;
    this.rotateConfirm.textContent = `Confirmar cambio a v${nextV}`;
    this.rotateDialog.showModal();
  }

  private openSettingsDialog(): void {
    this.setTheme.value = this.vault.settings.theme;
    this.setNumpad.value = this.vault.settings.numpad_layout;
    this.setSession.value = String(this.vault.settings.session_timeout_sec);
    this.setClipboard.value = String(this.vault.settings.clipboard_timeout_sec);
    this.setKdf.value = this.vault.settings.kdf_default;

    const dirty = this.vault.backup.dirty_changes;
    this.backupStatus.textContent =
      dirty > 0
        ? `Tienes ${dirty} cambio(s) sin respaldar. Exporta tu JSON para llevarlos a otro dispositivo.`
        : "Tu catálogo está respaldado. Exporta o importa metadatos JSON entre dispositivos.";

    this.settingsDialog.showModal();
  }

  private openResetDialog(): void {
    this.resetConfirmInput.value = "";
    this.resetConfirmBtn.disabled = true;
    this.resetDialog.showModal();
  }

  private exportBackup(): void {
    const json = exportVaultJson(this.vault);
    const blob = new Blob([json], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `kassim-cuentas-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);

    this.vault.backup.dirty_changes = 0;
    this.vault.backup.last_exported_at = new Date().toISOString();
    saveVault(this.vault);
    this.updateDirtyDot();
    this.showToast("Metadatos exportados (sin secretos).");
  }

  private async handleImportFile(): Promise<void> {
    const file = this.importInput.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const { vault, importedCount } = mergeImportedVault(this.vault, text);
      this.vault = vault;
      saveVault(this.vault);
      this.applySettingsToUi();
      this.matrix.setNumpadLayout(this.vault.settings.numpad_layout);
      this.renderVaultList();
      this.showToast(`Se importaron ${importedCount} cuenta(s).`);
    } catch (err) {
      this.showToast(err instanceof Error ? err.message : "Error al importar JSON", true);
    } finally {
      this.importInput.value = "";
    }
  }

  private markVaultDirty(): void {
    this.vault.backup.dirty_changes += 1;
    saveVault(this.vault);
    this.updateDirtyDot();
  }

  private updateDirtyDot(): void {
    this.dirtyDot.hidden = this.vault.backup.dirty_changes === 0;
  }

  private applySettingsToUi(): void {
    document.documentElement.dataset.theme = this.vault.settings.theme;
    this.updateDirtyDot();
  }

  private async copyTextRaw(text: string, msg: string): Promise<void> {
    try {
      await navigator.clipboard.writeText(text);
      this.showToast(msg);
    } catch {
      this.showToast("No se pudo copiar al portapapeles.", true);
    }
  }

  private showToast(message: string, isError = false, withUndo = false): void {
    if (this.toastTimerId !== null) window.clearTimeout(this.toastTimerId);
    this.toastMsg.textContent = message;
    this.toastUndo.hidden = !withUndo;
    this.toastEl.className = `toast visible${isError ? " error" : ""}`;
    this.toastTimerId = window.setTimeout(() => {
      this.toastEl.classList.remove("visible");
      this.deletedBackup = null;
    }, withUndo ? 5000 : 3200);
  }

  private registerServiceWorker(): void {
    if ("serviceWorker" in navigator) {
      navigator.serviceWorker.register("./sw.js").catch(() => {});
    }
  }
}

window.addEventListener("DOMContentLoaded", () => {
  new KassimApp();
});
