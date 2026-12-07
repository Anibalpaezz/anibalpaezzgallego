import {
  useEffect,
  useRef,
  useState,
  type ChangeEvent,
  type FocusEvent,
  type SubmitEvent,
} from "react";
import { Loader2, Mail, Send } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { useToast } from "@/hooks/use-toast";
import { useLanguage } from "@/contexts/LanguageContext";
import { cn } from "@/lib/utils";
import { z } from "zod";

const TURNSTILE_SITE_KEY = import.meta.env.PUBLIC_TURNSTILE_SITE_KEY as
  | string
  | undefined;
const TURNSTILE_SCRIPT_SRC =
  "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";

const COOLDOWN_SECONDS = 60;
const LAST_SUBMIT_KEY = "contact_last_submit";

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// The Turnstile script is injected at most once per page load.
let turnstileScriptPromise: Promise<void> | null = null;

function loadTurnstileScript(): Promise<void> {
  if (typeof window === "undefined") return Promise.resolve();
  if (window.turnstile) return Promise.resolve();
  if (turnstileScriptPromise) return turnstileScriptPromise;

  turnstileScriptPromise = new Promise<void>((resolve, reject) => {
    const existing = document.querySelector<HTMLScriptElement>(
      `script[src="${TURNSTILE_SCRIPT_SRC}"]`,
    );

    if (existing) {
      existing.addEventListener("load", () => resolve(), { once: true });
      existing.addEventListener(
        "error",
        () => reject(new Error("Turnstile script failed to load")),
        { once: true },
      );
      return;
    }

    const script = document.createElement("script");
    script.src = TURNSTILE_SCRIPT_SRC;
    script.async = true;
    script.defer = true;
    script.addEventListener("load", () => resolve(), { once: true });
    script.addEventListener(
      "error",
      () => reject(new Error("Turnstile script failed to load")),
      { once: true },
    );
    document.head.appendChild(script);
  });

  return turnstileScriptPromise;
}

function getDocumentTheme(): "light" | "dark" {
  if (typeof document === "undefined") return "light";
  return document.documentElement.classList.contains("dark") ? "dark" : "light";
}

function getTurnstileLanguage(language: string): string {
  return language === "zh" ? "zh-cn" : language;
}

function getRemainingCooldown(): number {
  try {
    const raw = localStorage.getItem(LAST_SUBMIT_KEY);
    if (!raw) return 0;
    const lastSubmit = parseInt(raw, 10);
    if (isNaN(lastSubmit)) return 0;
    const elapsed = Math.floor((Date.now() - lastSubmit) / 1000);
    return Math.max(0, COOLDOWN_SECONDS - elapsed);
  } catch {
    return 0;
  }
}

function markSubmitted() {
  try {
    localStorage.setItem(LAST_SUBMIT_KEY, String(Date.now()));
  } catch {}
}

const initialFormData = {
  name: "",
  email: "",
  subject: "",
  message: "",
  website: "",
};

