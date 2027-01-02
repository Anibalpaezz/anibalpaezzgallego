# Aníbal Páez Gallego — Portfolio

Personal portfolio website for Aníbal Páez Gallego, a full-stack developer
specializing in React, TypeScript, Node.js, PostgreSQL and Supabase.

Production: <https://anibalpaezzgallego.com>

## Tech stack

- **Framework:** [Astro 7](https://astro.build/) (static-site generation,
  `@astrojs/cloudflare` adapter — every route is prerendered except the on-demand
  endpoints `/api/consent`, `/api/contact` and `/api/propina-*`, which run as a
  Cloudflare Worker with static assets) with React islands (`@astrojs/react`) on
  the `/blog`, `/contact`, GitHub heatmap, delivery-tips card/viewer and
  cookie-consent UI.
- **Styling:** Tailwind CSS v4 (via `@tailwindcss/vite`) with a custom
  light/dark HSL theme, seasonal accent themes (spring/summer/autumn/winter,
  resolved from `localStorage` or the current date in `src/lib/seasonTheme.ts`)
  and hand-written utilities in `src/styles/global.css`. A Christmas snowfall
  (`src/scripts/snow.ts`, detection in `src/lib/christmas.ts`) runs
  automatically from December 1st to January 6th.
- **i18n:** 5 locales — `es` (default), `en`, `fr`, `de`, `zh`. Copy lives in
  `src/lib/translations.ts` and is read at build time with `t(lang, key)`
  (`.astro` pages) and at runtime with `LanguageContext` (React islands).
- **Data / services:**
  - Supabase — contact form submissions (written by `/api/contact`), the
    cookie-consent log (`cookie_consent_log`) and the delivery-tips
    summary/viewer (`propinas`)
  - Cloudflare Turnstile — contact form bot protection (server-side Siteverify)
  - EmailJS — contact form email delivery through its REST API (server-side)
  - GitHub API — contribution calendar and profile stats (commits, repos,
    streaks, languages), fetched at build time into `src/data/github-stats.json`
    and rendered by the heatmap island on `/about`
  - dev.to API — blog feed
- **SEO:** per-locale meta tags, canonical URLs, Open Graph/Twitter cards,
  JSON-LD (Person + WebSite) and a generated sitemap (`@astrojs/sitemap`,
  excluding the duplicate `/es/` paths since Spanish is served at the root).

## Project structure

```
src/
├── components/
│   ├── Nav.astro            # Top navigation (SSR-rendered, no React)
│   ├── Footer.astro
│   ├── content/             # Page bodies: HomeContent, AboutContent, ...
│   └── ui/                  # shadcn-style components (only the ones in use)
├── data/
│   └── github-stats.json    # Generated at build time by scripts/fetch-github-stats.mjs
├── integrations/supabase/   # Browser client (client.ts) + generated DB types
├── layouts/
│   └── BaseLayout.astro     # Shared <head>: SEO, fonts, analytics, shell
├── pages/
│   ├── *.astro              # Spanish routes at the root (e.g. /about, /resume)
│   ├── 404.astro            # Locale detected from the URL path
│   ├── api/                 # On-demand endpoints (consent, contact, propinas)
│   └── [lang]/*.astro       # Localized routes (e.g. /en/about)
├── react/
│   ├── pages/               # Blog.tsx and Contact.tsx page islands
│   └── *.tsx                # CookieConsent, GithubHeatmap, TipSummary, …
├── contexts/                # LanguageContext, ThemeContext (React islands)
├── hooks/                   # use-toast (used by the contact island)
├── lib/
│   ├── translations.ts      # All UI copy for the 5 locales
│   ├── t.ts                 # t(), SEO/canonical helpers
│   ├── seasonTheme.ts       # Seasonal accent theme resolution
│   ├── github-stats.ts      # Typed access to github-stats.json
│   ├── rate-limit.ts        # Cloudflare Workers rate-limit helper
│   └── supabase-server.ts   # Service-role client (server-only)
├── scripts/
│   └── app.ts               # Vanilla JS: theme, mobile menu, cookie banner…
├── styles/global.css        # Tailwind v4 entry + custom theme/animations
└── types/global.d.ts        # Window globals used by inline scripts
```

