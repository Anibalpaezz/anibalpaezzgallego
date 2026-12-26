/**
 * Seasonal interactive snowfall.
 *
 * Runs automatically during the Christmas season (Dec 1 – Jan 6, Europe/Madrid)
 * and can be tested any time of the year with `?snow=1` (or disabled with
 * `?snow=0`). It is also disabled while `prefers-reduced-motion: reduce` is set.
 *
 * What it does:
 *  - Draws a sparse layer of small, slow, low-opacity flakes on a fixed canvas.
 *  - Lets flakes settle on the top edge of any element marked with `[data-snow]`
 *    (optional numeric value caps the snow height in px, e.g. `data-snow="8"`).
 *  - Moving the pointer pushes flakes and shoves settled snow aside.
 *  - Dragging across a snow cap (or an existing snowball) picks up snow into a
 *    snowball that grows as it rolls, can be thrown, bounces, melts away, and
 *    bursts on a hard landing.
 *  - Respects light/dark themes (bluish flakes on light backgrounds) and pauses
 *    when the tab is hidden.
 */
import { isChristmasSeason } from "@/lib/christmas";

const PREF_KEY = "snow_enabled";
const CELL = 4;
const MAX_BALL_R = 22;
const MAX_BALLS = 6;
const MAX_CRUMBS = 140;
const TAU = Math.PI * 2;

interface SnowSurface {
  el: HTMLElement;
  x: number;
  y: number;
  w: number;
  h: number;
  radius: number;
  left: number;
  right: number;
  cellW: number;
  cols: Float32Array;
  maxCap: number;
  visible: boolean;
}

interface Flake {
  x: number;
  y: number;
  size: number;
  vy: number;
  phase: number;
  swayAmp: number;
  swayFreq: number;
  alpha: number;
}

interface Crumb {
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  life: number;
  maxLife: number;
}

interface Snowball {
  x: number;
  y: number;
  vx: number;
  vy: number;
  r: number;
  held: boolean;
  restingOn: SnowSurface | null;
  meltAt: number | null;
}

interface Snowplow {
  surface: SnowSurface;
  x: number;
  speed: number;
}

interface PointerState {
  x: number;
  y: number;
  vx: number;
  vy: number;
  active: boolean;
  down: boolean;
  id: number;
  lastMove: number;
}

function clamp(value: number, min: number, max: number): number {
  return value < min ? min : value > max ? max : value;
}

function readSnowQuery(): boolean | null {
  try {
    const raw = new URLSearchParams(window.location.search).get("snow");
    if (raw === "1" || raw === "on" || raw === "true") return true;
    if (raw === "0" || raw === "off" || raw === "false") return false;
  } catch {
    // ignore
  }
  return null;
}

function readSnowPref(): boolean {
  try {
    return window.localStorage.getItem(PREF_KEY) !== "0";
  } catch {
    return true;
  }
}

function writeSnowPref(enabled: boolean): void {
  try {
    window.localStorage.setItem(PREF_KEY, enabled ? "1" : "0");
  } catch {
    // storage unavailable
  }
}

export function initSnow(): void {
  if (typeof window === "undefined" || typeof document === "undefined") return;

  const queryPref = readSnowQuery();
  const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
  const inSeason = isChristmasSeason();

  let desired = queryPref !== null ? queryPref : inSeason && readSnowPref();
  let active = false;
  let controller: SnowController | null = null;

  const toggleAllowed = () =>
    (inSeason || queryPref === true) && !reduceMotion.matches;

  const updateButtons = () => {
    document
      .querySelectorAll<HTMLButtonElement>("[data-snow-toggle]")
      .forEach((btn) => {
        btn.hidden = !toggleAllowed();
        btn.setAttribute("aria-pressed", String(active));
        btn.classList.toggle("opacity-50", !active);
      });
    document.documentElement.dataset.snowfall = active ? "on" : "off";
  };

  const sync = () => {
    active = desired && !reduceMotion.matches;
    if (active && !controller) controller = new SnowController();
    else if (!active && controller) {
      controller.stop();
      controller = null;
    }
    updateButtons();
  };

  document.addEventListener("click", (event) => {
    const target = event.target as Element | null;
    const btn = target?.closest?.<HTMLElement>("[data-snow-toggle]");
    if (!btn) return;
    event.preventDefault();
    if (reduceMotion.matches) return;
    desired = !active;
    writeSnowPref(desired);
    sync();
  });

  if (typeof reduceMotion.addEventListener === "function") {
    reduceMotion.addEventListener("change", sync);
  }

  sync();
}

class SnowController {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private root: HTMLElement;
  private width = 1;
  private height = 1;
  private raf = 0;
  private lastFrame = 0;
  private elapsed = 0;
  private frame = 0;
  private lastScan = -Infinity;
  private stopped = false;

  private surfaces = new Map<HTMLElement, SnowSurface>();
  private flakes: Flake[] = [];
  private crumbs: Crumb[] = [];
  private balls: Snowball[] = [];
  private heldBall: Snowball | null = null;
  private plow: Snowplow | null = null;
  private plowQueue: SnowSurface[] = [];
  private plowPressure = 0;
  private plowCooldown = 5;
  private pointer: PointerState = {
    x: -9999,
    y: -9999,
    vx: 0,
    vy: 0,
    active: false,
    down: false,
    id: -1,
    lastMove: 0,
  };
  private cursorHint = "";

