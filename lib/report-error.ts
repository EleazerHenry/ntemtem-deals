// Report an error that an error page caught in the browser (those don't reach
// Sentry on their own). Does nothing when error monitoring is off.
export function reportError(error: Error & { digest?: string }) {
  // A digest means the error happened on the server, which already reported it
  if (!process.env.NEXT_PUBLIC_SENTRY_DSN || error.digest) return;
  void import("@sentry/nextjs").then((Sentry) => Sentry.captureException(error)).catch(() => {});
}
