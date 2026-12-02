// Error monitoring (Sentry) — the browser. The DSN is baked in at build time
// (next.config.ts), so without one this whole block is removed from the bundle
// and shoppers download nothing extra. No session replay, no tracing.
if (process.env.NEXT_PUBLIC_SENTRY_DSN) {
  void Promise.all([import("@sentry/nextjs"), import("@/lib/sentry-scrub")]).then(([Sentry, { sentryOptions }]) => {
    Sentry.init(sentryOptions(process.env.NEXT_PUBLIC_SENTRY_DSN!, process.env.NEXT_PUBLIC_SENTRY_ENV || "production"));
  });
}
