/**
 * Matriz Cromática 3×3 en HTML5 Canvas — Física y animación fluida a 60 fps.
 * - Círculos cromáticos puros (sin números) con proporciones fieles a Flutter (~78px).
 * - Colisión por segmento + getCoalescedEvents() para trazos rápidos sin pérdida de nodos.
 * - Interpolación suave de camuflaje cromático (200 ms), escala elástica y cierre de 300 ms.
 */

export interface PatternCapture {
  pattern: number[];
  durationMs: number;
}

export interface MatrixCallbacks {
  onComplete: (capture: PatternCapture) => void;
  onProgress?: (nodeCount: number) => void;
  onRhythmPulse?: (tier: 1 | 2) => void;
  onElapsed?: (elapsedMs: number) => void;
}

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

interface RGB {
  r: number;
  g: number;
  b: number;
}

const RESEARCH_RGB: RGB[] = RESEARCH_COLORS.map((hex) => ({
  r: parseInt(hex.slice(1, 3), 16),
  g: parseInt(hex.slice(3, 5), 16),
  b: parseInt(hex.slice(5, 7), 16),
}));

const NUMPAD_KEY_TO_NODE: Record<number, number> = {
  7: 1, 8: 2, 9: 3,
  4: 4, 5: 5, 6: 6,
  1: 7, 2: 8, 3: 9,
};

interface Point {
  x: number;
  y: number;
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function lerpRgb(a: RGB, b: RGB, t: number): string {
  const r = Math.round(lerp(a.r, b.r, t));
  const g = Math.round(lerp(a.g, b.g, t));
  const bl = Math.round(lerp(a.b, b.b, t));
  return `rgb(${r}, ${g}, ${bl})`;
}

function distToSegment(p: Point, a: Point, b: Point): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const lenSq = dx * dx + dy * dy;
  if (lenSq === 0) return Math.hypot(p.x - a.x, p.y - a.y);
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / lenSq));
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

export class ChromaticMatrix {
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly callbacks: MatrixCallbacks;

  private cssSize = 340;
  private nodes: Point[] = [];
  private nodeRadius = 38;
  private hitRadius = 37;

  private sequence: number[] = [];
  private startTime = 0;
  private isDragging = false;
  private isHoldingEnd = false;
  private pointerPos: Point | null = null;
  private lastPointerPos: Point | null = null;
  private pulseTimers: number[] = [];
  private elapsedTimer: number | null = null;
  private endHoldTimer: number | null = null;
  private keyboardActive = false;
  private numpadLayout: "standard" | "numpad" = "standard";

  // Estado de animación suave (200ms como AnimatedContainer en Flutter)
  private camoProgress = 0;
  private camoTarget = 0;
  private lastActiveIdx = 0;
  private nodeScale: number[] = Array(9).fill(1);
  private nodeGlow: number[] = Array(9).fill(0);
  private rafId: number | null = null;
  private lastFrameTime = 0;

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

  public setNumpadLayout(layout: "standard" | "numpad"): void {
    this.numpadLayout = layout;
  }

  public resize(): void {
    const rect = this.canvas.getBoundingClientRect();
    const size = rect.width > 0 ? rect.width : 340;
    this.cssSize = size;
    const dpr = window.devicePixelRatio || 1;
    this.canvas.width = Math.round(size * dpr);
    this.canvas.height = Math.round(size * dpr);
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    // Proporciones estilizadas y equilibradas (~62px de diámetro con ~53px de espacio entre nodos)
    this.nodeRadius = size * 0.088;
    this.hitRadius = this.nodeRadius * 1.08;
    const pad = size * 0.175;
    const step = (size - pad * 2) / 2;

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
    this.isHoldingEnd = false;
    this.pointerPos = null;
    this.lastPointerPos = null;
    this.keyboardActive = false;
    this.camoTarget = 0;
    this.canvas.classList.remove("dragging");
    this.clearTimers();
    this.callbacks.onProgress?.(0);
    this.callbacks.onElapsed?.(0);
    this.ensureAnimating();
  }

  public submitKeyboardSequence(): void {
    if (this.sequence.length === 0) return;
    const durationMs = this.startTime ? Math.round(performance.now() - this.startTime) : 0;
    const captured = [...this.sequence];
    this.reset();
    this.callbacks.onComplete({ pattern: captured, durationMs });
  }

