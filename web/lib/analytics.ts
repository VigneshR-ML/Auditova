import posthog from "posthog-js";

let initialized = false;

export function initAnalytics(): void {
  if (initialized || typeof window === "undefined") return;
  const key = process.env.NEXT_PUBLIC_POSTHOG_KEY;
  if (!key) return;
  posthog.init(key, {
    api_host: process.env.NEXT_PUBLIC_POSTHOG_HOST || "https://us.i.posthog.com",
    capture_pageview: false,
    person_profiles: "identified_only",
  });
  initialized = true;
}

export function trackPageview(url: string, previousUrl?: string | null): void {
  if (!initialized) return;
  if (previousUrl && previousUrl !== url) {
    posthog.capture("$pageleave", { $current_url: previousUrl });
  }
  posthog.capture("$pageview", { $current_url: url });
}

export function trackEvent(name: string, properties?: Record<string, unknown>): void {
  if (!initialized) return;
  posthog.capture(name, properties);
}
