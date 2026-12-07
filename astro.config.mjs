// @ts-check
import { defineConfig, envField } from "astro/config";

import react from "@astrojs/react";

import tailwindcss from "@tailwindcss/vite";

import sitemap from "@astrojs/sitemap";

import cloudflare from "@astrojs/cloudflare";

// https://astro.build/config
export default defineConfig({
  // Production origin. Canonical tags, og:url, robots.txt and the sitemap all
  // derive from this. Update here if the domain changes.
  site: "https://anibalpaezzgallego.com",

  // Default `output: "static"`: every route is prerendered (static) except the
  // endpoints that opt out with `export const prerender = false` (e.g.
  // /api/consent), which run on demand. On Cloudflare Pages the non-prerendered
  // routes become Pages Functions.
  adapter: cloudflare({}),

  // Type-safe environment variables. `SUPABASE_SERVICE_ROLE_KEY` is a runtime
  // secret: on Cloudflare the adapter reads it from the Worker environment
  // (wrangler secret / .dev.vars) instead of inlining it at build time.
  env: {
    schema: {
      PUBLIC_SUPABASE_URL: envField.string({
        context: "server",
        access: "public",
      }),
      SUPABASE_SERVICE_ROLE_KEY: envField.string({
        context: "server",
        access: "secret",
      }),
      TURNSTILE_SECRET_KEY: envField.string({
        context: "server",
        access: "secret",
      }),
      EMAILJS_SERVICE_ID: envField.string({
        context: "server",
        access: "secret",
      }),
      EMAILJS_TEMPLATE_ID: envField.string({
        context: "server",
        access: "secret",
      }),
      EMAILJS_PUBLIC_KEY: envField.string({
        context: "server",
        access: "secret",
      }),
      EMAILJS_PRIVATE_KEY: envField.string({
        context: "server",
        access: "secret",
      }),
    },
  },

  integrations: [
    react(),
    // Generates sitemap-0.xml + sitemap-index.xml from the built pages.
    // The default locale (es) is served at bare paths (/, /about, ...), so the
    // duplicated /es/ variants are excluded to avoid duplicate URLs in the index.
    sitemap({
      filter: (page) => !page.includes("/es/"),
    }),
  ],

  build: {
    inlineStylesheets: "always",
  },

  vite: {
    plugins: [tailwindcss()],
  },
});