  private onResize = () => this.resize();
  private onVisibility = () => {
    if (this.stopped) return;
    if (document.hidden) {
      cancelAnimationFrame(this.raf);
      this.raf = 0;
    } else if (!this.raf) {
      this.lastFrame = 0;
      this.raf = requestAnimationFrame(this.loop);
    }
  };
  private onPointerMove = (event: PointerEvent) =>
    this.handlePointerMove(event);
  private onPointerDown = (event: PointerEvent) =>
    this.handlePointerDown(event);
  private onPointerUp = (event: PointerEvent) => this.handlePointerUp(event);
  private onPointerLeave = () => {
    this.releaseHeldBall();
    this.pointer.active = false;
    this.pointer.vx = 0;
    this.pointer.vy = 0;
    this.setCursorHint("");
  };
  private onDragStart = (event: DragEvent) => {
    // Don't let images/links start a native drag while rolling a snowball.
    if (this.heldBall || this.pointer.down) event.preventDefault();
  };
  private onBlur = () => {
    this.releaseHeldBall();
    this.pointer.active = false;
    this.pointer.vx = 0;
    this.pointer.vy = 0;
    this.setCursorHint("");
  };

  constructor() {
    this.root = document.documentElement;
    this.canvas = document.createElement("canvas");
    this.canvas.id = "snowfall-canvas";
    this.canvas.setAttribute("aria-hidden", "true");
    document.body.appendChild(this.canvas);

    const ctx = this.canvas.getContext("2d", { alpha: true });
    if (!ctx) {
      this.canvas.remove();
      this.ctx = null as unknown as CanvasRenderingContext2D;
      this.stopped = true;
      return;
    }
    this.ctx = ctx;

    this.resize();
    this.scanSurfaces();

    window.addEventListener("resize", this.onResize, { passive: true });
    document.addEventListener("visibilitychange", this.onVisibility);
    window.addEventListener("pointermove", this.onPointerMove, {
      passive: true,
    });
    window.addEventListener("pointerdown", this.onPointerDown, {
      passive: false,
    });
    window.addEventListener("pointerup", this.onPointerUp, { passive: true });
    window.addEventListener("pointercancel", this.onPointerUp, {
      passive: true,
    });
    window.addEventListener("dragstart", this.onDragStart, true);
    this.root.addEventListener("pointerleave", this.onPointerLeave, {
      passive: true,
    });
    window.addEventListener("blur", this.onBlur);

    this.raf = requestAnimationFrame(this.loop);
  }

  stop(): void {
    if (this.stopped) return;
    this.stopped = true;
    cancelAnimationFrame(this.raf);
    this.raf = 0;
    window.removeEventListener("resize", this.onResize);
    document.removeEventListener("visibilitychange", this.onVisibility);
    window.removeEventListener("pointermove", this.onPointerMove);
    window.removeEventListener("pointerdown", this.onPointerDown);
    window.removeEventListener("pointerup", this.onPointerUp);
    window.removeEventListener("pointercancel", this.onPointerUp);
    window.removeEventListener("dragstart", this.onDragStart, true);
    this.root.removeEventListener("pointerleave", this.onPointerLeave);
    window.removeEventListener("blur", this.onBlur);
    this.canvas.remove();
    delete this.root.dataset.snowCursor;
    this.surfaces.clear();
    this.flakes = [];
    this.crumbs = [];
    this.balls = [];
    this.plow = null;
    this.plowQueue = [];
  }

  // ── Canvas / surfaces ────────────────────────────────────────────────────

  private resize(): void {
    this.width = Math.max(1, window.innerWidth);
    this.height = Math.max(1, window.innerHeight);
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    this.canvas.width = Math.round(this.width * dpr);
    this.canvas.height = Math.round(this.height * dpr);
    this.canvas.style.width = `${this.width}px`;
    this.canvas.style.height = `${this.height}px`;
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    // Sparse, discreet snowfall: ~16 flakes on mobile, capped at ~64.
    const target = Math.round(
      clamp((this.width * this.height) / 24000, 16, 64),
    );
    while (this.flakes.length < target) this.flakes.push(this.makeFlake(true));
    if (this.flakes.length > target) this.flakes.length = target;
  }

  private makeFlake(initial: boolean): Flake {
    const flake: Flake = {
      x: 0,
      y: 0,
      size: 0,
      vy: 0,
      phase: 0,
      swayAmp: 0,
      swayFreq: 0,
      alpha: 0,
    };
    this.randomizeFlake(flake, initial);
    return flake;
  }

  private randomizeFlake(flake: Flake, initial: boolean): void {
    const depth = Math.random();
    flake.x = Math.random() * (this.width + 60) - 30; // may enter from off-screen
    flake.y = initial ? Math.random() * this.height : -8 - Math.random() * 30;
    flake.size = 0.8 + depth * 1.9;
    flake.vy = 16 + depth * 36;
    flake.phase = Math.random() * TAU;
    flake.swayAmp = 5 + depth * 13;
    flake.swayFreq = 0.5 + Math.random() * 0.8;
    flake.alpha = 0.2 + depth * 0.38;
  }

  private resetFlake(flake: Flake): void {
    this.randomizeFlake(flake, false);
  }

  private scanSurfaces(): void {
    const found = new Set<HTMLElement>();
    document.querySelectorAll<HTMLElement>("[data-snow]").forEach((el) => {
      found.add(el);
      if (!this.surfaces.has(el)) this.surfaces.set(el, this.makeSurface(el));
    });
    for (const [el, surface] of this.surfaces) {
      if (!found.has(el) || !el.isConnected) {
        this.surfaces.delete(el);
        for (const ball of this.balls) {
          if (ball.restingOn === surface) ball.restingOn = null;
        }
      }
    }
  }

  private makeSurface(el: HTMLElement): SnowSurface {
    const attr = el.dataset.snow;
    const custom = attr ? Number.parseFloat(attr) : Number.NaN;
    let radius = 0;
    try {
      radius = Number.parseFloat(getComputedStyle(el).borderTopLeftRadius) || 0;
    } catch {
      radius = 0;
    }
    return {
      el,
      x: 0,
      y: 0,
      w: 0,
      h: 0,
      radius,
      left: 0,
      right: 0,
      cellW: CELL,
      cols: new Float32Array(0),
      maxCap: Number.isFinite(custom) && custom > 0 ? Math.min(custom, 24) : 10,
      visible: false,
    };
  }