## Commands

| Command                | Action                                                                                    |
| :--------------------- | :---------------------------------------------------------------------------------------- |
| `npm install`          | Install dependencies                                                                      |
| `npm run dev`          | Start the dev server at `localhost:4321`                                                  |
| `npm run build`        | Build the production site to `./dist/` (runs the GitHub stats fetch first via `prebuild`) |
| `npm run stats`        | Refresh `src/data/github-stats.json` manually                                             |
| `npm run preview`      | Preview the production build locally                                                      |
| `npm run check`        | Run `astro check` (TypeScript diagnostics)                                                |
| `npm run format`       | Format the whole repo with Prettier                                                       |
| `npm run format:check` | Check formatting without modifying files                                                  |

## GitHub stats & heatmap

`scripts/fetch-github-stats.mjs` runs automatically before every build
(`prebuild`) and writes `src/data/github-stats.json`: contribution calendar,
total contributions, current/longest streaks, repos, followers, stars, total
commits and language breakdown for `@Anibalpaezz`. It uses the GraphQL API when
`GITHUB_TOKEN` is set (required for calendar data) and falls back to the public
REST API otherwise. `/about` renders the data through the `GithubHeatmap`
island plus stat cards.

## Seasonal snowfall

During the Christmas season (December 10 – January 10, Europe/Madrid) the site
automatically enables a discreet interactive snowfall (`src/scripts/snow.ts`,
detection in `src/lib/christmas.ts`), together with icicles and little hanging
lights on the navbar (`src/scripts/christmas-decor.ts`):

- A generous layer of small, slow flakes falls across the page on a fixed
  canvas.
- Snow settles and builds up continuously on the top edge of any element marked
  with `data-snow` (optional value caps the peak height in px, e.g.
  `data-snow="8"`). Each surface gets its own uneven drifts and texture, so the
  layer keeps volume instead of flattening into a strip.
- Moving the pointer pushes flakes and settled snow; dragging across snow (or an
  existing snowball) rolls a growing snowball with a visible rolling texture
  that can be picked up, thrown, bounces, melts, and bursts on a hard landing.
  The page borders act as walls that shatter the ball back into falling snow.
- When too much snow piles up, Santa flies in on his sleigh from the top of the
  screen, glides along the snowy surfaces clearing the caps, swoops between
  them dropping wrapped gifts, and finally flies off across the page.
- It respects `prefers-reduced-motion` (disabled), adapts to light/dark themes,
  and pauses while the tab is hidden. A snowflake button in the nav
  (visible only during the season) turns it off/on and remembers the choice in
  `localStorage` (`snow_enabled`).
- Preview/test any time of year with `?snow=1` (or force off with `?snow=0`).

## Environment variables

See `.env.example` for a documented template. Copy it to `.env` (git-ignored)
for local development, or configure the following on your Cloudflare Worker:

```
PUBLIC_SUPABASE_PROJECT_ID
PUBLIC_SUPABASE_URL
PUBLIC_SUPABASE_PUBLISHABLE_KEY
PUBLIC_TURNSTILE_SITE_KEY     # public, build-time
SUPABASE_SERVICE_ROLE_KEY     # server-only — NEVER prefix with PUBLIC_
TURNSTILE_SECRET_KEY          # server-only Worker secret
EMAILJS_SERVICE_ID            # server-only Worker secret
EMAILJS_TEMPLATE_ID           # server-only Worker secret
EMAILJS_PUBLIC_KEY            # server-only Worker secret
EMAILJS_PRIVATE_KEY           # server-only Worker secret
GITHUB_TOKEN                  # optional, build-time only (see .env.example)
```