const Contact = () => {
  const { t, language } = useLanguage();
  const { toast } = useToast();

  const [isSubmitting, setIsSubmitting] = useState(false);
  const [formData, setFormData] = useState(initialFormData);
  const [touched, setTouched] = useState<Record<string, boolean>>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [turnstileToken, setTurnstileToken] = useState("");
  const [theme, setTheme] = useState<"light" | "dark">(getDocumentTheme);
  const turnstileContainerRef = useRef<HTMLDivElement | null>(null);
  const turnstileWidgetIdRef = useRef<string | null>(null);

  useEffect(() => {
    const observer = new MutationObserver(() => setTheme(getDocumentTheme()));
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["class"],
    });
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (!TURNSTILE_SITE_KEY) {
      console.warn(
        "[contact] PUBLIC_TURNSTILE_SITE_KEY is not configured; Turnstile is disabled",
      );
      return;
    }

    const container = turnstileContainerRef.current;
    if (!container) return;

    let cancelled = false;

    loadTurnstileScript()
      .then(() => {
        if (cancelled || !window.turnstile) return;

        if (turnstileWidgetIdRef.current) {
          try {
            window.turnstile.remove(turnstileWidgetIdRef.current);
          } catch {}
          turnstileWidgetIdRef.current = null;
        }

        container.innerHTML = "";
        setTurnstileToken("");
        turnstileWidgetIdRef.current = window.turnstile.render(container, {
          sitekey: TURNSTILE_SITE_KEY,
          theme,
          language: getTurnstileLanguage(language),
          appearance: "interaction-only",
          callback: (token) => setTurnstileToken(token),
          "expired-callback": () => setTurnstileToken(""),
          "error-callback": () => setTurnstileToken(""),
        });
      })
      .catch((error) => {
        console.warn("[contact] failed to load Turnstile", error);
      });

    return () => {
      cancelled = true;
      if (window.turnstile && turnstileWidgetIdRef.current) {
        try {
          window.turnstile.remove(turnstileWidgetIdRef.current);
        } catch {}
      }
      turnstileWidgetIdRef.current = null;
      container.innerHTML = "";
    };
  }, [language, theme]);

  const resetTurnstile = () => {
    setTurnstileToken("");
    if (
      typeof window !== "undefined" &&
      window.turnstile &&
      turnstileWidgetIdRef.current
    ) {
      try {
        window.turnstile.reset(turnstileWidgetIdRef.current);
      } catch {}
    }
  };

  const contactSchema = z.object({
    name: z
      .string()
      .trim()
      .max(100, { message: t("contact.validation.nameMax") })
      .superRefine((val, ctx) => {
        if (val.length === 0) {
          ctx.addIssue({
            code: "custom",
            message: t("contact.validation.nameRequired"),
          });
        } else if (val.length < 2) {
          ctx.addIssue({
            code: "custom",
            message: t("contact.validation.nameMin"),
          });
        }
      }),
    email: z
      .string()
      .trim()
      .superRefine((val, ctx) => {
        if (val.length === 0) {
          ctx.addIssue({
            code: "custom",
            message: t("contact.validation.emailRequired"),
          });
        } else if (!EMAIL_REGEX.test(val)) {
          ctx.addIssue({
            code: "custom",
            message: t("contact.validation.emailInvalid"),
          });
        }
      }),
    subject: z
      .string()
      .trim()
      .max(150, { message: t("contact.validation.subjectMax") })
      .superRefine((val, ctx) => {
        if (val.length === 0) {
          ctx.addIssue({
            code: "custom",
            message: t("contact.validation.subjectRequired"),
          });
        } else if (val.length < 3) {
          ctx.addIssue({
            code: "custom",
            message: t("contact.validation.subjectMin"),
          });
        }
      }),
    message: z
      .string()
      .trim()
      .max(1000, { message: t("contact.validation.messageMax") })
      .superRefine((val, ctx) => {
        if (val.length === 0) {
          ctx.addIssue({
            code: "custom",
            message: t("contact.validation.messageRequired"),
          });
        } else if (val.length < 10) {
          ctx.addIssue({
            code: "custom",
            message: t("contact.validation.messageMin"),
          });
        }
      }),
  });

  const getFieldError = (name: string, value: string): string | undefined => {
    const fieldSchema = contactSchema.shape[
      name as keyof typeof contactSchema.shape
    ];
    const result = fieldSchema.safeParse(value);
    if (result.success) return undefined;
    return result.error.issues[0]?.message;
  };

  const handleChange = (
    e: ChangeEvent<HTMLInputElement | HTMLTextAreaElement>,
  ) => {
    const { name, value } = e.target;
    setFormData((prev) => ({ ...prev, [name]: value }));
    if (touched[name]) {
      setErrors((prev) => ({ ...prev, [name]: getFieldError(name, value) ?? "" }));
    }
  };

  const handleBlur = (
    e: FocusEvent<HTMLInputElement | HTMLTextAreaElement>,
  ) => {
    const { name, value } = e.target;
    setTouched((prev) => ({ ...prev, [name]: true }));
    setErrors((prev) => ({ ...prev, [name]: getFieldError(name, value) ?? "" }));
  };

  const resetForm = () => {
    setFormData(initialFormData);
    setTouched({});
    setErrors({});
  };

  const handleSubmit = async (e: SubmitEvent<HTMLFormElement>) => {
    e.preventDefault();

    // Honeypot anti-spam: bots fill this hidden field; reject silently.
    if (formData.website) {
      return;
    }

    const remaining = getRemainingCooldown();
    if (remaining > 0) {
      toast({
        title: t("contact.cooldown").replace("{n}", String(remaining)),
        variant: "destructive",
        duration: 4000,
      });
      return;
    }

    setTouched({ name: true, email: true, subject: true, message: true });

    let validatedData: z.infer<typeof contactSchema>;
    try {
      validatedData = contactSchema.parse(formData);
    } catch (error) {
      if (error instanceof z.ZodError) {
        const fieldErrors: Record<string, string> = {};
        error.issues.forEach((err) => {
          if (err.path[0]) fieldErrors[err.path[0].toString()] = err.message;
        });
        setErrors(fieldErrors);
      }
      return;
    }

    if (!turnstileToken) {
      toast({
        title: t("contact.error"),
        variant: "destructive",
        duration: 5000,
      });
      return;
    }

    setIsSubmitting(true);

    try {
      const response = await fetch("/api/contact", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: validatedData.name,
          email: validatedData.email,
          subject: validatedData.subject,
          message: validatedData.message,
          website: formData.website,
          turnstileToken,
        }),
      });

      if (response.ok) {
        toast({ title: t("contact.success"), duration: 5000 });
        resetForm();
        markSubmitted();
      } else if (response.status === 429) {
        toast({
          title: t("contact.cooldown").replace("{n}", "60"),
          variant: "destructive",
          duration: 4000,
        });
      } else {
        toast({
          title: t("contact.error"),
          variant: "destructive",
          duration: 5000,
        });
      }
    } catch {
      toast({
        title: t("contact.error"),
        variant: "destructive",
        duration: 5000,
      });
    } finally {
      setIsSubmitting(false);
      resetTurnstile();
    }
  };

  const fieldStyle = (name: string) =>
    cn(
      errors[name] && touched[name] && "border-destructive focus-visible:ring-destructive",
      !errors[name] && touched[name] && "border-green-500 dark:border-green-400",
    );

  const showError = (name: string) => Boolean(errors[name] && touched[name]);

  return (
    <div className="min-h-screen py-24">
      <div className="container mx-auto px-4">
        <div className="max-w-3xl mx-auto text-center mb-16 animate-fade-in">
          <div className="w-16 h-16 bg-gradient-primary rounded-full flex items-center justify-center mx-auto mb-6">
            <Mail className="h-8 w-8 text-white" />
          </div>
          <h1 className="text-4xl md:text-5xl font-display mb-4">
            {t("contact.title")}
          </h1>
          <p className="text-xl text-muted-foreground">
            {t("contact.subtitle")}
          </p>
        </div>

        <div className="max-w-2xl mx-auto">
          <Card className="animate-slide-up">
            <CardContent className="pt-6">
              <form onSubmit={handleSubmit} className="space-y-6" noValidate>
                <div className="space-y-2">
                  <Label htmlFor="name">{t("contact.name")}</Label>
                  <Input
                    id="name"
                    name="name"
                    value={formData.name}
                    onChange={handleChange}
                    onBlur={handleBlur}
                    placeholder={t("contact.namePlaceholder")}
                    autoComplete="name"
                    aria-required="true"
                    aria-invalid={showError("name") || undefined}
                    aria-describedby={
                      showError("name") ? "name-error" : undefined
                    }
                    className={fieldStyle("name")}
                  />
                  {showError("name") && (
                    <p id="name-error" className="text-sm text-destructive">
                      {errors.name}
                    </p>
                  )}
                </div>

                <div className="space-y-2">
                  <Label htmlFor="email">{t("contact.email")}</Label>
                  <Input
                    id="email"
                    name="email"
                    type="email"
                    value={formData.email}
                    onChange={handleChange}
                    onBlur={handleBlur}
                    placeholder={t("contact.emailPlaceholder")}
                    autoComplete="email"
                    aria-required="true"
                    aria-invalid={showError("email") || undefined}
                    aria-describedby={
                      showError("email") ? "email-error" : undefined
                    }
                    className={fieldStyle("email")}
                  />
                  {showError("email") && (
                    <p id="email-error" className="text-sm text-destructive">
                      {errors.email}
                    </p>
                  )}
                </div>

                <div className="space-y-2">
                  <Label htmlFor="subject">{t("contact.subject")}</Label>
                  <Input
                    id="subject"
                    name="subject"
                    value={formData.subject}
                    onChange={handleChange}
                    onBlur={handleBlur}
                    placeholder={t("contact.subjectPlaceholder")}
                    aria-required="true"
                    aria-invalid={showError("subject") || undefined}
                    aria-describedby={
                      showError("subject") ? "subject-error" : undefined
                    }
                    className={fieldStyle("subject")}
                  />
                  {showError("subject") && (
                    <p id="subject-error" className="text-sm text-destructive">
                      {errors.subject}
                    </p>
                  )}
                </div>

                <div className="space-y-2">
                  <Label htmlFor="message">{t("contact.message")}</Label>
                  <Textarea
                    id="message"
                    name="message"
                    value={formData.message}
                    onChange={handleChange}
                    onBlur={handleBlur}
                    placeholder={t("contact.messagePlaceholder")}
                    rows={6}
                    aria-required="true"
                    aria-invalid={showError("message") || undefined}
                    aria-describedby={
                      showError("message") ? "message-error" : undefined
                    }
                    className={fieldStyle("message")}
                  />
                  {showError("message") && (
                    <p id="message-error" className="text-sm text-destructive">
                      {errors.message}
                    </p>
                  )}
                </div>

                {/* Honeypot anti-spam: invisible to humans, bots tend to fill it in */}
                <div aria-hidden="true" className="sr-only">
                  <Label htmlFor="website">Website</Label>
                  <Input
                    id="website"
                    name="website"
                    type="text"
                    value={formData.website}
                    onChange={handleChange}
                    tabIndex={-1}
                    autoComplete="off"
                  />
                </div>

                {TURNSTILE_SITE_KEY && (
                  <div
                    ref={turnstileContainerRef}
                    className="flex justify-center"
                  />
                )}

                <Button
                  type="submit"
                  size="lg"
                  className="w-full bg-gradient-primary hover:opacity-90 transition-opacity"
                  disabled={isSubmitting}
                >
                  {isSubmitting ? (
                    <>
                      <Loader2 className="mr-2 h-5 w-5 animate-spin" />
                      {t("contact.sending")}
                    </>
                  ) : (
                    <>
                      <Send className="mr-2 h-5 w-5" />
                      {t("contact.send")}
                    </>
                  )}
                </Button>
              </form>
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
};

export default Contact;
