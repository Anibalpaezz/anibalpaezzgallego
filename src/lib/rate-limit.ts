/**
 * Cloudflare Workers Rate Limiting helper.
 *
 * The bindings are declared in `wrangler.jsonc` under `ratelimits` and exposed
 * on the Worker environment. The Astro Cloudflare adapter makes that
 * environment available through `cloudflare:workers`.
 */
import { env } from "cloudflare:workers";

export interface RateLimitBinding {
  limit(options: { key: string }): Promise<{ success: boolean }>;
}

function isRateLimitBinding(value: unknown): value is RateLimitBinding {
  return (
    typeof value === "object" &&
    value !== null &&
    typeof (value as { limit?: unknown }).limit === "function"
  );
}

/** Looks up a rate-limiting binding by its `wrangler.jsonc` name. */
export function getRateLimiter(name: string): RateLimitBinding | undefined {
  const limiter = env[name];
  return isRateLimitBinding(limiter) ? limiter : undefined;
}

/**
 * Returns `true` when the caller identified by `key` has exceeded the limit.
 *
 * Fails open: a missing/empty key or an unavailable binding never blocks a
 * request (a warning is logged instead).
 */
export async function isRateLimited(
  limiter: unknown,
  key: string,
): Promise<boolean> {
  // An empty key cannot identify a caller, so it must not share a single
  // bucket for every anonymous request.
  if (!key) return false;

  if (!isRateLimitBinding(limiter)) {
    console.warn("[rate-limit] binding is not configured; allowing request");
    return false;
  }

  try {
    const { success } = await limiter.limit({ key });
    return !success;
  } catch (error) {
    console.warn("[rate-limit] limit() failed; allowing request", error);
    return false;
  }
}
