import { useEffect, useLayoutEffect, useMemo, useRef } from "react";

export type OdometerFormatStyle = "decimal" | "currency" | "percent";

export interface OdometerProps {
  /** Number to display. When it changes, every digit rolls to its new value. */
  value: number;
  /** Locale for Intl.NumberFormat: separators, grouping and digit glyphs. */
  locale?: string;
  /** Intl number style: decimal (default), currency or percent. */
  formatStyle?: OdometerFormatStyle;
  /** ISO 4217 code (e.g. "EUR"). Used only with formatStyle="currency". */
  currency?: string;
  minimumFractionDigits?: number;
  maximumFractionDigits?: number;
  /** Static text before / after the number. It does not animate. */
  prefix?: string;
  suffix?: string;
  /** Base duration in ms. By default it grows with the size of the change. */
  duration?: number;
  className?: string;
}

interface DigitToken {
  kind: "digit";
  key: string;
  slot: string;
  digit: number;
  place: number;
}

interface StaticToken {
  kind: "static";
  key: string;
  char: string;
}

type Token = DigitToken | StaticToken;

interface BuiltNumber {
  tokens: Token[];
  text: string;
  glyphs: string[];
  valid: boolean;
}

/** Digits per wheel: two full cycles (0-9 twice) so rolls never run out of glyphs. */
const WHEEL_GLYPHS = 20;

const useIsoLayoutEffect =
  typeof window !== "undefined" ? useLayoutEffect : useEffect;

