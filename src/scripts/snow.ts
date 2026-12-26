/**
 * Seasonal interactive snowfall.
 *
 * Runs automatically during the Christmas season (December 10 – January 10,
 * Europe/Madrid) and can be tested any time of the year with `?snow=1` (or
 * disabled with `?snow=0`). It is also disabled while
 * `prefers-reduced-motion: reduce` is set.
 *
 * What it does:
 *  - Draws a generous layer of small, slow, low-opacity flakes on a fixed
 *    canvas and decorates the navbar with icicles and little hanging lights.
 *  - Lets flakes settle on the top edge of any element marked with `[data-snow]`
 *    (optional numeric value caps the snow height in px, e.g. `data-snow="8"`).
 *  - Moving the pointer pushes flakes and shoves settled snow aside.
 *  - Dragging across a snow cap (or an existing snowball) picks up snow into a
 *    snowball that visibly rolls and grows, can be thrown, bounces, melts away,
 *    and bursts on a hard landing.
 *  - When too much snow piles up, Santa flies in from above on his sleigh,
 *    clears the caps as he glides along them, hops and drops wrapped gifts
 *    along the way, then flies off across the page.
 *  - Respects light/dark themes (bluish flakes on light backgrounds) and pauses
 *    when the tab is hidden.
 */
import { isChristmasSeason } from "@/lib/christmas";
import { attachChristmasDecor } from "@/scripts/christmas-decor";

const PREF_KEY = "snow_enabled";
const CELL = 4;
const MAX_BALL_R = 22;
const MAX_BALLS = 6;
const MAX_CRUMBS = 140;
const MAX_GIFTS = 26;
const TAU = Math.PI * 2;
const GIFT_PALETTE = [
  { box: "#c94b4b", ribbon: "#f8de9b" },
  { box: "#2f8a63", ribbon: "#f2e6c9" },
  { box: "#3f6fbd", ribbon: "#edf2ff" },
  { box: "#b04c91", ribbon: "#ffd98a" },
  { box: "#cf8733", ribbon: "#fff0c7" },
];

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
  /** Per-column depth multiplier (0..1) so caps form uneven drifts. */
  profile: Float32Array;
  seed: number;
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
  /** Rotation angle, advanced by rolling so the packed texture spins. */
  spin: number;
}

interface SantaTarget {
  surface: SnowSurface;
  dir: 1 | -1;
}

interface Santa {
  x: number;
  y: number;
  dir: 1 | -1;
  state: "arrive" | "glide" | "swoop" | "leave";
  surface: SnowSurface | null;
  target: SantaTarget | null;
  leaveDir: 1 | -1;
  speed: number;
  travelT: number;
  travelDur: number;
  fromX: number;
  fromY: number;
  toX: number;
  toY: number;
  arc: number;
  giftTimer: number;
}

interface Gift {
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  color: string;
  ribbon: string;
  rot: number;
  spin: number;
  restingOn: SnowSurface | null;
  life: number;
  maxLife: number;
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

/** Deterministic 0..1 pseudo-random value used for stable snow texture. */
function hash(value: number): number {
  const v = Math.sin(value * 12.9898 + 78.233) * 43758.5453;
  return v - Math.floor(v);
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
  private gifts: Gift[] = [];
  private santa: Santa | null = null;
  private santaQueue: SantaTarget[] = [];
  private santaPressure = 0;
  private santaCooldown = 5;
  private detachDecor: () => void = () => {};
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

    this.detachDecor = attachChristmasDecor();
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
    this.detachDecor();
    this.detachDecor = () => {};
    this.canvas.remove();
    delete this.root.dataset.snowCursor;
    this.surfaces.clear();
    this.flakes = [];
    this.crumbs = [];
    this.balls = [];
    this.gifts = [];
    this.santa = null;
    this.santaQueue = [];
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

    // Proper snowfall: ~55 flakes on mobile, ~150 on a laptop, capped at ~190.
    const target = Math.round(
      clamp((this.width * this.height) / 8500, 55, 190),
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
      profile: new Float32Array(0),
      seed: Math.random() * 10000,
      maxCap: Number.isFinite(custom) && custom > 0 ? Math.min(custom, 24) : 14,
      visible: false,
    };
  }

