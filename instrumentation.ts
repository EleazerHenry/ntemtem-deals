import type { Instrumentation } from "next";

// Error monitoring (Sentry) — server and edge. Entirely off until SENTRY_DSN is
// set: the SDK isn't even loaded, so there's no cost. What gets sent is
// scrubbed in lib/sentry-scrub.ts.
const dsn = () => process.env.SENTRY_DSN || process.env.NEXT_PUBLIC_SENTRY_DSN || "";

export async function register() {
  const key = dsn();
  if (!key) return;
  const [Sentry, { sentryOptions }] = await Promise.all([import("@sentry/nextjs"), import("@/lib/sentry-scrub")]);
  Sentry.init({
    ...sentryOptions(key, process.env.VERCEL_ENV || process.env.NODE_ENV || "development"),
    includeLocalVariables: false,
  });
}

// Errors thrown while rendering pages, in server actions and API routes
export const onRequestError: Instrumentation.onRequestError = async (...args) => {
  if (!dsn()) return;
  const Sentry = await import("@sentry/nextjs");
  Sentry.captureRequestError(...args);
};