function prefersReducedMotion(): boolean {
  return (
    typeof window !== "undefined" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

/** Longer changes spin for longer, within a range that never feels slow. */
function durationForChange(diff: number, override?: number): number {
  if (override) return override;
  const magnitude = Math.abs(diff);
  if (!Number.isFinite(magnitude)) return 600;
  return Math.round(Math.min(1200, 420 + 140 * Math.log10(1 + magnitude)));
}

/** Higher places start a little later, like a mechanical odometer. */
function delayForPlace(place: number): number {
  return Math.min(Math.max(place, 0) * 32, 128);
}

function buildNumber(
  value: number,
  locale: string,
  formatStyle: OdometerFormatStyle,
  currency: string | undefined,
  minimumFractionDigits: number | undefined,
  maximumFractionDigits: number | undefined,
  prefix: string,
  suffix: string,
): BuiltNumber {
  const plain = new Intl.NumberFormat(locale);
  const glyphs = Array.from({ length: 10 }, (_, digit) => plain.format(digit));
  const digitByGlyph = new Map(
    glyphs.map((glyph, digit) => [glyph, digit] as const),
  );

  if (!Number.isFinite(value)) {
    const raw = String(value);
    return {
      tokens: [{ kind: "static", key: "s0", char: raw }],
      text: raw,
      glyphs,
      valid: false,
    };
  }

  const options: Intl.NumberFormatOptions = { style: formatStyle };
  if (formatStyle === "currency") options.currency = currency ?? "EUR";
  if (minimumFractionDigits !== undefined) {
    options.minimumFractionDigits = minimumFractionDigits;
  }
  if (maximumFractionDigits !== undefined) {
    options.maximumFractionDigits = maximumFractionDigits;
  }

  const formatter = new Intl.NumberFormat(locale, options);
  const parts = formatter.formatToParts(value);
  const tokens: Token[] = [];

  const pushStatic = (char: string) => {
    tokens.push({ kind: "static", key: `s${tokens.length}`, char });
  };

  if (prefix) pushStatic(prefix);

  let integerCount = 0;
  for (const part of parts) {
    if (part.type === "integer") {
      integerCount += Array.from(part.value).length;
    }
  }

  let integerIndex = 0;
  let fractionIndex = 0;
  let valid = true;

  for (const part of parts) {
    if (part.type === "integer" || part.type === "fraction") {
      for (const glyph of Array.from(part.value)) {
        const digit = digitByGlyph.get(glyph);
        if (digit === undefined) {
          valid = false;
          pushStatic(glyph);
          continue;
        }
        if (part.type === "integer") {
          const place = integerCount - 1 - integerIndex;
          integerIndex += 1;
          tokens.push({
            kind: "digit",
            key: `d-i${place}`,
            slot: `i${place}`,
            digit,
            place,
          });
        } else {
          const index = fractionIndex;
          fractionIndex += 1;
          tokens.push({
            kind: "digit",
            key: `d-f${index}`,
            slot: `f${index}`,
            digit,
            place: 0,
          });
        }
      }
    } else if (part.value) {
      // minusSign, plusSign, group, decimal, currency, percentSign, literal…
      pushStatic(part.value);
    }
  }

  if (suffix) pushStatic(suffix);

  return {
    tokens,
    text: `${prefix}${formatter.format(value)}${suffix}`,
    glyphs,
    valid,
  };
}

export default function Odometer({
  value,
  locale = "es-ES",
  formatStyle = "decimal",
  currency,
  minimumFractionDigits,
  maximumFractionDigits,
  prefix = "",
  suffix = "",
  duration,
  className,
}: OdometerProps) {
  const built = useMemo(
    () =>
      buildNumber(
        value,
        locale,
        formatStyle,
        currency,
        minimumFractionDigits,
        maximumFractionDigits,
        prefix,
        suffix,
      ),
    [
      value,
      locale,
      formatStyle,
      currency,
      minimumFractionDigits,
      maximumFractionDigits,
      prefix,
      suffix,
    ],
  );

  const rootRef = useRef<HTMLSpanElement | null>(null);
  const stripsRef = useRef<Map<string, HTMLElement>>(new Map());
  const posRef = useRef<Map<string, number>>(new Map());
  const builtRef = useRef(built);
  const valueRef = useRef(value);
  const durationRef = useRef(duration);
  const prevValueRef = useRef(value);
  const mountedRef = useRef(false);
  const introDoneRef = useRef(false);

  builtRef.current = built;
  valueRef.current = value;
  durationRef.current = duration;

  function setInstant(el: HTMLElement, position: number) {
    el.style.transition = "none";
    el.style.transform = `translateY(${-position}em)`;
  }

  function clearInstant(el: HTMLElement) {
    el.style.removeProperty("transition");
    el.style.removeProperty("transition-duration");
    el.style.removeProperty("transition-delay");
  }

  function forceReflow() {
    void rootRef.current?.offsetHeight;
  }

  /**
   * Move every digit wheel to its next position.
   * `posRef` always stores the resting digit (0-9); during a roll a wheel can
   * temporarily sit on a copy of the glyph (position up to 19) and is
   * normalized on the next run, which shows the same glyph and is invisible.
   */
  function animateSlots(
    tokens: Token[],
    direction: 1 | -1,
    ms: number,
    fromZero: boolean,
  ) {
    const digits = tokens.filter(
      (token): token is DigitToken => token.kind === "digit",
    );
    const present = new Set(digits.map((token) => token.slot));
    for (const slot of Array.from(posRef.current.keys())) {
      if (!present.has(slot)) posRef.current.delete(slot);
    }

    const plan = digits.map((token) => {
      const prevDigit = posRef.current.get(token.slot);
      let start: number;
      let target: number;
      if (fromZero || prevDigit === undefined) {
        // Intro or a brand-new place: roll up from 0.
        start = 0;
        target = token.digit;
      } else if (direction > 0) {
        start = prevDigit;
        target = start + ((token.digit - prevDigit + 10) % 10);
      } else {
        start = prevDigit + 10;
        target = start - ((prevDigit - token.digit + 10) % 10);
      }
      return {
        token,
        el: stripsRef.current.get(token.slot),
        start,
        target,
      };
    });

    // 1. Put every strip at its start position with transitions off.
    for (const step of plan) {
      if (step.el) setInstant(step.el, step.start);
    }
    forceReflow();

    // 2. Animate to the target.
    for (const step of plan) {
      if (!step.el) continue;
      step.el.style.removeProperty("transition");
      step.el.style.transitionDuration = `${ms}ms`;
      step.el.style.transitionDelay = `${delayForPlace(step.token.place)}ms`;
      step.el.style.transform = `translateY(${-step.target}em)`;
      posRef.current.set(step.token.slot, step.token.digit);
    }
  }

  function rewindToZero() {
    const digits = builtRef.current.tokens.filter(
      (token): token is DigitToken => token.kind === "digit",
    );
    for (const token of digits) {
      const el = stripsRef.current.get(token.slot);
      if (el) setInstant(el, 0);
      posRef.current.set(token.slot, 0);
    }
    forceReflow();
    for (const el of stripsRef.current.values()) clearInstant(el);
  }

  function snapFinal() {
    const next = new Map<string, number>();
    for (const token of builtRef.current.tokens) {
      if (token.kind === "digit") next.set(token.slot, token.digit);
    }
    posRef.current = next;
    for (const [slot, el] of stripsRef.current) {
      const digit = next.get(slot);
      if (digit !== undefined) setInstant(el, digit);
    }
    forceReflow();
    for (const el of stripsRef.current.values()) clearInstant(el);
  }

  function runIntro() {
    if (prefersReducedMotion()) {
      introDoneRef.current = true;
      snapFinal();
      return;
    }
    animateSlots(
      builtRef.current.tokens,
      1,
      durationForChange(valueRef.current, durationRef.current),
      true,
    );
  }

  useIsoLayoutEffect(() => {
    const tokens = built.tokens;
    const digits = tokens.filter(
      (token): token is DigitToken => token.kind === "digit",
    );

    if (!mountedRef.current) {
      mountedRef.current = true;
      prevValueRef.current = value;

      if (!built.valid) {
        introDoneRef.current = true;
        return;
      }

      // First paint: the final value, without animation (matches SSR markup).
      for (const token of digits) {
        const el = stripsRef.current.get(token.slot);
        if (el) setInstant(el, token.digit);
        posRef.current.set(token.slot, token.digit);
      }
      forceReflow();
      for (const el of stripsRef.current.values()) clearInstant(el);

      if (prefersReducedMotion()) {
        introDoneRef.current = true;
        return;
      }

      const rect = rootRef.current?.getBoundingClientRect();
      const inView =
        !!rect &&
        rect.width > 0 &&
        rect.height > 0 &&
        rect.top < window.innerHeight &&
        rect.bottom > 0;

      if (inView) {
        introDoneRef.current = true;
        runIntro();
      } else {
        // Hidden below the fold: hold at zero until the observer sees it.
        rewindToZero();
      }
      return;
    }

    const previous = prevValueRef.current;
    prevValueRef.current = value;

    if (!built.valid) {
      introDoneRef.current = true;
      return;
    }

    if (prefersReducedMotion()) {
      introDoneRef.current = true;
      snapFinal();
      return;
    }

    if (!introDoneRef.current) {
      // Still waiting for its first appearance: keep everything at zero.
      rewindToZero();
      return;
    }

    if (value === previous) return;
    const direction: 1 | -1 = value > previous ? 1 : -1;
    animateSlots(
      tokens,
      direction,
      durationForChange(value - previous, duration),
      false,
    );
  }, [built, value, duration]);

  useEffect(() => {
    if (introDoneRef.current) return;
    const root = rootRef.current;
    if (!root) return;

    if (!("IntersectionObserver" in window)) {
      introDoneRef.current = true;
      runIntro();
      return;
    }

    const observer = new IntersectionObserver(
      (entries) => {
        if (!entries.some((entry) => entry.isIntersecting)) return;
        observer.disconnect();
        if (introDoneRef.current) return;
        introDoneRef.current = true;
        runIntro();
      },
      { threshold: 0.2 },
    );
    observer.observe(root);
    return () => observer.disconnect();
  }, []);

  const wheel = useMemo(
    () => Array.from({ length: WHEEL_GLYPHS }, (_, i) => built.glyphs[i % 10]),
    [built.glyphs],
  );

  return (
    <span
      ref={rootRef}
      className={className ? `odometer ${className}` : "odometer"}
    >
      <span className="sr-only">{built.text}</span>
      {built.tokens.map((token) => {
        if (token.kind !== "digit") {
          return (
            <span
              key={token.key}
              className="odometer-static"
              aria-hidden="true"
            >
              {token.char}
            </span>
          );
        }
        return (
          <span key={token.key} className="odometer-digit" aria-hidden="true">
            <span className="odometer-ghost">0</span>
            <span className="odometer-clip">
              <span
                ref={(el) => {
                  if (el) stripsRef.current.set(token.slot, el);
                  else stripsRef.current.delete(token.slot);
                }}
                className="odometer-strip"
                style={{ transform: `translateY(${-token.digit}em)` }}
              >
                {wheel.map((glyph, index) => (
                  <span key={index} className="odometer-glyph">
                    {glyph}
                  </span>
                ))}
              </span>
            </span>
          </span>
        );
      })}
    </span>
  );
}
