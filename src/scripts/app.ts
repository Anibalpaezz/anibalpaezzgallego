/// <reference types="astro/client" />

import { OPEN_SETTINGS_EVENT } from "@/lib/consent";
import { initSnow } from "@/scripts/snow";

// ── Theme ──
// View Transitions: the new theme is captured as a snapshot and revealed by
// a circular clip-path that grows from the toggle button (white when going to
// light, black when going to dark). Browsers without the API get an ink overlay
// fallback; reduced motion gets an immediate switch.
(function () {
  const key = "theme";
  const root = document.documentElement;
  const stored = localStorage.getItem(key) || "dark";
  root.classList.remove("light", "dark");
  root.classList.add(stored);

  // Matches --background for each theme in global.css.
  const INK: Record<"light" | "dark", string> = {
    light: "hsl(0 0% 100%)",
    dark: "hsl(240 10% 8%)",
  };
  const SWITCHING = "theme-switching";
  const EASE = "cubic-bezier(0.4, 0, 0.2, 1)";
  let switching = false;

  interface Origin {
    x: number;
    y: number;
  }

  function originFrom(trigger?: Event): Origin {
    const el =
      trigger && trigger.currentTarget instanceof HTMLElement
        ? trigger.currentTarget
        : document.getElementById("theme-toggle-desktop") ||
          document.getElementById("theme-toggle-mobile");
    const rect = el?.getBoundingClientRect();
    const center = rect
      ? { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 }
      : { x: window.innerWidth / 2, y: window.innerHeight / 2 };
    // Keyboard activation (Enter / Space) reports 0,0 as pointer position.
    if (
      trigger instanceof MouseEvent &&
      (trigger.clientX !== 0 || trigger.clientY !== 0)
    ) {
      return { x: trigger.clientX, y: trigger.clientY };
    }
    return center;
  }

  function reveal(origin: Origin): { radius: number; duration: number } {
    const radius = Math.ceil(
      Math.hypot(
        Math.max(origin.x, window.innerWidth - origin.x),
        Math.max(origin.y, window.innerHeight - origin.y),
      ) + 16,
    );
    const duration = Math.round(Math.min(680, Math.max(380, radius * 0.45)));
    return { radius, duration };
  }

  function apply(next: "light" | "dark") {
    root.classList.remove("light", "dark");
    root.classList.add(next);
    localStorage.setItem(key, next);
  }

  function toggle(trigger?: Event) {
    if (switching) return;
    const next: "light" | "dark" = root.classList.contains("dark")
      ? "light"
      : "dark";
    const reduce = window.matchMedia(
      "(prefers-reduced-motion: reduce)",
    ).matches;

    if (reduce) {
      apply(next);
      return;
    }

    const origin = originFrom(trigger);
    const { radius, duration } = reveal(origin);
    switching = true;
    root.classList.add(SWITCHING);

    const startViewTransition = (
      document as Document & {
        startViewTransition?: (cb: () => void) => {
          finished: Promise<void>;
        };
      }
    ).startViewTransition;

    if (typeof startViewTransition === "function") {
      root.style.setProperty("--theme-vt-x", `${origin.x}px`);
      root.style.setProperty("--theme-vt-y", `${origin.y}px`);
      root.style.setProperty("--theme-vt-r", `${radius}px`);
      root.style.setProperty("--theme-vt-duration", `${duration}ms`);

      const transition = startViewTransition.call(document, () => apply(next));
      const cleanup = () => {
        root.classList.remove(SWITCHING);
        root.style.removeProperty("--theme-vt-x");
        root.style.removeProperty("--theme-vt-y");
        root.style.removeProperty("--theme-vt-r");
        root.style.removeProperty("--theme-vt-duration");
        switching = false;
      };
      transition.finished.then(cleanup, cleanup);
      return;
    }

    // Fallback: ink overlay expands from the button, then the theme swaps.
    const overlay = document.createElement("div");
    overlay.className = "theme-ink-overlay";
    overlay.setAttribute("aria-hidden", "true");
    overlay.style.backgroundColor = INK[next];
    const start = `circle(0px at ${origin.x}px ${origin.y}px)`;
    const end = `circle(${radius}px at ${origin.x}px ${origin.y}px)`;
    overlay.style.clipPath = start;
    document.body.appendChild(overlay);

    const finish = () => {
      apply(next);
      overlay.remove();
      root.classList.remove(SWITCHING);
      switching = false;
    };

    if (typeof overlay.animate !== "function") {
      finish();
      return;
    }

    const animation = overlay.animate(
      [{ clipPath: start }, { clipPath: end }],
      { duration, easing: EASE, fill: "forwards" },
    );
    animation.onfinish = finish;
    animation.oncancel = finish;
  }

  window.__toggleTheme = function (trigger?: Event) {
    toggle(trigger);
  };
})();