  private updateSurfaceRects(): void {
    for (const s of this.surfaces.values()) {
      if (!s.el.isConnected) continue;
      const rect = s.el.getBoundingClientRect();
      s.x = rect.left;
      s.y = rect.top;
      s.w = rect.width;
      s.h = rect.height;

      const inset = Math.min(s.radius * 0.7, s.w * 0.25);
      s.left = rect.left + inset;
      s.right = rect.right - inset;
      const usable = s.right - s.left;
      const n = usable >= 24 ? Math.max(2, Math.round(usable / CELL)) : 0;
      if (n !== s.cols.length) {
        const next = new Float32Array(n);
        if (n > 0 && s.cols.length > 0) {
          for (let i = 0; i < n; i++) {
            const src = Math.min(
              s.cols.length - 1,
              Math.floor((i / n) * s.cols.length),
            );
            next[i] = s.cols[src];
          }
        }
        s.cols = next;
      }
      s.cellW = n > 0 ? usable / n : CELL;
      s.visible =
        n > 0 &&
        s.y > -s.maxCap - 2 &&
        s.y < this.height + 40 &&
        s.right > 0 &&
        s.left < this.width;
    }
  }

  private columnHeightAt(s: SnowSurface, x: number): number {
    const n = s.cols.length;
    if (n === 0) return 0;
    const pos = clamp((x - s.left) / s.cellW - 0.5, 0, n - 1);
    const i0 = Math.floor(pos);
    const i1 = Math.min(n - 1, i0 + 1);
    const t = pos - i0;
    return s.cols[i0] * (1 - t) + s.cols[i1] * t;
  }

  private addSnow(s: SnowSurface, x: number, amount: number): void {
    const n = s.cols.length;
    if (n === 0) return;
    const c = Math.round((x - s.left) / s.cellW - 0.5);
    const spread: Array<[number, number]> = [
      [-2, 0.08],
      [-1, 0.2],
      [0, 0.44],
      [1, 0.2],
      [2, 0.08],
    ];
    for (const [offset, weight] of spread) {
      const i = c + offset;
      if (i < 0 || i >= n) continue;
      s.cols[i] = Math.min(s.maxCap, s.cols[i] + amount * weight);
    }
  }

  private smoothSurface(s: SnowSurface): void {
    const n = s.cols.length;
    if (n < 3) return;
    const a = s.cols;
    for (let i = 1; i < n - 1; i++) {
      const avg = (a[i - 1] + a[i] + a[i + 1]) / 3;
      a[i] += (avg - a[i]) * 0.06;
    }
  }

  private findSurfaceSnowAt(x: number, y: number): SnowSurface | null {
    let best: SnowSurface | null = null;
    let bestHeight = 0.5;
    for (const s of this.surfaces.values()) {
      if (!s.visible || s.cols.length === 0) continue;
      if (x < s.left || x > s.right) continue;
      const h = this.columnHeightAt(s, x);
      if (h <= bestHeight) continue;
      const top = s.y - h;
      if (y < top - 10 || y > s.y + 4) continue;
      best = s;
      bestHeight = h;
    }
    return best;
  }

  // ── Pointer interaction ──────────────────────────────────────────────────

  private setCursorHint(value: string): void {
    if (this.cursorHint === value) return;
    this.cursorHint = value;
    if (value) this.root.dataset.snowCursor = value;
    else delete this.root.dataset.snowCursor;
  }

  private updateCursorHint(x: number, y: number): void {
    if (this.heldBall) {
      this.setCursorHint("grabbing");
      return;
    }
    for (const b of this.balls) {
      const dx = b.x - x;
      const dy = b.y - y;
      if (dx * dx + dy * dy <= (b.r + 5) * (b.r + 5)) {
        this.setCursorHint("grab");
        return;
      }
    }
    this.setCursorHint(this.findSurfaceSnowAt(x, y) ? "grab" : "");
  }

  private handlePointerMove(event: PointerEvent): void {
    const now = performance.now();
    const x = event.clientX;
    const y = event.clientY;
    if (!this.pointer.active) {
      this.pointer.x = x;
      this.pointer.y = y;
      this.pointer.lastMove = now;
      this.pointer.active = true;
      return;
    }
    let dtMs = now - this.pointer.lastMove;
    if (dtMs <= 0 || dtMs > 200) dtMs = 16;
    const dx = x - this.pointer.x;
    const dy = y - this.pointer.y;
    const vx = (dx / dtMs) * 1000;
    const vy = (dy / dtMs) * 1000;
    this.pointer.vx = this.pointer.vx * 0.45 + vx * 0.55;
    this.pointer.vy = this.pointer.vy * 0.45 + vy * 0.55;
    this.pointer.x = x;
    this.pointer.y = y;
    this.pointer.lastMove = now;

    if (this.heldBall) {
      this.heldBall.x = x;
      this.heldBall.y = y;
      this.heldBall.vx = this.pointer.vx;
      this.heldBall.vy = this.pointer.vy;
    } else if (event.pointerType !== "touch" && (dx !== 0 || dy !== 0)) {
      this.pushSnowUnderPointer(x, y, dx, dy);
    }
    if (event.pointerType !== "touch") this.updateCursorHint(x, y);
  }