  /**
   * Builds an uneven depth profile for a surface: a mix of soft drifts (mounds)
   * and valleys so the cap reads as settled snow instead of a flat strip.
   * Values are normalised so the tallest drift uses the full snow cap.
   */
  private buildProfile(n: number, seed: number): Float32Array {
    const p = new Float32Array(n);
    if (n === 0) return p;
    const rnd = (k: number) => hash(seed * 0.0731 + k * 1.618);
    const moundCount = clamp(Math.round(n / 30), 1, 5);
    const mounds: Array<{ c: number; inv: number; amp: number }> = [];
    for (let k = 0; k < moundCount; k++) {
      const c =
        (0.08 + (0.84 * (k + 0.25 + rnd(k * 3 + 1) * 0.5)) / moundCount) * n;
      const width = n * (0.05 + rnd(k * 3 + 2) * 0.1);
      mounds.push({
        c,
        inv: 1 / (2 * width * width),
        amp: 0.5 + rnd(k * 3 + 3) * 0.5,
      });
    }
    const ph1 = rnd(41) * TAU;
    const ph2 = rnd(42) * TAU;
    const f1 = 0.26 + rnd(43) * 0.32;
    const f2 = 0.85 + rnd(44) * 0.75;
    let maxV = 0;
    for (let i = 0; i < n; i++) {
      let mound = 0;
      for (const m of mounds) {
        const d = i - m.c;
        const g = Math.exp(-d * d * m.inv) * m.amp;
        // Sum separate peaks so real valleys appear between the drifts.
        if (g > 0.01) mound += g;
      }
      const rolling =
        0.3 + 0.13 * Math.sin(i * f1 + ph1) + 0.07 * Math.sin(i * f2 + ph2);
      const grain =
        Math.sin(i * 1.9 + seed * 0.11) * 0.06 +
        Math.sin(i * 0.74 + seed * 0.37) * 0.035;
      const v = rolling + mound * 0.82 + grain;
      p[i] = v;
      if (v > maxV) maxV = v;
    }
    if (maxV > 0) {
      for (let i = 0; i < n; i++) p[i] = clamp(p[i] / maxV, 0.24, 1);
    }
    return p;
  }