Runtime secrets (`SUPABASE_SERVICE_ROLE_KEY`, `TURNSTILE_SECRET_KEY` and the
`EMAILJS_*` values) are Cloudflare Worker Secrets: create them with
`npx wrangler secret put <NAME>` for production and put them in `.dev.vars` (or
`.env`) locally. They are read at request time with `getSecret()` and must never
be prefixed with `PUBLIC_` or referenced from client code.

`SUPABASE_SERVICE_ROLE_KEY` is read only by `src/lib/supabase-server.ts` (used by
`/api/consent`, `/api/contact` and the `/api/propina-*` endpoints).
`PUBLIC_TURNSTILE_SITE_KEY` is embedded in the browser bundle so the widget can
render. `GITHUB_TOKEN` (optional, used at build time by
`scripts/fetch-github-stats.mjs`) is a build-time secret too.

## Cookie consent

`/api/consent` records a visitor's choice in the `cookie_consent_log` table
(which must already exist in Supabase). The banner is a React island
(`src/react/CookieConsent.tsx`) mounted in `BaseLayout`.

Flow:

1. First visit → no `cookie_consent_id` cookie → the banner appears with
   **Accept all**, **Reject all** and **Customize** (checkboxes for analytics,
   marketing and preferences; necessary is always on).
2. A choice calls `POST /api/consent`. The worker rate-limits requests per
   `cf-connecting-ip` (10 requests/minute through the `CONSENT_LIMITER` binding,
   answering `429` with `Retry-After: 60`), derives the visitor's IP from
   `cf-connecting-ip` and the `user-agent`, and inserts the row directly into
   Supabase with the service-role key. `anonymous_id` is a UUID stored in the
   `cookie_consent_id` cookie (Max-Age 1 year, SameSite=Lax) and reused on every
   submission.
3. The "Configurar cookies" button in the footer re-opens the panel at any
   time (fired via the `open-cookie-settings` event) and writes a new row with
   `consent_method = 'settings_panel'` (`custom` or `withdrawn`).
4. When a change to the policy invalidates existing consents, bump
   `COOKIE_POLICY_VERSION` in `src/lib/consent.ts`. It is sent on every request.

Third-party analytics scripts are loaded only after the visitor grants
analytics consent. The Vercel Analytics / Speed Insights loaders were removed
during the Cloudflare migration; add a provider in
`src/lib/consent-client.ts` (gated on `analytics_cookies`) if you need one.

### Testing locally

- `npm run dev`, open the site and delete the `cookie_consent_id` cookie to see
  the banner again.
- To verify the API write to Supabase, either accept/reject in the UI and check
  the `cookie_consent_log` table, or `curl` it directly:

  ```
  curl -X POST http://localhost:4321/api/consent \
    -H "Content-Type: application/json" \
    -d '{"anonymous_id":"550e8400-e29b-41d4-a716-446655440000","necessary_cookies":true,"analytics_cookies":true,"marketing_cookies":false,"preferences_cookies":true,"consent_action":"accept_all","consent_method":"banner"}'
  ```

  In local dev there is no Cloudflare proxy, so `cf-connecting-ip` is empty and
  the stored `ip_address` is `null` (the rate limiter also fails open). To
  simulate the header add it explicitly:

  ```
  curl -X POST http://localhost:4321/api/consent \
    -H "Content-Type: application/json" \
    -H "cf-connecting-ip: 203.0.113.10" \
    -d '{"anonymous_id":"af0bd4ec-9b1e-4b2a-b6c2-3c1f2d9d8e7f","necessary_cookies":true,"analytics_cookies":false,"marketing_cookies":false,"preferences_cookies":false,"consent_action":"reject_all","consent_method":"settings_panel"}'
  ```

  The endpoint stores that IP as `ip_address`.

- Invalid `consent_action` / `consent_method` return `400` with a clear error,
  instead of throwing a DB `CHECK` constraint violation.