  private handlePointerDown(event: PointerEvent): void {
    if (event.button !== 0 || event.pointerType === "touch") return;
    this.releaseHeldBall();
    const x = event.clientX;
    const y = event.clientY;
    this.pointer.x = x;
    this.pointer.y = y;
    this.pointer.lastMove = performance.now();
    this.pointer.active = true;

    // Pick up an existing snowball if the pointer is on it.
    for (let i = this.balls.length - 1; i >= 0; i--) {
      const b = this.balls[i];
      const dx = b.x - x;
      const dy = b.y - y;
      if (dx * dx + dy * dy > (b.r + 5) * (b.r + 5)) continue;
      event.preventDefault();
      b.held = true;
      b.restingOn = null;
      b.meltAt = null;
      b.vx = 0;
      b.vy = 0;
      this.heldBall = b;
      this.pointer.down = true;
      this.pointer.id = event.pointerId;
      this.setCursorHint("grabbing");
      return;
    }

    // Start rolling a fresh snowball on a snowy surface.
    const surface = this.findSurfaceSnowAt(x, y);
    if (!surface) return;
    const h = this.columnHeightAt(surface, x);
    if (h < 0.8) return;
    event.preventDefault();
    const ball = this.createBall(x, Math.min(y, surface.y - 2), 3.2);
    ball.held = true;
    this.heldBall = ball;
    this.pointer.down = true;
    this.pointer.id = event.pointerId;
    this.setCursorHint("grabbing");
  }

  private handlePointerUp(event: PointerEvent): void {
    if (!this.pointer.down || event.pointerId !== this.pointer.id) return;
    this.pointer.down = false;
    this.releaseHeldBall();
    if (event.pointerType !== "touch") {
      this.updateCursorHint(event.clientX, event.clientY);
    }
  }

  private releaseHeldBall(): void {
    const ball = this.heldBall;
    if (!ball) return;
    this.heldBall = null;
    this.pointer.down = false;
    ball.held = false;
    const stale = performance.now() - this.pointer.lastMove > 90;
    ball.vx = stale ? 0 : clamp(this.pointer.vx * 0.8, -950, 950);
    ball.vy = stale ? 0 : clamp(this.pointer.vy * 0.5, -650, 650);
    ball.meltAt = null;

    // If the ball was being held against a snow cap, set it down on top
    // instead of letting it fall through the surface behind the snow.
    if (ball.vy >= -80) {
      for (const s of this.surfaces.values()) {
        if (!s.visible || s.cols.length === 0) continue;
        if (ball.x < s.left || ball.x > s.right) continue;
        const top = s.y - this.columnHeightAt(s, ball.x);
        if (ball.y + ball.r < top - 2 || ball.y - ball.r > s.y + 4) {
          continue;
        }
        ball.y = top - ball.r;
        ball.vy = 0;
        ball.restingOn = s;
        ball.meltAt = this.elapsed + 9 + ball.r * 0.3;
        break;
      }
    }
  }

  private pushSnowUnderPointer(
    x: number,
    y: number,
    dx: number,
    dy: number,
  ): void {
    const distance = Math.hypot(dx, dy);
    if (distance < 0.4) return;
    for (const s of this.surfaces.values()) {
      if (!s.visible || s.cols.length === 0) continue;
      if (x < s.left || x > s.right) continue;
      const h = this.columnHeightAt(s, x);
      if (h < 0.5) continue;
      const top = s.y - h;
      if (y < top - 10 || y > s.y + 10) continue;
      const dir =
        Math.abs(dx) > 0.4 ? Math.sign(dx) : Math.random() < 0.5 ? -1 : 1;
      const strength = clamp(distance / 16, 0.08, 1);
      this.pushSnow(s, x, dir, strength);
      if (Math.random() < 0.25) {
        this.spawnCrumb(
          x,
          y,
          (Math.random() - 0.5) * 40 + dx * 4,
          -12 - Math.random() * 18,
          0.6 + Math.random() * 0.7,
          0.35 + Math.random() * 0.3,
        );
      }
    }
  }

  private pushSnow(
    s: SnowSurface,
    x: number,
    dir: number,
    strength: number,
  ): void {
    const n = s.cols.length;
    if (n < 3) return;
    const center = (x - s.left) / s.cellW - 0.5;
    const radius = 3; // cells pushed away from the pointer
    const i0 = Math.max(0, Math.floor(center - radius));
    const i1 = Math.min(n - 1, Math.ceil(center + radius));
    const shift = Math.max(1, Math.round(radius * 0.55)) * dir;
    const moves: Array<[number, number, number]> = [];
    for (let i = i0; i <= i1; i++) {
      const t = 1 - Math.abs((i - center) / radius);
      if (t <= 0) continue;
      const col = s.cols[i];
      if (col <= 0.02) continue;
      const move = col * Math.min(0.6, strength * 0.45 * t);
      s.cols[i] = col - move;
      const j = i + shift;
      if (j >= 0 && j < n) moves.push([j, move, i]);
      else if (move > 0.5) {
        this.spawnCrumb(
          s.left + (i + 0.5) * s.cellW,
          s.y - col,
          dir * (20 + Math.random() * 30),
          -8 - Math.random() * 16,
          0.7 + Math.random() * 0.6,
          0.4 + Math.random() * 0.25,
        );
      }
    }
    for (const [j, move] of moves) {
      s.cols[j] = Math.min(s.maxCap, s.cols[j] + move);
    }
  }

  // ── Snowballs / crumbs ───────────────────────────────────────────────────

  private createBall(x: number, y: number, r: number): Snowball {
    const ball: Snowball = {
      x,
      y,
      vx: 0,
      vy: 0,
      r,
      held: true,
      restingOn: null,
      meltAt: null,
    };
    this.balls.push(ball);
    while (this.balls.length > MAX_BALLS) {
      const idx = this.balls.findIndex((b) => b !== this.heldBall);
      if (idx < 0) break;
      this.balls.splice(idx, 1);
    }
    return ball;
  }