// ── Language (always matches the current route, not localStorage) ──
(function () {
  const m = window.location.pathname.match(/^\/(en|fr|de|zh)\b/);
  const lang = m ? m[1] : "es";
  document.documentElement.lang = lang;
  window.__lang = lang;

  window.__setLang = function (next: string) {
    localStorage.setItem("language", next);
    window.location.reload();
  };
})();

// ── Mobile menu ──
(function () {
  function updateMenuIcons(open: boolean) {
    const openIcon = document.getElementById("menu-icon-open");
    const closeIcon = document.getElementById("menu-icon-close");
    if (openIcon) openIcon.classList.toggle("hidden", open);
    if (closeIcon) closeIcon.classList.toggle("hidden", !open);
  }

  window.__toggleMenu = function () {
    const btn = document.getElementById("menu-btn");
    const menu = document.getElementById("mobile-menu");
    if (!btn || !menu) return;
    const open = !menu.classList.toggle("hidden");
    btn.setAttribute("aria-expanded", String(open));
    updateMenuIcons(open);
  };

  document.addEventListener("click", function (e) {
    const menu = document.getElementById("mobile-menu");
    const btn = document.getElementById("menu-btn");
    if (!menu || !btn) return;
    if (
      !menu.classList.contains("hidden") &&
      !menu.contains(e.target as Node) &&
      !btn.contains(e.target as Node)
    ) {
      menu.classList.add("hidden");
      btn.setAttribute("aria-expanded", "false");
      updateMenuIcons(false);
    }
  });
})();

// ── Header controls (replaces inline handlers in Nav) ──
document
  .querySelectorAll<HTMLButtonElement>("[data-theme-toggle]")
  .forEach(function (btn) {
    btn.addEventListener("click", function (event) {
      // Pass the click event so the ink reveal starts from the button position.
      window.__toggleTheme(event);
    });
  });

document
  .querySelectorAll<HTMLButtonElement>("[data-menu-toggle]")
  .forEach(function (btn) {
    btn.addEventListener("click", function () {
      window.__toggleMenu();
    });
  });

// ── Scroll to top ──
(function () {
  const btn = document.getElementById("scroll-top");
  if (!btn) return;

  let visible = false;
  window.addEventListener(
    "scroll",
    function () {
      const shouldShow = window.scrollY > 400;
      if (shouldShow !== visible) {
        visible = shouldShow;
        btn.classList.toggle("hidden", !visible);
        btn.classList.toggle("flex", visible);
      }
    },
    { passive: true },
  );

  btn.addEventListener("click", function () {
    const reduceMotion = window.matchMedia(
      "(prefers-reduced-motion: reduce)",
    ).matches;
    window.scrollTo({ top: 0, behavior: reduceMotion ? "auto" : "smooth" });
  });
})();

// ── Cookie consent ──
// The banner UI, decision POSTing and the "Configurar cookies" reopen are
// handled by the CookieConsent React island.
// Footer "Configurar cookies" button → let the React island open the panel.
(function () {
  const btn = document.getElementById("cookie-settings-btn");
  if (!btn) return;
  btn.addEventListener("click", function () {
    window.dispatchEvent(new CustomEvent(OPEN_SETTINGS_EVENT));
  });
})();

// ── Scroll reveal (Intersection Observer) ──
(function () {
  const els = document.querySelectorAll(".reveal");
  if (!("IntersectionObserver" in window)) {
    els.forEach((el) => el.classList.add("visible"));
    return;
  }
  if (!els.length) return;
  const obs = new IntersectionObserver(
    (entries) => {
      let n = 0;
      for (const entry of entries) {
        if (entry.isIntersecting) {
          (entry.target as HTMLElement).style.setProperty(
            "--i",
            String(Math.min(n, 5)),
          );
          n++;
          entry.target.classList.add("visible");
          obs.unobserve(entry.target);
        }
      }
    },
    { threshold: 0.08 },
  );
  els.forEach((el) => obs.observe(el));
})();

// ── Seasonal snowfall (December 10 – January 10) ──
initSnow();
