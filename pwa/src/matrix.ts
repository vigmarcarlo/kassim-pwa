/**
 * Matriz Cromática 3×3 en HTML5 Canvas.
 * Soporta gestos táctiles, arrastre con ratón y entrada rápida por teclado numérico (1-9).
 * Implementa camuflaje cromático al primer toque y pulso discreto de ritmo (3s / 6s).
 */

export interface PatternCapture {
  pattern: number[];
  durationMs: number;
}

export interface MatrixCallbacks {
  onComplete: (capture: PatternCapture) => void;
  onProgress?: (nodeCount: number) => void;
  onRhythmPulse?: (tier: 1 | 2) => void;
}

// Paleta cromática original de la tesis Kassim
export const RESEARCH_COLORS = [
  "#F44336", // 1: Rojo
  "#FF9800", // 2: Naranja
  "#FFEB3B", // 3: Amarillo
  "#4CAF50", // 4: Verde
  "#00BCD4", // 5: Cian
  "#2196F3", // 6: Azul
  "#9C27B0", // 7: Púrpura
  "#E91E63", // 8: Magenta
  "#9E9E9E", // 9: Gris
] as const;

interface Point {
  x: number;
  y: number;
}

export class ChromaticMatrix {
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly callbacks: MatrixCallbacks;

  private nodes: Point[] = [];
  private nodeRadius = 26;
  private hitRadius = 38;
  private sequence: number[] = [];
  private startTime = 0;
  private isDragging = false;
  private pointerPos: Point | null = null;
  private pulseTimers: number[] = [];
  private keyboardActive = false;

  constructor(canvas: HTMLCanvasElement, callbacks: MatrixCallbacks) {
    this.canvas = canvas;
    const ctx = canvas.getContext("2d");
    if (!ctx) {
      throw new Error("No se pudo inicializar el contexto 2D de Canvas.");
    }
    this.ctx = ctx;
    this.callbacks = callbacks;

    this.resize();
    this.bindEvents();
    this.draw();
  }

  public resize(): void {
    const rect = this.canvas.getBoundingClientRect();
    const size = Math.max(240, Math.min(rect.width || 320, 380));
    const dpr = window.devicePixelRatio || 1;
    this.canvas.width = Math.round(size * dpr);
    this.canvas.height = Math.round(size * dpr);
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const pad = size * 0.17;
    const step = (size - pad * 2) / 2;
    this.nodeRadius = Math.max(20, Math.min(28, size * 0.08));
    this.hitRadius = Math.max(38, this.nodeRadius * 1.45);

    this.nodes = [];
    for (let row = 0; row < 3; row++) {
      for (let col = 0; col < 3; col++) {
        this.nodes.push({ x: pad + col * step, y: pad + row * step });
      }
    }
    this.draw();
  }

  public reset(): void {
    this.sequence = [];
    this.startTime = 0;
    this.isDragging = false;
    this.pointerPos = null;
    this.keyboardActive = false;
    this.clearPulseTimers();
    this.callbacks.onProgress?.(0);
    this.draw();
  }

  public submitKeyboardSequence(): void {
    if (this.sequence.length === 0) return;
    const durationMs = this.startTime ? Math.round(performance.now() - this.startTime) : 0;
    const captured = [...this.sequence];
    this.reset();
    this.callbacks.onComplete({ pattern: captured, durationMs });
  }

  public addNodeFromKeyboard(nodeIndex1to9: number): void {
    if (nodeIndex1to9 < 1 || nodeIndex1to9 > 9) return;
    this.keyboardActive = true;
    this.pushNode(nodeIndex1to9);
  }

  public hasActiveKeyboardSequence(): boolean {
    return this.keyboardActive && this.sequence.length > 0;
  }

  private clearPulseTimers(): void {
    for (const id of this.pulseTimers) {
      window.clearTimeout(id);
    }
    this.pulseTimers = [];
  }

  private startRhythmTimers(): void {
    this.clearPulseTimers();
    const t1 = window.setTimeout(() => {
      if (this.sequence.length > 0) {
        if (navigator.vibrate) navigator.vibrate(18);
        this.callbacks.onRhythmPulse?.(1);
      }
    }, 3000);
    const t2 = window.setTimeout(() => {
      if (this.sequence.length > 0) {
        if (navigator.vibrate) navigator.vibrate([18, 40, 18]);
        this.callbacks.onRhythmPulse?.(2);
      }
    }, 6000);
    this.pulseTimers.push(t1, t2);
  }

  private pushNode(node1to9: number): void {
    if (this.sequence.length > 0 && this.sequence[this.sequence.length - 1] === node1to9) {
      return;
    }
    if (this.sequence.length === 0) {
      this.startTime = performance.now();
      this.startRhythmTimers();
    }
    this.sequence.push(node1to9);
    if (navigator.vibrate) navigator.vibrate(10);
    this.callbacks.onProgress?.(this.sequence.length);
    this.draw();
  }

