import type { APIRoute } from "astro";
import { getSecret } from "astro:env/server";
import { z } from "zod";
import { getRateLimiter, isRateLimited } from "@/lib/rate-limit";
import { supabaseAdmin } from "@/lib/supabase-server";

export const prerender = false;

const TURNSTILE_VERIFY_URL =
  "https://challenges.cloudflare.com/turnstile/v0/siteverify";
const EMAILJS_SEND_URL = "https://api.emailjs.com/api/v1.0/email/send";

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const contactSchema = z.object({
  name: z.string().trim().min(2).max(100),
  email: z.string().trim().max(254).regex(EMAIL_REGEX),
  subject: z.string().trim().min(3).max(150),
  message: z.string().trim().min(10).max(1000),
  turnstileToken: z.string().trim().min(1),
});

interface ContactBody extends Record<string, unknown> {
  website?: unknown;
}

function json(
  data: unknown,
  status: number = 200,
  headers: Record<string, string> = {},
): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", ...headers },
  });
}

export const POST: APIRoute = async ({ request }) => {
  if (
    request.headers.get("content-type")?.includes("application/json") !== true
  ) {
    return json(
      { ok: false, error: "Content-Type must be application/json" },
      400,
    );
  }

  // Rate limit before touching the body.
  const ip = request.headers.get("cf-connecting-ip") ?? "";
  if (await isRateLimited(getRateLimiter("CONTACT_LIMITER"), ip)) {
    return json({ ok: false, error: "Too many requests" }, 429, {
      "Retry-After": "60",
    });
  }

  let body: ContactBody;
  try {
    body = (await request.json()) as ContactBody;
  } catch {
    return json({ ok: false, error: "Invalid input" }, 400);
  }

  // Honeypot: bots fill the hidden `website` field. Pretend success so they
  // do not learn that they were detected.
  if (typeof body.website === "string" && body.website.trim().length > 0) {
    return json({ ok: true }, 200);
  }

  const parsed = contactSchema.safeParse(body);
  if (!parsed.success) {
    return json({ ok: false, error: "Invalid input" }, 400);
  }

  const { name, email, subject, message, turnstileToken } = parsed.data;

  // Secrets are read at request time (never at module import) so they can be
  // rotated through `wrangler secret put` / `.dev.vars` without a rebuild.
  const turnstileSecret = getSecret("TURNSTILE_SECRET_KEY");
  if (!turnstileSecret) {
    console.error("[contact] TURNSTILE_SECRET_KEY is not configured");
    return json({ ok: false, error: "Verification unavailable" }, 502);
  }

  const verifyBody = new URLSearchParams({
    secret: turnstileSecret,
    response: turnstileToken,
  });
  if (ip) verifyBody.set("remoteip", ip);

  try {
    const verifyResponse = await fetch(TURNSTILE_VERIFY_URL, {
      method: "POST",
      body: verifyBody,
    });

    if (!verifyResponse.ok) {
      console.error(
        `[contact] Turnstile siteverify returned ${verifyResponse.status}`,
      );
      return json({ ok: false, error: "Verification unavailable" }, 502);
    }

    const result = (await verifyResponse.json()) as { success?: boolean };
    if (result.success !== true) {
      return json({ ok: false, error: "Verification failed" }, 403);
    }
  } catch (error) {
    console.error("[contact] Turnstile siteverify request failed", error);
    return json({ ok: false, error: "Verification unavailable" }, 502);
  }

  // Persist the message. Errors are logged, never returned to the client.
  let inserted = false;
  try {
    const { error } = await supabaseAdmin.from("contacts").insert({
      name,
      email,
      subject,
      message,
    });
    if (error) {
      console.error("[contact] failed to insert contact:", error.message);
    } else {
      inserted = true;
    }
  } catch (error) {
    console.error("[contact] failed to insert contact", error);
  }

  // Send the notification through the EmailJS REST API. Missing credentials
  // are only a warning: the database row may still have been written.
  const serviceId = getSecret("EMAILJS_SERVICE_ID");
  const templateId = getSecret("EMAILJS_TEMPLATE_ID");
  const publicKey = getSecret("EMAILJS_PUBLIC_KEY");
  const privateKey = getSecret("EMAILJS_PRIVATE_KEY");

  let emailed = false;
  if (serviceId && templateId && publicKey && privateKey) {
    try {
      const emailResponse = await fetch(EMAILJS_SEND_URL, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          service_id: serviceId,
          template_id: templateId,
          user_id: publicKey,
          accessToken: privateKey,
          template_params: {
            from_name: name,
            from_email: email,
            subject,
            message,
          },
        }),
      });

      if (emailResponse.ok) {
        emailed = true;
      } else {
        console.error(`[contact] EmailJS returned ${emailResponse.status}`);
      }
    } catch (error) {
      console.error("[contact] EmailJS request failed", error);
    }
  } else {
    console.warn("[contact] EmailJS credentials are incomplete; skipping email");
  }

  // Only fail when neither channel could deliver the message.
  if (!inserted && !emailed) {
    return json({ ok: false, error: "Failed to send message" }, 500);
  }

  return json({ ok: true }, 200);
};
