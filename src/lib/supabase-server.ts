/**
 * Server-only Supabase client.
 *
 * Uses the SUPABASE_SERVICE_ROLE_KEY, which must NEVER be prefixed with
 * `PUBLIC_` and must never be referenced from any module that gets bundled for
 * the browser. This file is only imported by server-side code (API routes).
 *
 * Secrets are read at runtime through `astro:env/server`. The Cloudflare
 * adapter wires `astro:env` to the Worker environment (`cloudflare:workers`),
 * so the secret set with `wrangler secret put` (or `.dev.vars` locally) is
 * available without being inlined into the build.
 */
import { createClient } from "@supabase/supabase-js";
import { getSecret, PUBLIC_SUPABASE_URL } from "astro:env/server";
import type { Database } from "@/integrations/supabase/types";

const SERVICE_ROLE_KEY = getSecret("SUPABASE_SERVICE_ROLE_KEY");

if (!PUBLIC_SUPABASE_URL) {
  throw new Error(
    "[supabase-server] Missing required environment variable: PUBLIC_SUPABASE_URL",
  );
}

if (!SERVICE_ROLE_KEY) {
  throw new Error(
    "[supabase-server] Missing required environment variable: SUPABASE_SERVICE_ROLE_KEY",
  );
}

export const supabaseAdmin = createClient<Database>(
  PUBLIC_SUPABASE_URL,
  SERVICE_ROLE_KEY,
  {
    auth: {
      autoRefreshToken: false,
      persistSession: false,
    },
  },
);