  public addNodeFromKeyboard(keyDigit1to9: number): void {
    if (keyDigit1to9 < 1 || keyDigit1to9 > 9) return;
    const canonicalNode =
      this.numpadLayout === "numpad" ? NUMPAD_KEY_TO_NODE[keyDigit1to9] : keyDigit1to9;
    this.keyboardActive = true;
    this.pushNode(canonicalNode);
  }

  public hasActiveKeyboardSequence(): boolean {
    return this.keyboardActive && this.sequence.length > 0;
  }

  private clearTimers(): void {
    for (const id of this.pulseTimers) {
      window.clearTimeout(id);
    }
    this.pulseTimers = [];
    if (this.elapsedTimer !== null) {
      window.clearInterval(this.elapsedTimer);
      this.elapsedTimer = null;
    }
    if (this.endHoldTimer !== null) {
      window.clearTimeout(this.endHoldTimer);
      this.endHoldTimer = null;
    }
  }

  private startRhythmTimers(): void {
    this.clearTimers();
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

    if (this.callbacks.onElapsed) {
      this.elapsedTimer = window.setInterval(() => {
        if (this.startTime > 0) {
          this.callbacks.onElapsed?.(Math.round(performance.now() - this.startTime));
        }
      }, 100);
    }
  }

  private pushNode(node1to9: number): void {
    if (this.isHoldingEnd) return;
    if (this.sequence.length > 0 && this.sequence[this.sequence.length - 1] === node1to9) {
      return;
    }
    if (this.sequence.length === 0) {
      this.startTime = performance.now();
      this.lastActiveIdx = node1to9 - 1;
      this.camoTarget = 1;
      this.startRhythmTimers();
    }
    this.sequence.push(node1to9);
    // Impulso elástico sutil al tocar el nodo
    this.nodeScale[node1to9 - 1] = 1.1;
    if (navigator.vibrate) navigator.vibrate(10);
    this.callbacks.onProgress?.(this.sequence.length);
    this.ensureAnimating();
  }

  private getPointerPoint(ev: PointerEvent): Point {
    const rect = this.canvas.getBoundingClientRect();
    return {
      x: ev.clientX - rect.left,
      y: ev.clientY - rect.top,
    };
  }

  private checkSegmentHits(from: Point, to: Point): void {
    // Recoge nodos tocados a lo largo del segmento ordenados por cercanía al origen
    const hits: Array<{ node: number; distAlong: number }> = [];
    for (let i = 0; i < this.nodes.length; i++) {
      const center = this.nodes[i];
      if (distToSegment(center, from, to) <= this.hitRadius) {
        const dFrom = Math.hypot(center.x - from.x, center.y - from.y);
        hits.push({ node: i + 1, distAlong: dFrom });
      }
    }
    hits.sort((a, b) => a.distAlong - b.distAlong);
    for (const h of hits) {
      this.pushNode(h.node);
    }
  }

  private bindEvents(): void {
    this.canvas.addEventListener("pointerdown", (ev) => {
      ev.preventDefault();
      this.canvas.setPointerCapture(ev.pointerId);
      this.reset();
      this.isDragging = true;
      this.canvas.classList.add("dragging");
      const pt = this.getPointerPoint(ev);
      this.pointerPos = pt;
      this.lastPointerPos = pt;
      this.checkSegmentHits(pt, pt);
      this.ensureAnimating();
    });

    this.canvas.addEventListener("pointermove", (ev) => {
      if (!this.isDragging) return;
      ev.preventDefault();
      const events = typeof ev.getCoalescedEvents === "function" ? ev.getCoalescedEvents() : [ev];
      const list = events.length > 0 ? events : [ev];
      for (const sample of list) {
        const pt = this.getPointerPoint(sample);
        const prev = this.lastPointerPos ?? pt;
        this.pointerPos = pt;
        this.checkSegmentHits(prev, pt);
        this.lastPointerPos = pt;
      }
      this.draw();
    });

    const finishDrag = (): void => {
      if (!this.isDragging) return;
      this.isDragging = false;
      this.pointerPos = null;
      this.lastPointerPos = null;
      this.canvas.classList.remove("dragging");

      if (this.sequence.length > 0) {
        const durationMs = Math.round(performance.now() - this.startTime);
        const captured = [...this.sequence];
        this.isHoldingEnd = true;
        this.draw();
        // Cierre visual de 300 ms idéntico a Flutter
        this.endHoldTimer = window.setTimeout(() => {
          this.reset();
          this.callbacks.onComplete({ pattern: captured, durationMs });
        }, 300);
      } else {
        this.reset();
      }
    };

    this.canvas.addEventListener("pointerup", finishDrag);
    this.canvas.addEventListener("pointercancel", () => this.reset());
    window.addEventListener("resize", () => this.resize());
  }