  private absorbSnow(ball: Snowball, dt: number, activity: number): void {
    if (ball.r >= MAX_BALL_R) return;
    for (const s of this.surfaces.values()) {
      if (!s.visible || s.cols.length === 0) continue;
      if (ball.x + ball.r < s.left || ball.x - ball.r > s.right) continue;
      const n = s.cols.length;
      const cellW = s.cellW;
      const i0 = clamp(
        Math.floor((ball.x - ball.r - s.left) / cellW),
        0,
        n - 1,
      );
      const i1 = clamp(
        Math.floor((ball.x + ball.r - s.left) / cellW),
        0,
        n - 1,
      );

      let near = false;
      for (let i = i0; i <= i1; i++) {
        const colH = s.cols[i];
        if (colH <= 0.05) continue;
        const colX = s.left + (i + 0.5) * cellW;
        if (Math.abs(colX - ball.x) > ball.r + cellW) continue;
        const capTop = s.y - colH;
        if (ball.y + ball.r < capTop - 3 || ball.y - ball.r > s.y + 4) {
          continue;
        }
        near = true;
        break;
      }
      if (!near) continue;

      const rate = 20 * dt * clamp(activity, 0.2, 2.4);
      let takenArea = 0;
      for (let i = i0; i <= i1; i++) {
        const colH = s.cols[i];
        if (colH <= 0.05) continue;
        const colX = s.left + (i + 0.5) * cellW;
        const dx = Math.abs(colX - ball.x);
        if (dx > ball.r + cellW * 0.5) continue;
        const capTop = s.y - colH;
        if (ball.y + ball.r < capTop - 3 || ball.y - ball.r > s.y + 4) {
          continue;
        }
        const falloff = 1 - Math.min(1, dx / (ball.r + cellW));
        const take = Math.min(colH, rate * (0.35 + falloff));
        s.cols[i] = colH - take;
        takenArea += take * cellW;
        if (Math.random() < 0.02 * activity) {
          this.spawnCrumb(
            colX,
            capTop,
            (Math.random() - 0.5) * 40,
            -10 - Math.random() * 20,
            0.6 + Math.random() * 0.7,
            0.4 + Math.random() * 0.3,
          );
        }
      }
      if (takenArea > 0) {
        const area = Math.PI * ball.r * ball.r + takenArea * 0.26;
        ball.r = Math.min(MAX_BALL_R, Math.sqrt(area / Math.PI));
      }
    }
  }

  private spawnCrumb(
    x: number,
    y: number,
    vx: number,
    vy: number,
    size: number,
    life: number,
  ): void {
    if (this.crumbs.length >= MAX_CRUMBS) this.crumbs.shift();
    this.crumbs.push({ x, y, vx, vy, size, life, maxLife: life });
  }

  private spawnBurst(x: number, y: number, count: number): void {
    for (let i = 0; i < count; i++) {
      const angle = Math.random() * TAU;
      const speed = 25 + Math.random() * 70;
      this.spawnCrumb(
        x,
        y,
        Math.cos(angle) * speed,
        -Math.abs(Math.sin(angle) * speed) - 15,
        0.7 + Math.random() * 0.9,
        0.45 + Math.random() * 0.35,
      );
    }
  }

  /** Break a snowball against a page border: chunks fly inwards and fall. */
  private shatterBall(ball: Snowball, wall: "left" | "right" | "top"): void {
    const count = 12 + Math.round(ball.r * 0.8);
    for (let i = 0; i < count; i++) {
      let vx = (Math.random() - 0.5) * 160;
      let vy = -Math.random() * 90;
      if (wall === "left") vx = 25 + Math.random() * 130;
      else if (wall === "right") vx = -25 - Math.random() * 130;
      else vy = 30 + Math.random() * 100;
      this.spawnCrumb(
        ball.x,
        ball.y,
        vx,
        vy,
        0.8 + Math.random() * 1.2,
        0.55 + Math.random() * 0.55,
      );
    }
  }

  private burstBall(ball: Snowball): void {
    const count = 14 + Math.round(ball.r * 0.6);
    for (let i = 0; i < count; i++) {
      const angle = Math.random() * TAU;
      const speed = 30 + Math.random() * 110;
      this.spawnCrumb(
        ball.x + Math.cos(angle) * ball.r * 0.6,
        ball.y + Math.sin(angle) * ball.r * 0.6,
        Math.cos(angle) * speed + ball.vx * 0.25,
        Math.sin(angle) * speed - 20,
        0.8 + Math.random() * 1.2,
        0.5 + Math.random() * 0.45,
      );
    }
  }

  // ── Simulation ───────────────────────────────────────────────────────────

  /**
   * Snow keeps building up slowly and constantly on every visible surface,
   * even when no flake happens to land on it.
   */
  private accumulateSnow(dt: number): void {
    for (const s of this.surfaces.values()) {
      if (!s.visible) continue;
      const n = s.cols.length;
      if (n === 0) continue;
      for (let i = 0; i < n; i++) {
        const col = s.cols[i];
        if (col >= s.maxCap) continue;
        // Slightly uneven drift so caps keep a soft, natural shape.
        const gain = dt * (0.22 + Math.random() * 0.3);
        s.cols[i] = Math.min(s.maxCap, col + gain);
      }
    }
  }