## Contact form

`/contact` renders the `Contact` React island. Submission is handled by the
on-demand `POST /api/contact` endpoint:

1. Rejects non-JSON bodies (`400`) and applies the `CONTACT_LIMITER` rate limit
   per `cf-connecting-ip` (3 requests/minute, `429` with `Retry-After: 60`).
2. Returns `200` silently when the honeypot field `website` is filled.
3. Validates `name` (2–100), `email` (valid, max 254), `subject` (3–150) and
   `message` (10–1000) with Zod, and requires a non-empty `turnstileToken`
   (`400` otherwise).
4. Verifies the token against the Turnstile Siteverify API with
   `TURNSTILE_SECRET_KEY` and the visitor IP (`403` on failure, `502` if the
   verification service is unreachable).
5. Inserts the message into `contacts` and sends the notification through the
   EmailJS REST API using the server-only `EMAILJS_*` credentials. `500` is
   returned only when both the database insert and the email fail; internal
   errors are logged but never returned to the client.

The widget is rendered explicitly from `PUBLIC_TURNSTILE_SITE_KEY`
(`appearance: "interaction-only"`, theme taken from the `<html>` `dark`/`light`
class, language mapped from the active locale). If the site key is missing the
widget is not rendered, a warning is logged and submissions fail with the
generic error toast. The 60-second cooldown in `localStorage` is only a UX
convenience; the real limit is enforced server-side.

## Delivery tips viewer (`propinas`)

The Projects page shows a card with a summary of the tips recorded while working
as a delivery driver (total, count, average, max and breakdown by shift), with a
link to a public viewer at `/propinas` (localized variants under `/en/propinas`,
etc.). Both are React islands (`src/react/TipSummary.tsx`,
`src/react/PropinasViewer.tsx`) that read data from two on-demand endpoints:

- `GET /api/propina-summary` → aggregate statistics
- `GET /api/propina-records?page=1&perPage=25&turno=...&metodo=...` → paginated,
  filterable records (`turno`: `mañana|tarde|noche`, `metodo`:
  `efectivo|tarjeta`)

Both endpoints use `src/lib/propinas.ts` with the service-role key, so the
`propinas` table can stay fully private (no RLS policies required). The public
viewer never exposes the `direccion` column. Expected schema:

```sql
CREATE TABLE propinas (
    id INT GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
    fecha TIMESTAMPTZ NOT NULL,
    turno TEXT CHECK (turno IN ('mañana', 'tarde', 'noche')),
    cantidad NUMERIC(6,2) NOT NULL CHECK (cantidad >= 0),
    metodo_pago TEXT CHECK (metodo_pago IN ('efectivo', 'tarjeta')),
    direccion TEXT,
    clima TEXT,
    notas TEXT
);
```

## Deploying

The site is deployed on Cloudflare Workers with static assets from the `main`
branch: build with `npm run build` and deploy the generated Worker with
`npx wrangler deploy` (or through the Cloudflare Git integration).
`wrangler.jsonc` keeps `PUBLIC_SUPABASE_URL` in `vars` and declares the
`ratelimits` bindings used by the API endpoints (`CONSENT_LIMITER`: 10 requests
per 60 s; `CONTACT_LIMITER`: 3 requests per 60 s). The production origin is set
in `astro.config.mjs` (`site`, currently `https://anibalpaezzgallego.com`) and is
used for canonical tags, the sitemap and `robots.txt` — update it there if the
domain changes.

### Missing assets

- `public/photos/og-image.png` — Open Graph social preview image (1200×630,
  PNG). Until it's added, social links point to a 404; add the file and
  redeploy.

## Notes

- The blog and contact pages are React islands by design; unifying the two
  i18n paths (`t()` vs `LanguageContext`) is a deliberately deferred
  architectural change.
- `inlineStylesheets` is set to `"always"` in `astro.config.mjs`.