  private ensureAnimating(): void {
    if (this.rafId !== null) return;
    this.lastFrameTime = performance.now();
    const step = (now: number): void => {
      const dt = Math.min(0.05, (now - this.lastFrameTime) / 1000);
      this.lastFrameTime = now;
      const speed = dt / 0.18; // ~180-200ms de transición suave

      let needsMore = false;

      if (Math.abs(this.camoProgress - this.camoTarget) > 0.005) {
        this.camoProgress += (this.camoTarget - this.camoProgress) * Math.min(1, speed * 2.2);
        needsMore = true;
      } else {
        this.camoProgress = this.camoTarget;
      }

      for (let i = 0; i < 9; i++) {
        const selected = this.sequence.includes(i + 1);
        const targetScale = selected ? 1.03 : 1.0;
        const targetGlow = selected ? 1 : 0;

        if (Math.abs(this.nodeScale[i] - targetScale) > 0.003) {
          this.nodeScale[i] += (targetScale - this.nodeScale[i]) * Math.min(1, speed * 2.6);
          needsMore = true;
        } else {
          this.nodeScale[i] = targetScale;
        }

        if (Math.abs(this.nodeGlow[i] - targetGlow) > 0.005) {
          this.nodeGlow[i] += (targetGlow - this.nodeGlow[i]) * Math.min(1, speed * 2.4);
          needsMore = true;
        } else {
          this.nodeGlow[i] = targetGlow;
        }
      }

      this.draw();
      if (needsMore) {
        this.rafId = window.requestAnimationFrame(step);
      } else {
        this.rafId = null;
      }
    };
    this.rafId = window.requestAnimationFrame(step);
  }

  public draw(): void {
    const size = this.cssSize;
    const ctx = this.ctx;
    ctx.clearRect(0, 0, size, size);

    const isLight = document.documentElement.dataset.theme === "light";
    const activeRgb = RESEARCH_RGB[this.lastActiveIdx];
    const activeHex = RESEARCH_COLORS[this.lastActiveIdx];

    // Trazo entre nodos (grosor 15px, opacidad 0.14 fiel a Flutter)
    if (this.sequence.length >= 2) {
      ctx.save();
      ctx.strokeStyle = activeHex;
      ctx.globalAlpha = 0.14;
      ctx.lineWidth = 15;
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

    // Línea de arrastre sutil (6px como en Flutter)
    if (this.isDragging && this.sequence.length > 0 && this.pointerPos) {
      const last = this.nodes[this.sequence[this.sequence.length - 1] - 1];
      ctx.save();
      ctx.strokeStyle = isLight ? "rgba(0,0,0,0.08)" : "rgba(255,255,255,0.12)";
      ctx.lineWidth = 6;
      ctx.lineCap = "round";
      ctx.beginPath();
      ctx.moveTo(last.x, last.y);
      ctx.lineTo(this.pointerPos.x, this.pointerPos.y);
      ctx.stroke();
      ctx.restore();
    }

    // 9 nodos cromáticos puros (sin números)
    for (let i = 0; i < this.nodes.length; i++) {
      const pt = this.nodes[i];
      const glow = this.nodeGlow[i];
      const radius = this.nodeRadius * this.nodeScale[i];
      const fill = lerpRgb(RESEARCH_RGB[i], activeRgb, this.camoProgress);

      ctx.save();
      if (glow > 0.01) {
        ctx.shadowColor = activeHex;
        ctx.shadowBlur = 18 * glow;
      }

      ctx.beginPath();
      ctx.arc(pt.x, pt.y, radius, 0, Math.PI * 2);
      ctx.fillStyle = fill;
      ctx.fill();

      ctx.shadowBlur = 0;
      ctx.lineWidth = lerp(1.5, 4.0, glow);
      if (glow > 0.05) {
        ctx.strokeStyle = isLight
          ? `rgba(26, 26, 32, ${lerp(0.1, 0.95, glow)})`
          : `rgba(255, 255, 255, ${lerp(0.14, 0.95, glow)})`;
      } else {
        ctx.strokeStyle = isLight ? "rgba(0,0,0,0.1)" : "rgba(255,255,255,0.14)";
      }
      ctx.stroke();
      ctx.restore();
    }
  }
}