  private columnCap(s: SnowSurface, i: number): number {
    const p = s.profile[i];
    return s.maxCap * (p === undefined ? 1 : p);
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
        s.profile = this.buildProfile(n, s.seed);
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
      const cap = this.columnCap(s, i);
      if (s.cols[i] >= cap) continue;
      s.cols[i] = Math.min(cap, s.cols[i] + amount * weight);
    }
  }

  private smoothSurface(s: SnowSurface): void {
    const n = s.cols.length;
    if (n < 3) return;
    const a = s.cols;
    for (let i = 1; i < n - 1; i++) {
      const avg = (a[i - 1] + a[i] + a[i + 1]) / 3;
      a[i] += (avg - a[i]) * 0.028;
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
      const dx = x - this.heldBall.x;
      this.heldBall.spin += dx / Math.max(3, this.heldBall.r);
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
      spin: Math.random() * TAU,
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
        const p = s.profile[i];
        const cap = s.maxCap * (p === undefined ? 1 : p);
        const col = s.cols[i];
        if (col >= cap) continue;
        // Growth is proportional to each column's depth: peaks and valleys
        // rise together so the drift profile is visible from the start
        // instead of clipping into a flat mesa when Santa arrives.
        const gain = dt * (0.065 + Math.random() * 0.045) * cap;
        s.cols[i] = Math.min(cap, col + gain);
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

  /** Santa: clear snow caps and drop gifts when too much snow has piled up. */
  private updateSanta(dt: number): void {
    if (this.santaCooldown > 0)
      this.santaCooldown = Math.max(0, this.santaCooldown - dt);

    if (!this.santa) {
      let mass = 0;
      let capacity = 0;
      for (const s of this.surfaces.values()) {
        if (!s.visible || s.cols.length === 0) continue;
        const n = s.cols.length;
        for (let i = 0; i < n; i++) {
          mass += s.cols[i];
          capacity += this.columnCap(s, i);
        }
      }
      const ratio = capacity > 0 ? mass / capacity : 0;
      if (ratio > 0.84) this.santaPressure += dt;
      else this.santaPressure = Math.max(0, this.santaPressure - dt * 0.5);

      if (this.santaPressure > 1.1 && this.santaCooldown === 0)
        this.startSanta();
      return;
    }

    const p = this.santa;

    // Leave a trail of wrapped presents behind the sleigh.
    if (p.state !== "arrive") {
      p.giftTimer -= dt;
      if (p.giftTimer <= 0) {
        p.giftTimer = 0.32 + Math.random() * 0.3;
        this.spawnGift(
          p.x - p.dir * 6,
          p.y - 12,
          p.dir * (p.speed * 0.32) + (Math.random() - 0.5) * 36,
          10 + Math.random() * 28,
        );
      }
    }

    if (p.state === "arrive" || p.state === "swoop") {
      p.travelT += dt;
      const t = clamp(p.travelT / p.travelDur, 0, 1);
      const eased = t * t * (3 - 2 * t);
      const mt = 1 - eased;
      const midX = (p.fromX + p.toX) / 2;
      const apexY = Math.min(p.fromY, p.toY) - p.arc;
      p.x = mt * mt * p.fromX + 2 * mt * eased * midX + eased * eased * p.toX;
      p.y = mt * mt * p.fromY + 2 * mt * eased * apexY + eased * eased * p.toY;
      if (t < 1) return;

      if (p.state === "arrive") {
        const target = p.target;
        if (target && this.isSantaSurface(target.surface)) {
          p.x = p.toX;
          p.y = target.surface.y - 7;
          p.surface = target.surface;
          p.state = "glide";
        } else {
          this.finishSanta();
        }
        return;
      }

      const target = p.target;
      if (target && this.isSantaSurface(target.surface)) {
        p.x = p.toX;
        p.y = target.surface.y - 7;
        p.surface = target.surface;
        p.state = "glide";
      } else {
        this.startNextSantaSwoop();
      }
      return;
    }

    if (p.state === "leave") {
      // Fly off across the page (climbing gently) instead of vanishing.
      p.x += p.leaveDir * p.speed * 1.35 * dt;
      p.y -= 46 * dt;
      if (p.x < -130 || p.x > this.width + 130 || p.y < -130) {
        this.finishSanta();
      }
      return;
    }

    // Gliding along a snow cap, clearing it as he goes.
    const s = p.surface;
    if (!s || !this.isSantaSurface(s)) {
      this.startNextSantaSwoop();
      return;
    }
    p.y = s.y - 7 + Math.sin(this.elapsed * 7.5) * 1.3;
    p.x += p.dir * p.speed * dt;
    this.santaClear(s, p.x, p.dir);
    const pastEdge = p.dir === 1 ? p.x > s.right + 24 : p.x < s.left - 24;
    if (pastEdge) this.startNextSantaSwoop();
  }

  private isSantaSurface(s: SnowSurface): boolean {
    return s.el.isConnected && s.visible && s.cols.length > 0;
  }

  private startSanta(): void {
    const pending: SnowSurface[] = [];
    for (const s of this.surfaces.values()) {
      if (!s.visible || s.cols.length === 0) continue;
      let total = 0;
      let capacity = 0;
      for (let i = 0; i < s.cols.length; i++) {
        total += s.cols[i];
        capacity += this.columnCap(s, i);
      }
      if (capacity > 0 && total / capacity > 0.5) pending.push(s);
    }
    if (pending.length === 0) return;
    pending.sort((a, b) => a.y - b.y || a.left - b.left);

    // Group surfaces into visual rows and sweep them back and forth.
    const rows: SnowSurface[][] = [];
    for (const s of pending) {
      const row = rows[rows.length - 1];
      if (row && Math.abs(row[0].y - s.y) <= 26) row.push(s);
      else rows.push([s]);
    }
    const route: SantaTarget[] = [];
    rows.forEach((row, rowIndex) => {
      const dir: 1 | -1 = rowIndex % 2 === 0 ? 1 : -1;
      row.sort((a, b) => (dir === 1 ? a.left - b.left : b.left - a.left));
      for (const surface of row) route.push({ surface, dir });
    });
    const first = route.shift();
    if (!first) return;
    this.santaQueue = route;
    this.santaPressure = 0;
    this.santaCooldown = 16;
    const s = first.surface;
    const inset = Math.min(26, s.right - s.left - 4);
    const entryX = first.dir === 1 ? s.left + inset : s.right - inset;
    this.santa = {
      x: entryX - first.dir * 150,
      y: -92,
      dir: first.dir,
      state: "arrive",
      surface: null,
      target: first,
      leaveDir: first.dir,
      speed: 205,
      travelT: 0,
      travelDur: 0.95,
      fromX: entryX - first.dir * 150,
      fromY: -92,
      toX: entryX,
      toY: s.y - 7,
      arc: 26,
      giftTimer: 0.25,
    };
  }

  private startNextSantaSwoop(): void {
    const p = this.santa;
    if (!p) return;
    let next = this.santaQueue.shift();
    while (next && !this.isSantaSurface(next.surface)) {
      next = this.santaQueue.shift();
    }
    if (!next) {
      p.state = "leave";
      p.leaveDir = p.dir;
      p.surface = null;
      p.target = null;
      return;
    }
    const s = next.surface;
    const inset = Math.min(26, s.right - s.left - 4);
    const toX = next.dir === 1 ? s.left + inset : s.right - inset;
    const toY = s.y - 7;
    const dist = Math.hypot(toX - p.x, toY - p.y);
    p.target = next;
    p.dir = next.dir;
    p.state = "swoop";
    p.travelT = 0;
    p.travelDur = clamp(dist / 320, 0.34, 0.9);
    p.fromX = p.x;
    p.fromY = p.y;
    p.toX = toX;
    p.toY = toY;
    p.arc = 28 + Math.min(46, Math.abs(toX - p.x) * 0.1);
  }

  private finishSanta(): void {
    this.santa = null;
    this.santaQueue = [];
    this.santaCooldown = 16;
    this.santaPressure = 0;
  }

  private santaClear(s: SnowSurface, x: number, dir: 1 | -1): void {
    const n = s.cols.length;
    for (let i = 0; i < n; i++) {
      const cx = s.left + (i + 0.5) * s.cellW;
      if (dir === 1 ? cx > x + 4 : cx < x - 4) continue;
      const col = s.cols[i];
      if (col <= 0.03) continue;
      s.cols[i] = 0;
      if (Math.random() < 0.4) {
        this.spawnCrumb(
          cx,
          s.y - col * 0.6,
          dir * (15 + Math.random() * 55),
          -18 - Math.random() * 32,
          0.7 + Math.random() * 0.8,
          0.5 + Math.random() * 0.4,
        );
      }
    }
  }

  private spawnGift(x: number, y: number, vx: number, vy: number): void {
    if (this.gifts.length >= MAX_GIFTS) this.gifts.shift();
    const palette =
      GIFT_PALETTE[Math.floor(Math.random() * GIFT_PALETTE.length)];
    const maxLife = 22 + Math.random() * 10;
    this.gifts.push({
      x,
      y,
      vx,
      vy,
      size: 2.7 + Math.random() * 1.8,
      color: palette.box,
      ribbon: palette.ribbon,
      rot: Math.random() * TAU,
      spin: (Math.random() - 0.5) * 9,
      restingOn: null,
      life: maxLife,
      maxLife,
    });
  }

  private updateGifts(dt: number): void {
    for (let i = this.gifts.length - 1; i >= 0; i--) {
      const g = this.gifts[i];
      g.life -= dt;
      if (g.life <= 0) {
        this.gifts.splice(i, 1);
        continue;
      }

      if (g.restingOn) {
        const s = g.restingOn;
        if (!s.el.isConnected || s.cols.length === 0) {
          this.gifts.splice(i, 1);
          continue;
        }
        const top = s.y - this.columnHeightAt(s, g.x);
        g.y = top - g.size;
        continue;
      }

      const prevBottom = g.y + g.size;
      g.vy += 380 * dt;
      g.x += g.vx * dt;
      g.y += g.vy * dt;
      g.rot += g.spin * dt;

      let landed = false;
      if (g.vy > 0) {
        for (const s of this.surfaces.values()) {
          if (!s.visible || s.cols.length === 0) continue;
          if (g.x < s.left || g.x > s.right) continue;
          const top = s.y - this.columnHeightAt(s, g.x);
          if (prevBottom > top + 2 || g.y + g.size < top) continue;
          g.y = top - g.size;
          g.restingOn = s;
          g.vx = 0;
          g.vy = 0;
          g.spin = 0;
          g.rot = (Math.random() - 0.5) * 0.42;
          landed = true;
          break;
        }
      }

      if (
        !landed &&
        (g.y - g.size > this.height + 40 || g.x < -40 || g.x > this.width + 40)
      ) {
        this.gifts.splice(i, 1);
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
        ball.spin += (ball.vx * dt) / Math.max(2.5, ball.r);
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
      ball.spin += ((ball.vx * dt) / Math.max(4, ball.r)) * 0.6;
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

      const baseY = s.y + 1.1;
      const m = n + 2;
      const px = (i: number) =>
        i === 0 ? s.left : i === n + 1 ? s.right : s.left + (i - 0.5) * s.cellW;
      const py = (i: number) =>
        i === 0
          ? baseY - s.cols[0] * 0.5
          : i === n + 1
            ? baseY - s.cols[n - 1] * 0.5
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

      // The drift casts a short soft shadow onto the element underneath, which
      // makes the layer read as thick even over light backgrounds.
      const shadow = ctx.createLinearGradient(0, baseY, 0, baseY + 3.5);
      shadow.addColorStop(
        0,
        dark ? "rgba(8, 16, 32, 0.35)" : "rgba(48, 78, 128, 0.2)",
      );
      shadow.addColorStop(1, "rgba(48, 78, 128, 0)");
      ctx.fillStyle = shadow;
      ctx.fillRect(s.left, baseY, s.right - s.left, 3.5);

      // Top-to-bottom shading gives the drift volume: bright crest, cool base.
      const grad = ctx.createLinearGradient(0, baseY - max, 0, baseY);
      if (dark) {
        grad.addColorStop(0, "rgba(255, 255, 255, 0.99)");
        grad.addColorStop(0.42, "rgba(232, 243, 255, 0.96)");
        grad.addColorStop(0.78, "rgba(194, 216, 244, 0.94)");
        grad.addColorStop(1, "rgba(154, 186, 228, 0.92)");
      } else {
        grad.addColorStop(0, "rgba(255, 255, 255, 1)");
        grad.addColorStop(0.4, "rgba(243, 249, 255, 0.99)");
        grad.addColorStop(0.75, "rgba(206, 223, 246, 0.98)");
        grad.addColorStop(1, "rgba(163, 190, 228, 0.97)");
      }
      ctx.fillStyle = grad;
      ctx.fill();

      // Speckled grain (cool shadow flecks + bright crystals) for texture.
      ctx.save();
      ctx.clip();
      for (let i = 0; i < n; i++) {
        const h = s.cols[i];
        if (h < 1.2) continue;
        const usable = h - 1.4;
        if (usable <= 0.6) continue;
        const r1 = hash(i * 1.13 + s.seed * 0.017);
        const r2 = hash(i * 2.71 + s.seed * 0.031);
        const r3 = hash(i * 0.57 + s.seed * 0.043);
        const colTop = s.y - h;
        const cx = s.left + (i + r1) * s.cellW;
        if (r2 > 0.3) {
          const cy = colTop + 1.2 + r3 * usable;
          ctx.globalAlpha = 0.32 + r1 * 0.36;
          ctx.fillStyle = dark ? "#8fb2e0" : "#6f93c4";
          ctx.beginPath();
          ctx.arc(cx, cy, 0.45 + r2 * 0.55, 0, TAU);
          ctx.fill();
        }
        if (r3 > 0.5) {
          const cy = colTop + 1.6 + r2 * Math.max(0.4, usable - 0.8);
          ctx.globalAlpha = 0.6 + r1 * 0.4;
          ctx.fillStyle = "#ffffff";
          ctx.beginPath();
          ctx.arc(cx + (r2 - 0.5) * 1.6, cy, 0.4 + r1 * 0.5, 0, TAU);
          ctx.fill();
        }
      }
      ctx.globalAlpha = 1;
      ctx.restore();

      ctx.strokeStyle = dark
        ? "rgba(196, 220, 248, 0.42)"
        : "rgba(78, 110, 158, 0.68)";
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

  private drawGifts(dark: boolean): void {
    if (this.gifts.length === 0) return;
    const ctx = this.ctx;
    for (const g of this.gifts) {
      const s = g.size;
      ctx.save();
      ctx.globalAlpha = clamp(g.life / 1.6, 0, 1);
      ctx.translate(g.x, g.y);
      ctx.rotate(g.rot);

      // Wrapped box with a ribbon cross and a little bow.
      ctx.beginPath();
      ctx.roundRect(-s, -s, s * 2, s * 2, 1.1);
      ctx.fillStyle = g.color;
      ctx.fill();
      ctx.strokeStyle = dark ? "rgba(255,255,255,0.3)" : "rgba(30,41,59,0.32)";
      ctx.lineWidth = 0.7;
      ctx.stroke();

      ctx.fillStyle = g.ribbon;
      ctx.fillRect(-s * 0.17, -s, s * 0.34, s * 2);
      ctx.fillRect(-s, -s * 0.17, s * 2, s * 0.34);
      ctx.beginPath();
      ctx.arc(-s * 0.36, -s * 1.02, s * 0.34, 0, TAU);
      ctx.arc(s * 0.36, -s * 1.02, s * 0.34, 0, TAU);
      ctx.fill();
      ctx.restore();
    }
    ctx.globalAlpha = 1;
  }

  private drawSanta(dark: boolean): void {
    const p = this.santa;
    if (!p) return;
    const ctx = this.ctx;
    const t =
      p.state === "swoop" || p.state === "arrive"
        ? p.travelT / Math.max(0.001, p.travelDur)
        : 0;
    const tilt =
      p.state === "leave"
        ? 0.07
        : p.state === "swoop" || p.state === "arrive"
          ? -Math.sin(t * Math.PI) * 0.07
          : Math.sin(this.elapsed * 2.2) * 0.018;
    const outlined = dark ? "rgba(18,24,38,0.45)" : "rgba(52,64,88,0.35)";

    ctx.save();
    ctx.translate(p.x, p.y);
    if (p.dir === -1) ctx.scale(-1, 1);
    ctx.rotate(tilt);

    // Reindeer leading the sleigh (Rudolph with his red nose).
    ctx.lineJoin = "round";
    ctx.lineCap = "round";
    ctx.fillStyle = "#8a5a3c";
    ctx.strokeStyle = outlined;
    ctx.lineWidth = 0.8;
    ctx.beginPath();
    ctx.ellipse(34, -11, 8.5, 5, -0.06, 0, TAU);
    ctx.fill();
    ctx.stroke();
    ctx.beginPath();
    ctx.ellipse(42.5, -18, 4.2, 3.6, 0.25, 0, TAU);
    ctx.fill();
    ctx.stroke();
    // Tucked legs.
    ctx.strokeStyle = "#74492f";
    ctx.lineWidth = 1.9;
    ctx.beginPath();
    ctx.moveTo(29, -7.5);
    ctx.lineTo(25.5, -1.8);
    ctx.moveTo(37, -7.5);
    ctx.lineTo(34, -1.8);
    ctx.stroke();
    // Antlers and ear.
    ctx.strokeStyle = "#6b4429";
    ctx.lineWidth = 1.1;
    ctx.beginPath();
    ctx.moveTo(41.5, -21);
    ctx.lineTo(39.8, -26.2);
    ctx.moveTo(40.6, -23.6);
    ctx.lineTo(37.8, -24.6);
    ctx.moveTo(43, -21.2);
    ctx.lineTo(43.3, -26);
    ctx.moveTo(43.2, -23.8);
    ctx.lineTo(45.6, -24.8);
    ctx.stroke();
    // Eye and red nose.
    ctx.fillStyle = "#1f2937";
    ctx.beginPath();
    ctx.arc(43.2, -19, 0.8, 0, TAU);
    ctx.fill();
    ctx.fillStyle = "#ef4444";
    ctx.beginPath();
    ctx.arc(46.5, -17.6, 1.75, 0, TAU);
    ctx.fill();
    if (dark) {
      ctx.globalAlpha = 0.35;
      ctx.beginPath();
      ctx.arc(46.5, -17.6, 3.2, 0, TAU);
      ctx.fill();
      ctx.globalAlpha = 1;
    }

    // Reins from the sleigh to the reindeer.
    ctx.strokeStyle = "#b45309";
    ctx.lineWidth = 0.9;
    ctx.beginPath();
    ctx.moveTo(8, -17);
    ctx.quadraticCurveTo(24, -12, 40, -15.5);
    ctx.stroke();

    // Sack of presents at the back of the sleigh.
    ctx.fillStyle = "#9a6b35";
    ctx.strokeStyle = outlined;
    ctx.lineWidth = 0.8;
    ctx.beginPath();
    ctx.ellipse(-19, -25, 7.2, 8, -0.15, 0, TAU);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = "#c58a44";
    ctx.beginPath();
    ctx.ellipse(-19.5, -27, 4.2, 4.6, -0.2, 0, TAU);
    ctx.fill();
    ctx.strokeStyle = "#6b4429";
    ctx.beginPath();
    ctx.moveTo(-23, -32.5);
    ctx.quadraticCurveTo(-19, -34, -15.5, -32.8);
    ctx.stroke();

    // Sleigh runner (gold) and supports.
    ctx.strokeStyle = "#d9a441";
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    ctx.moveTo(-27, 0.5);
    ctx.lineTo(4, 0.5);
    ctx.quadraticCurveTo(13, 0.5, 16, -7);
    ctx.stroke();
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(-23, -5);
    ctx.lineTo(-23, 0);
    ctx.moveTo(-8, -5);
    ctx.lineTo(-8, 0);
    ctx.moveTo(4, -5);
    ctx.lineTo(4, 0);
    ctx.stroke();

    // Sleigh body.
    ctx.beginPath();
    ctx.moveTo(-26, -19);
    ctx.quadraticCurveTo(-28.5, -11, -23, -5.5);
    ctx.lineTo(4, -5.5);
    ctx.quadraticCurveTo(12, -5.5, 15.5, -13);
    ctx.quadraticCurveTo(10, -10.5, 7, -13);
    ctx.lineTo(7, -19);
    ctx.closePath();
    ctx.fillStyle = "#c0392b";
    ctx.fill();
    ctx.strokeStyle = dark ? "#7f1d1d" : "#8f2a22";
    ctx.lineWidth = 0.9;
    ctx.stroke();
    // Gold trim along the sleigh.
    ctx.strokeStyle = "#e7c15a";
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(-23.5, -7.3);
    ctx.lineTo(3.5, -7.3);
    ctx.quadraticCurveTo(10.5, -7.3, 13.2, -11.2);
    ctx.stroke();

    // Santa's coat, belt and white trim.
    ctx.fillStyle = "#cf3d36";
    ctx.strokeStyle = dark ? "#7f1d1d" : "#8f2a22";
    ctx.lineWidth = 0.8;
    ctx.beginPath();
    ctx.ellipse(-1, -22, 6.6, 8.4, 0.05, 0, TAU);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = "#f8fafc";
    ctx.beginPath();
    ctx.ellipse(-1, -15.2, 6.4, 2.1, 0.05, 0, TAU);
    ctx.fill();
    ctx.fillStyle = "#1f2937";
    ctx.fillRect(-7.2, -20, 12.4, 1.7);
    ctx.fillStyle = "#facc15";
    ctx.fillRect(-1.4, -20.2, 2.4, 2.1);

    // Arm reaching for the reins.
    ctx.strokeStyle = "#cf3d36";
    ctx.lineWidth = 3.2;
    ctx.beginPath();
    ctx.moveTo(3.5, -23.5);
    ctx.lineTo(8.5, -19.5);
    ctx.stroke();
    ctx.fillStyle = "#f8fafc";
    ctx.beginPath();
    ctx.arc(9.2, -19, 1.9, 0, TAU);
    ctx.fill();

    // Head, beard and hat.
    ctx.fillStyle = "#f1c19a";
    ctx.beginPath();
    ctx.arc(3.2, -31, 4.7, 0, TAU);
    ctx.fill();
    ctx.fillStyle = "#f8fafc";
    ctx.beginPath();
    ctx.ellipse(1.6, -27.5, 5.3, 4.3, -0.1, 0, TAU);
    ctx.fill();
    ctx.beginPath();
    ctx.arc(-0.5, -25.6, 2.2, 0, TAU);
    ctx.arc(2.3, -25.2, 2.1, 0, TAU);
    ctx.fill();
    // Eye, cheek and smile hint.
    ctx.fillStyle = "#1f2937";
    ctx.beginPath();
    ctx.arc(5.2, -31.8, 0.65, 0, TAU);
    ctx.fill();
    ctx.fillStyle = "#e88f86";
    ctx.beginPath();
    ctx.arc(7.2, -29.8, 1.05, 0, TAU);
    ctx.fill();

    // Red hat with white brim and pompom.
    ctx.fillStyle = "#c0392b";
    ctx.beginPath();
    ctx.moveTo(-1.5, -34.8);
    ctx.quadraticCurveTo(-0.5, -42.4, -7.2, -42.6);
    ctx.quadraticCurveTo(-2.8, -39.4, 3.2, -36.8);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = "#f8fafc";
    ctx.beginPath();
    ctx.roundRect(-1.8, -36.8, 9.8, 2.6, 1.3);
    ctx.fill();
    ctx.beginPath();
    ctx.arc(-8.1, -42.5, 2.1, 0, TAU);
    ctx.fill();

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

      // Packed-snow texture that rotates with the ball, so rolling is obvious.
      ctx.save();
      ctx.beginPath();
      ctx.arc(b.x, b.y, Math.max(0.5, b.r - 0.4), 0, TAU);
      ctx.clip();
      ctx.translate(b.x, b.y);
      ctx.rotate(b.spin);
      const ink = dark
        ? "rgba(126, 160, 204, 0.6)"
        : "rgba(96, 130, 176, 0.52)";
      ctx.strokeStyle = ink;
      ctx.fillStyle = ink;
      ctx.lineWidth = Math.max(0.8, b.r * 0.075);
      ctx.lineCap = "round";
      ctx.beginPath();
      ctx.arc(0, 0, b.r * 0.68, -1.05, 0.35);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(0, 0, b.r * 0.4, 0.65, 2.1);
      ctx.stroke();
      for (let k = 0; k < 5; k++) {
        const a = k * 1.9 + 0.7;
        const dist = b.r * (0.3 + 0.42 * hash(k * 3.3 + 1.2));
        ctx.beginPath();
        ctx.arc(
          Math.cos(a) * dist,
          Math.sin(a) * dist,
          Math.max(0.5, b.r * (0.075 + 0.035 * hash(k * 1.7 + 0.3))),
          0,
          TAU,
        );
        ctx.fill();
      }
      ctx.restore();

      ctx.beginPath();
      ctx.arc(b.x, b.y, b.r, 0, TAU);
      ctx.strokeStyle = dark
        ? "rgba(214, 230, 250, 0.55)"
        : "rgba(110, 140, 185, 0.5)";
      ctx.lineWidth = 1;
      ctx.stroke();

      // Fixed highlight (light comes from the top-left, not from the ball).
      if (b.r > 2.2) {
        ctx.save();
        ctx.globalAlpha = 0.7;
        ctx.fillStyle = "rgba(255, 255, 255, 0.9)";
        ctx.beginPath();
        ctx.ellipse(
          b.x - b.r * 0.34,
          b.y - b.r * 0.42,
          b.r * 0.2,
          b.r * 0.12,
          -0.5,
          0,
          TAU,
        );
        ctx.fill();
        ctx.restore();
      }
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
    this.drawGifts(dark);
    this.drawSanta(dark);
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
    this.updateSanta(dt);
    this.updateGifts(dt);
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
    if (this.frame % 6 === 0) {
      for (const s of this.surfaces.values()) {
        if (s.visible) this.smoothSurface(s);
      }
    }
    this.render();
  };
}