  private updateFlakes(dt: number): void {
    const wind = Math.sin(this.elapsed * 0.0002) * 5;
    const pointer = this.pointer;
    for (let idx = 0; idx < this.flakes.length; idx++) {
      const f = this.flakes[idx];
      const prevBottom = f.y + f.size;
      f.phase += f.swayFreq * dt;
      let vx = wind + Math.sin(f.phase) * f.swayAmp;
      let vy = f.vy;

      if (pointer.active) {
        const dx = f.x - pointer.x;
        const dy = f.y - pointer.y;
        const d2 = dx * dx + dy * dy;
        const radius = 68;
        if (d2 < radius * radius && d2 > 0.01) {
          const d = Math.sqrt(d2);
          const k = 1 - d / radius;
          vx += (dx / d) * k * 55 + pointer.vx * k * 0.22;
          vy += (dy / d) * k * 25 + pointer.vy * k * 0.12;
        }
      }

      f.x += vx * dt;
      f.y += vy * dt;

      // Falling flakes stick to snowballs.
      let consumed = false;
      for (const ball of this.balls) {
        const dx = f.x - ball.x;
        const dy = f.y - ball.y;
        const rr = ball.r + f.size;
        if (dx * dx + dy * dy <= rr * rr) {
          if (ball.r < MAX_BALL_R) {
            const area = Math.PI * ball.r * ball.r + f.size * f.size * 1.1;
            ball.r = Math.min(MAX_BALL_R, Math.sqrt(area / Math.PI));
          }
          consumed = true;
          break;
        }
      }
      if (consumed) {
        this.resetFlake(f);
        continue;
      }

      const bottom = f.y + f.size;
      if (bottom > prevBottom) {
        let landed = false;
        for (const s of this.surfaces.values()) {
          if (!s.visible || s.y < -1 || s.y > this.height) continue;
          if (s.cols.length === 0 || f.x < s.left || f.x > s.right) continue;
          const top = s.y - this.columnHeightAt(s, f.x);
          if (prevBottom > top + 1.5 || bottom < top) continue;
          this.addSnow(s, f.x, 3.6 + Math.random() * 2.8);
          if (f.size > 1.4 && Math.random() < 0.4) {
            this.spawnCrumb(
              f.x,
              top,
              (Math.random() - 0.5) * 20,
              -12 - Math.random() * 12,
              0.7 + Math.random() * 0.6,
              0.35 + Math.random() * 0.25,
            );
          }
          this.resetFlake(f);
          landed = true;
          break;
        }
        if (landed) continue;
      }

      if (
        f.y - f.size > this.height + 8 ||
        f.x < -30 ||
        f.x > this.width + 30
      ) {
        this.resetFlake(f);
      }
    }
  }

  /** Snowplow: clear snow caps when too much snow has piled up. */
  private updatePlow(dt: number): void {
    if (this.plowCooldown > 0)
      this.plowCooldown = Math.max(0, this.plowCooldown - dt);

    if (!this.plow) {
      let mass = 0;
      let capacity = 0;
      for (const s of this.surfaces.values()) {
        if (!s.visible || s.cols.length === 0) continue;
        const n = s.cols.length;
        capacity += n * s.maxCap;
        for (let i = 0; i < n; i++) mass += s.cols[i];
      }
      const ratio = capacity > 0 ? mass / capacity : 0;
      if (ratio > 0.68) this.plowPressure += dt;
      else this.plowPressure = Math.max(0, this.plowPressure - dt * 0.5);

      if (this.plowPressure > 1.2 && this.plowCooldown === 0) this.startPlow();
      return;
    }

    const p = this.plow;
    const s = p.surface;
    if (!s.el.isConnected || !s.visible || s.cols.length === 0) {
      this.advancePlow();
      return;
    }

    p.x += p.speed * dt;
    this.plowClear(s, p.x);
    if (p.x > s.right + 30) this.advancePlow();
  }

  private startPlow(): void {
    const queue: SnowSurface[] = [];
    for (const s of this.surfaces.values()) {
      if (!s.visible || s.cols.length === 0) continue;
      let total = 0;
      for (let i = 0; i < s.cols.length; i++) total += s.cols[i];
      if (total / s.cols.length > 0.8) queue.push(s);
    }
    if (queue.length === 0) return;
    queue.sort((a, b) => a.y - b.y || a.left - b.left);
    this.plowQueue = queue;
    this.plowPressure = 0;
    this.plowCooldown = 16;
    const first = this.plowQueue.shift();
    if (!first) return;
    this.plow = { surface: first, x: first.left - 30, speed: 190 };
  }

  private advancePlow(): void {
    let next = this.plowQueue.shift();
    while (
      next &&
      (!next.el.isConnected || !next.visible || next.cols.length === 0)
    ) {
      next = this.plowQueue.shift();
    }
    if (next) this.plow = { surface: next, x: next.left - 30, speed: 190 };
    else {
      this.plow = null;
      this.plowQueue = [];
      this.plowCooldown = 16;
      this.plowPressure = 0;
    }
  }

  private plowClear(s: SnowSurface, frontX: number): void {
    const n = s.cols.length;
    for (let i = 0; i < n; i++) {
      const cx = s.left + (i + 0.5) * s.cellW;
      if (cx > frontX - 4) break;
      const col = s.cols[i];
      if (col <= 0.03) continue;
      s.cols[i] = 0;
      if (Math.random() < 0.45) {
        this.spawnCrumb(
          cx,
          s.y - col * 0.6,
          15 + Math.random() * 55,
          -18 - Math.random() * 32,
          0.7 + Math.random() * 0.8,
          0.5 + Math.random() * 0.4,
        );
      }
    }
  }

