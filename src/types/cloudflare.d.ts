/**
 * Minimal typing for the Cloudflare Workers module.
 *
 * The Astro Cloudflare adapter exposes Worker bindings (including the
 * `ratelimits` entries from `wrangler.jsonc`) through `cloudflare:workers`.
 * The repo does not run `wrangler types`, so this declaration keeps
 * `astro check` happy without committing a generated file.
 */
declare module "cloudflare:workers" {
  export const env: Record<string, unknown>;
}
