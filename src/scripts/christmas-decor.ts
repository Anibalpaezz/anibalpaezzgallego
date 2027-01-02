/**
 * Seasonal navbar decoration: icicles hanging from the bottom edge plus small
 * coloured bulbs dangling in the gaps between the nav controls.
 *
 * Attached only while the interactive snowfall is active (and therefore only
 * during the Christmas season or with `?snow=1`).
 */

const SVG_NS = "http://www.w3.org/2000/svg";
const BULB_COLORS = [
  "#f4c95d",
  "#ef7b72",
  "#7fd48a",
  "#7cc4f8",
  "#f3a6da",
  "#f4c95d",
];

/** Stable 0..1 pseudo-random value so decorations stay put between rebuilds. */
function hash(value: number): number {
  const v = Math.sin(value * 12.9898 + 78.233) * 43758.5453;
  return v - Math.floor(v);
}

export function attachChristmasDecor(): () => void {
  const nav = document.querySelector<HTMLElement>("nav");
  if (!nav) return () => {};

  const host = document.createElement("div");
  host.className = "xmas-decor";
  host.setAttribute("aria-hidden", "true");
  nav.appendChild(host);

  let frame = 0;

  const build = () => {
    const width = Math.max(1, nav.clientWidth);
    const navRect = nav.getBoundingClientRect();
    host.replaceChildren();

    // ── Icicles along the bottom border ──────────────────────────────────
    const svg = document.createElementNS(SVG_NS, "svg");
    svg.setAttribute("class", "xmas-icicles");
    svg.setAttribute("viewBox", `0 0 ${width} 46`);
    svg.setAttribute("width", String(width));
    svg.setAttribute("height", "46");
    svg.setAttribute("focusable", "false");

    const defs = document.createElementNS(SVG_NS, "defs");
    const grad = document.createElementNS(SVG_NS, "linearGradient");
    grad.setAttribute("id", "xmas-icicle-grad");
    grad.setAttribute("x1", "0");
    grad.setAttribute("y1", "0");
    grad.setAttribute("x2", "0");
    grad.setAttribute("y2", "1");
    [
      ["0", "rgba(250, 253, 255, 0.96)"],
      ["0.55", "rgba(205, 231, 252, 0.82)"],
      ["1", "rgba(158, 203, 240, 0.58)"],
    ].forEach(([offset, color]) => {
      const stop = document.createElementNS(SVG_NS, "stop");
      stop.setAttribute("offset", offset);
      stop.setAttribute("stop-color", color);
      grad.appendChild(stop);
    });
    defs.appendChild(grad);
    svg.appendChild(defs);

    let x = 2 + hash(1.7) * 5;
    let k = 0;
    while (x < width - 2) {
      const r1 = hash(k * 1.31 + 2.7);
      const r2 = hash(k * 2.17 + 5.1);
      const r3 = hash(k * 0.73 + 9.4);
      const w = 4 + r1 * 7.5;
      const len = 7 + Math.pow(r2, 1.75) * 31;
      if (r3 > 0.07) {
        const xl = x - w / 2;
        const xr = x + w / 2;
        const tip = x + (r1 - 0.5) * w * 0.3;
        const path = document.createElementNS(SVG_NS, "path");
        path.setAttribute("class", "xmas-icicle");
        path.setAttribute(
          "d",
          [
            `M ${xl.toFixed(2)} 0`,
            `Q ${(xl + (tip - xl) * 0.42 + w * 0.08).toFixed(2)} ${(len * 0.56).toFixed(2)} ${tip.toFixed(2)} ${len.toFixed(2)}`,
            `Q ${(xr - (xr - tip) * 0.42 - w * 0.08).toFixed(2)} ${(len * 0.54).toFixed(2)} ${xr.toFixed(2)} 0`,
            "Z",
          ].join(" "),
        );
        svg.appendChild(path);
      }
      x += w * 0.5 + 2.2 + r3 * 10;
      k++;
    }
    host.appendChild(svg);

    // ── Little bulbs hanging between nav buttons ─────────────────────────
    const items = Array.from(
      nav.querySelectorAll<HTMLElement>("a[href], button"),
    )
      .filter((el) => {
        if (
          el.closest("#mobile-menu") ||
          el.closest('[role="menu"]') ||
          el.closest(".xmas-decor")
        ) {
          return false;
        }
        const r = el.getBoundingClientRect();
        return (
          r.width > 2 &&
          r.height > 2 &&
          r.top >= navRect.top - 2 &&
          r.bottom <= navRect.bottom + 2
        );
      })
      .sort(
        (a, b) =>
          a.getBoundingClientRect().left - b.getBoundingClientRect().left,
      );

    let colorIndex = 0;
    for (let i = 0; i < items.length - 1; i++) {
      const a = items[i].getBoundingClientRect();
      const b = items[i + 1].getBoundingClientRect();
      const gap = b.left - a.right;
      if (gap < 1.5 || gap > 64) continue;
      if (Math.abs((a.top + a.bottom) / 2 - (b.top + b.bottom) / 2) > 20) {
        continue;
      }

      const bulb = document.createElement("span");
      bulb.className = "xmas-bulb";
      const midX = (a.right + b.left) / 2 - navRect.left;
      // Hang the bulb inside the gap, a little below the navbar's midpoint so
      // the wire runs down from the top edge between the two controls.
      const top = 24 + hash(i * 1.7 + 0.3) * 8;
      bulb.style.left = `${midX.toFixed(1)}px`;
      bulb.style.top = `${top.toFixed(1)}px`;
      bulb.style.setProperty("--wire", `${top.toFixed(1)}px`);
      bulb.style.setProperty(
        "--bulb",
        BULB_COLORS[colorIndex % BULB_COLORS.length],
      );
      bulb.style.animationDelay = `${(hash(i * 2.3 + 1.1) * 2.4).toFixed(2)}s`;
      host.appendChild(bulb);
      colorIndex++;
    }
  };

  const schedule = () => {
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(build);
  };

  build();

  let observer: ResizeObserver | null = null;
  if (typeof ResizeObserver !== "undefined") {
    observer = new ResizeObserver(schedule);
    observer.observe(nav);
  }
  window.addEventListener("resize", schedule, { passive: true });
  if (document.fonts?.ready) {
    document.fonts.ready.then(schedule).catch(() => {});
  }

  return () => {
    cancelAnimationFrame(frame);
    observer?.disconnect();
    window.removeEventListener("resize", schedule);
    host.remove();
  };
}
