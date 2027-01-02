interface TurnstileRenderOptions {
  sitekey: string;
  theme?: "light" | "dark" | "auto";
  language?: string;
  appearance?: "always" | "execute" | "interaction-only";
  callback?: (token: string) => void;
  "expired-callback"?: () => void;
  "error-callback"?: () => void;
}

interface TurnstileApi {
  render(
    container: string | HTMLElement,
    options: TurnstileRenderOptions,
  ): string;
  reset(widgetId?: string): void;
  remove(widgetId: string): void;
}

declare interface Window {
  __toggleTheme: (event?: Event) => void;
  __lang: string;
  __setLang: (lang: string) => void;
  __toggleMenu: () => void;
  turnstile?: TurnstileApi;
}