  private getPointerPoint(ev: PointerEvent): Point {
    const rect = this.canvas.getBoundingClientRect();
    return {
      x: ev.clientX - rect.left,
      y: ev.clientY - rect.top,
    };
  }

  private hitTest(pt: Point): number | null {
    for (let i = 0; i < this.nodes.length; i++) {
      const dx = pt.x - this.nodes[i].x;
      const dy = pt.y - this.nodes[i].y;
      if (Math.hypot(dx, dy) <= this.hitRadius) {
        return i + 1;
      }
    }
    return null;
  }

  private bindEvents(): void {
    this.canvas.addEventListener("pointerdown", (ev) => {
      ev.preventDefault();
      this.canvas.setPointerCapture(ev.pointerId);
      this.reset();
      this.isDragging = true;
      const pt = this.getPointerPoint(ev);
      this.pointerPos = pt;
      const hit = this.hitTest(pt);
      if (hit !== null) {
        this.pushNode(hit);
      } else {
        this.draw();
      }
    });

    this.canvas.addEventListener("pointermove", (ev) => {
      if (!this.isDragging) return;
      ev.preventDefault();
      const pt = this.getPointerPoint(ev);
      this.pointerPos = pt;
      const hit = this.hitTest(pt);
      if (hit !== null) {
        this.pushNode(hit);
      } else {
        this.draw();
      }
    });

    const finishDrag = (): void => {
      if (!this.isDragging) return;
      this.isDragging = false;
      this.pointerPos = null;
      if (this.sequence.length > 0) {
        const durationMs = Math.round(performance.now() - this.startTime);
        const captured = [...this.sequence];
        this.draw();
        window.setTimeout(() => {
          this.reset();
          this.callbacks.onComplete({ pattern: captured, durationMs });
        }, 160);
      } else {
        this.reset();
      }
    };

    this.canvas.addEventListener("pointerup", finishDrag);
    this.canvas.addEventListener("pointercancel", () => this.reset());
    window.addEventListener("resize", () => this.resize());
  }

  public draw(): void {
    const rect = this.canvas.getBoundingClientRect();
    const size = Math.max(240, Math.min(rect.width || 320, 380));
    const ctx = this.ctx;
    ctx.clearRect(0, 0, size, size);

    const isLight = document.documentElement.dataset.theme === "light";
    const activeColor =
      this.sequence.length > 0 ? RESEARCH_COLORS[this.sequence[0] - 1] : null;

    // Trazo sutil entre nodos (baja opacidad para resistir observación lateral)
    if (this.sequence.length >= 2) {
      ctx.save();
      ctx.strokeStyle = activeColor ?? "#E2B85C";
      ctx.globalAlpha = 0.22;
      ctx.lineWidth = 12;
      ctx.lineCap = "round";
      ctx.lineJoin = "round";
      ctx.beginPath();
      for (let i = 0; i < this.sequence.length; i++) {
        const p = this.nodes[this.sequence[i] - 1];
        if (i === 0) ctx.moveTo(p.x, p.y);
        else ctx.lineTo(p.x, p.y);
      }
      ctx.stroke();
      ctx.restore();
    }

    // Línea de arrastre actual
    if (this.isDragging && this.sequence.length > 0 && this.pointerPos) {
      const last = this.nodes[this.sequence[this.sequence.length - 1] - 1];
      ctx.save();
      ctx.strokeStyle = isLight ? "rgba(0,0,0,0.12)" : "rgba(255,255,255,0.14)";
      ctx.lineWidth = 5;
      ctx.lineCap = "round";
      ctx.beginPath();
      ctx.moveTo(last.x, last.y);
      ctx.lineTo(this.pointerPos.x, this.pointerPos.y);
      ctx.stroke();
      ctx.restore();
    }

    // Nodos 1..9
    for (let i = 0; i < this.nodes.length; i++) {
      const nodeNum = i + 1;
      const pt = this.nodes[i];
      const isSelected = this.sequence.includes(nodeNum);
      const fill = activeColor ?? RESEARCH_COLORS[i];

      ctx.save();
      if (isSelected) {
        ctx.shadowColor = fill;
        ctx.shadowBlur = 18;
      }
      ctx.beginPath();
      ctx.arc(pt.x, pt.y, this.nodeRadius, 0, Math.PI * 2);
      ctx.fillStyle = fill;
      ctx.fill();

      ctx.lineWidth = isSelected ? 3.5 : 1.5;
      ctx.strokeStyle = isSelected
        ? isLight
          ? "#1E1E24"
          : "#FFFFFF"
        : isLight
          ? "rgba(0,0,0,0.12)"
          : "rgba(255,255,255,0.16)";
      ctx.stroke();

      // Número sutil para referencia de teclado numérico (1-9) cuando no hay trazo activo
      if (!activeColor) {
        ctx.shadowBlur = 0;
        ctx.fillStyle = "rgba(0,0,0,0.45)";
        ctx.font = "600 11px system-ui, -apple-system, sans-serif";
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText(String(nodeNum), pt.x, pt.y);
      }
      ctx.restore();
    }
  }
}
