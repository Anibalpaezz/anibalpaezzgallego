import type { APIRoute } from "astro";
import { fetchTipSummary } from "@/lib/propinas";

export const prerender = false;

function json(
  data: unknown,
  status: number = 200,
  headers: Record<string, string> = {},
): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      ...headers,
    },
  });
}

export const GET: APIRoute = async () => {
  const summary = await fetchTipSummary();
  if (!summary) {
    return json({ ok: false, error: "Failed to load tip summary" }, 500);
  }
  return json({ ok: true, summary }, 200, {
    "Cache-Control": "public, max-age=60",
  });
};