  private updateBalls(dt: number): void {
    const pointerSpeed = Math.hypot(this.pointer.vx, this.pointer.vy);
    for (let i = this.balls.length - 1; i >= 0; i--) {
      const ball = this.balls[i];

      if (ball.held) {
        if (ball === this.heldBall) {
          ball.x = this.pointer.x;
          ball.y = this.pointer.y;
        }
        this.absorbSnow(ball, dt, clamp(pointerSpeed / 220, 0.35, 2.2));
        continue;
      }

      if (ball.restingOn) {
        const s = ball.restingOn;
        if (!s.el.isConnected || s.cols.length === 0) {
          ball.restingOn = null;
          continue;
        }
        if (s.y < -60 || s.y > this.height + 60) {
          this.balls.splice(i, 1);
          continue;
        }
        ball.x += ball.vx * dt;
        ball.vx *= Math.exp(-2.4 * dt);
        if (ball.x < s.left || ball.x > s.right) {
          ball.restingOn = null;
          ball.meltAt = null;
          ball.vy = 0;
          continue;
        }
        ball.y = s.y - this.columnHeightAt(s, ball.x) - ball.r;
        if (Math.abs(ball.vx) > 18) {
          this.absorbSnow(ball, dt, clamp(Math.abs(ball.vx) / 140, 0.2, 2));
        }
        if (ball.meltAt !== null && this.elapsed >= ball.meltAt) {
          ball.r -= 2.4 * dt;
          if (ball.r <= 1.2) this.balls.splice(i, 1);
        }
        continue;
      }

      // Free fall
      ball.vy += 1300 * dt;
      const prevBottom = ball.y + ball.r;
      ball.x += ball.vx * dt;
      ball.y += ball.vy * dt;
      let remove = false;

      if (ball.vy >= 0) {
        for (const s of this.surfaces.values()) {
          if (!s.visible || s.cols.length === 0) continue;
          if (ball.x < s.left || ball.x > s.right) continue;
          const top = s.y - this.columnHeightAt(s, ball.x);
          if (prevBottom > top + 0.5 || ball.y + ball.r < top) continue;
          ball.y = top - ball.r;
          if (ball.vy > 720) {
            this.burstBall(ball);
            remove = true;
          } else if (ball.vy > 280) {
            ball.vy = -ball.vy * 0.22;
            this.spawnBurst(ball.x, ball.y + ball.r, 4);
          } else {
            ball.vy = 0;
            ball.restingOn = s;
            ball.meltAt = this.elapsed + 9 + ball.r * 0.3;
          }
          break;
        }
      }

      // Page borders act like walls: a snowball hitting one shatters and falls.
      if (!remove && !ball.restingOn) {
        let wall: "left" | "right" | "top" | null = null;
        if (ball.x - ball.r <= 0) wall = "left";
        else if (ball.x + ball.r >= this.width) wall = "right";
        else if (ball.y - ball.r <= 0 && ball.vy < 0) wall = "top";
        if (wall) {
          if (wall === "left") ball.x = ball.r;
          else if (wall === "right") ball.x = this.width - ball.r;
          else ball.y = ball.r;
          this.shatterBall(ball, wall);
          remove = true;
        }
      }

      if (remove) {
        this.balls.splice(i, 1);
        continue;
      }

      if (
        ball.y - ball.r > this.height + 40 ||
        ball.x < -80 ||
        ball.x > this.width + 80
      ) {
        this.balls.splice(i, 1);
      }
    }

    // Keep snowballs from overlapping.
    for (let i = 0; i < this.balls.length; i++) {
      for (let j = i + 1; j < this.balls.length; j++) {
        const a = this.balls[i];
        const b = this.balls[j];
        let dx = b.x - a.x;
        let dy = b.y - a.y;
        let dist = Math.hypot(dx, dy);
        const min = a.r + b.r;
        if (dist >= min) continue;
        if (dist < 0.01) {
          dx = 0;
          dy = -1;
          dist = 1;
        }
        const overlap = min - dist;
        const nx = dx / dist;
        const ny = dy / dist;
        if (!a.held && !b.held) {
          a.x -= nx * overlap * 0.5;
          a.y -= ny * overlap * 0.5;
          b.x += nx * overlap * 0.5;
          b.y += ny * overlap * 0.5;
          const avx = a.vx;
          a.vx = b.vx * 0.6 + avx * 0.4;
          b.vx = avx * 0.6 + b.vx * 0.4;
        } else if (a.held && !b.held) {
          b.x += nx * overlap;
          b.y += ny * overlap;
        } else if (!a.held && b.held) {
          a.x -= nx * overlap;
          a.y -= ny * overlap;
        }
      }
    }
  }

  private updateCrumbs(dt: number): void {
    for (let i = this.crumbs.length - 1; i >= 0; i--) {
      const c = this.crumbs[i];
      c.life -= dt;
      if (c.life <= 0) {
        this.crumbs.splice(i, 1);
        continue;
      }
      c.vy += 520 * dt;
      c.x += c.vx * dt;
      c.y += c.vy * dt;
    }
  }

  // ── Rendering ────────────────────────────────────────────────────────────

  private drawCaps(dark: boolean): void {
    const ctx = this.ctx;
    ctx.lineJoin = "round";
    ctx.lineWidth = 1;
    for (const s of this.surfaces.values()) {
      if (!s.visible) continue;
      const n = s.cols.length;
      if (n === 0) continue;
      let max = 0;
      for (let i = 0; i < n; i++) if (s.cols[i] > max) max = s.cols[i];
      if (max < 0.15) continue;

      const baseY = s.y + 0.75;
      const m = n + 2;
      const px = (i: number) =>
        i === 0 ? s.left : i === n + 1 ? s.right : s.left + (i - 0.5) * s.cellW;
      const py = (i: number) =>
        i === 0
          ? baseY - s.cols[0] * 0.45
          : i === n + 1
            ? baseY - s.cols[n - 1] * 0.45
            : baseY - s.cols[i - 1];

      ctx.beginPath();
      ctx.moveTo(s.left, baseY);
      ctx.lineTo(px(0), py(0));
      for (let i = 1; i <= m - 2; i++) {
        const x = px(i);
        const y = py(i);
        const nx = px(i + 1);
        const ny = py(i + 1);
        ctx.quadraticCurveTo(x, y, (x + nx) / 2, (y + ny) / 2);
      }
      ctx.lineTo(px(m - 1), py(m - 1));
      ctx.lineTo(s.right, baseY);
      ctx.closePath();

      ctx.fillStyle = dark
        ? "rgba(228, 240, 255, 0.9)"
        : "rgba(244, 250, 255, 0.98)";
      ctx.fill();
      ctx.strokeStyle = dark
        ? "rgba(190, 216, 248, 0.28)"
        : "rgba(100, 134, 182, 0.55)";
      ctx.stroke();
    }
  }

  private drawCrumbs(dark: boolean): void {
    if (this.crumbs.length === 0) return;
    const ctx = this.ctx;
    ctx.fillStyle = dark ? "rgb(238, 246, 255)" : "rgb(112, 144, 190)";
    for (const c of this.crumbs) {
      ctx.globalAlpha = clamp(c.life / c.maxLife, 0, 1) * 0.75;
      ctx.beginPath();
      ctx.arc(c.x, c.y, c.size, 0, TAU);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  }

  private drawPlow(dark: boolean): void {
    const p = this.plow;
    if (!p) return;
    const s = p.surface;
    if (!s.visible) return;
    const ctx = this.ctx;
    const bob = Math.sin(this.elapsed * 17) * 0.35;
    ctx.save();
    ctx.translate(p.x, s.y + 1.2 + bob);

    // Plow blade at the front (facing right).
    ctx.beginPath();
    ctx.moveTo(3, 0);
    ctx.lineTo(8, -1);
    ctx.lineTo(14, -16);
    ctx.lineTo(9, -16);
    ctx.closePath();
    ctx.fillStyle = dark ? "#cbd5e1" : "#94a3b8";
    ctx.fill();
    ctx.strokeStyle = dark ? "#64748b" : "#475569";
    ctx.lineWidth = 1;
    ctx.stroke();

    // Truck bed.
    ctx.fillStyle = dark ? "#d97706" : "#ea8a0c";
    ctx.fillRect(-23, -12, 15, 8);
    // Cab.
    ctx.beginPath();
    ctx.roundRect(-9, -19, 14, 15, 2);
    ctx.fill();
    // Window.
    ctx.fillStyle = dark ? "#bfdbfe" : "#e0f2fe";
    ctx.fillRect(-6, -17, 8, 6);
    // Highlight stripe.
    ctx.fillStyle = dark ? "#fbbf24" : "#f7b955";
    ctx.fillRect(-23, -9, 28, 1.5);

    // Flashing beacon.
    const flash = Math.sin(this.elapsed * 12) > 0;
    ctx.beginPath();
    ctx.arc(-2, -21, 2, 0, TAU);
    ctx.fillStyle = flash ? "#fde047" : "#f59e0b";
    ctx.fill();
    if (flash) {
      ctx.globalAlpha = 0.35;
      ctx.beginPath();
      ctx.arc(-2, -21, 5, 0, TAU);
      ctx.fill();
      ctx.globalAlpha = 1;
    }

    // Wheels (spin with travel).
    const spin = p.x * 0.22;
    ctx.fillStyle = "#1e293b";
    for (const wx of [-18, -3]) {
      ctx.beginPath();
      ctx.arc(wx, -3.4, 3.8, 0, TAU);
      ctx.fill();
      ctx.strokeStyle = dark ? "#94a3b8" : "#cbd5e1";
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(wx + Math.cos(spin) * 2.2, -3.4 + Math.sin(spin) * 2.2);
      ctx.lineTo(wx - Math.cos(spin) * 2.2, -3.4 - Math.sin(spin) * 2.2);
      ctx.stroke();
    }

    ctx.restore();
  }

  private drawBalls(dark: boolean): void {
    if (this.balls.length === 0) return;
    const ctx = this.ctx;
    for (const b of this.balls) {
      const gradient = ctx.createRadialGradient(
        b.x - b.r * 0.35,
        b.y - b.r * 0.4,
        b.r * 0.1,
        b.x,
        b.y,
        b.r * 1.05,
      );
      gradient.addColorStop(0, "rgba(255, 255, 255, 0.98)");
      gradient.addColorStop(0.55, "rgba(230, 240, 253, 0.96)");
      gradient.addColorStop(
        1,
        dark ? "rgba(148, 176, 214, 0.92)" : "rgba(158, 184, 220, 0.92)",
      );
      ctx.beginPath();
      ctx.arc(b.x, b.y, b.r, 0, TAU);
      ctx.fillStyle = gradient;
      ctx.fill();
      ctx.strokeStyle = dark
        ? "rgba(214, 230, 250, 0.55)"
        : "rgba(110, 140, 185, 0.5)";
      ctx.lineWidth = 1;
      ctx.stroke();
    }
  }

  private drawFlakes(dark: boolean): void {
    const ctx = this.ctx;
    ctx.fillStyle = dark ? "rgb(240, 247, 255)" : "rgb(110, 142, 190)";
    const alphaScale = dark ? 1 : 0.85;
    for (const f of this.flakes) {
      ctx.globalAlpha = f.alpha * alphaScale;
      ctx.beginPath();
      ctx.arc(f.x, f.y, f.size, 0, TAU);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  }

  private render(): void {
    const ctx = this.ctx;
    ctx.clearRect(0, 0, this.width, this.height);
    const dark = this.root.classList.contains("dark");
    this.drawCaps(dark);
    this.drawPlow(dark);
    this.drawCrumbs(dark);
    this.drawBalls(dark);
    this.drawFlakes(dark);
  }

  private loop = (now: number): void => {
    if (this.stopped) return;
    this.raf = requestAnimationFrame(this.loop);
    if (!this.lastFrame) this.lastFrame = now;
    let dt = (now - this.lastFrame) / 1000;
    this.lastFrame = now;
    if (dt > 0.05) dt = 0.05;
    if (dt <= 0) return;
    this.elapsed += dt;
    this.frame++;

    // Pointer velocity fades when the cursor stops moving.
    if (now - this.pointer.lastMove > 90) {
      this.pointer.vx *= 0.8;
      this.pointer.vy *= 0.8;
      if (Math.abs(this.pointer.vx) < 1) this.pointer.vx = 0;
      if (Math.abs(this.pointer.vy) < 1) this.pointer.vy = 0;
    }

    if (now - this.lastScan > 500) {
      this.lastScan = now;
      this.scanSurfaces();
    }

    this.updateSurfaceRects();
    this.accumulateSnow(dt);
    this.updateFlakes(dt);
    this.updatePlow(dt);
    this.updateBalls(dt);
    this.updateCrumbs(dt);
    if (
      this.pointer.active &&
      !this.pointer.down &&
      !this.heldBall &&
      this.frame % 6 === 0
    ) {
      this.updateCursorHint(this.pointer.x, this.pointer.y);
    }
    if (this.frame % 4 === 0) {
      for (const s of this.surfaces.values()) {
        if (s.visible) this.smoothSurface(s);
      }
    }
    this.render();
  };
}
