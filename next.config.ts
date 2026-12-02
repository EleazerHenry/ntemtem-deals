import type { NextConfig } from "next";
import { withSentryConfig } from "@sentry/nextjs/config";

const dev = process.env.NODE_ENV !== "production";

// Error monitoring (Sentry) is off unless SENTRY_DSN is set. A DSN is public by
// design (it only allows sending error reports), so it's safe in the browser.
const sentryDsn = process.env.SENTRY_DSN || process.env.NEXT_PUBLIC_SENTRY_DSN || "";
const sentryOrigin = URL.canParse(sentryDsn) ? new URL(sentryDsn).origin : "";

// The browser only ever talks to us and to Cloudinary (product photos, and the
// admin's direct photo uploads). Paystack, Resend and WhatsApp are server calls
// or plain links, so they don't need to be allowed here.
// 'unsafe-inline' for scripts is required by Next.js without per-request nonces
// (which would make every page dynamic); frame-ancestors/base-uri/form-action
// still shut out clickjacking and injected forms.
const csp = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline'${dev ? " 'unsafe-eval'" : ""}`,
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob: https://res.cloudinary.com",
  "font-src 'self' data:",
  `connect-src 'self' https://api.cloudinary.com${sentryOrigin ? ` ${sentryOrigin}` : ""}${dev ? " ws: wss:" : ""}`,
  "frame-ancestors 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "object-src 'none'",
  ...(dev ? [] : ["upgrade-insecure-requests"]),
].join("; ");

const securityHeaders = [
  { key: "Content-Security-Policy", value: csp },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), browsing-topics=()" },
  { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
  // Vercel adds HSTS on its own domains; this keeps it once the custom domain is on
  { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains; preload" },
];

const nextConfig: NextConfig = {
  /* config options here */
  reactCompiler: true,
  poweredByHeader: false,
  // Baked into the browser bundle; empty = the browser part of Sentry is left out entirely
  env: {
    NEXT_PUBLIC_SENTRY_DSN: sentryDsn,
    NEXT_PUBLIC_SENTRY_ENV: process.env.VERCEL_ENV || process.env.NODE_ENV || "development",
  },
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
  async headers() {
    return [{ source: "/:path*", headers: securityHeaders }];
  },
};

// With a DSN, Sentry's build step adds release info and (if SENTRY_AUTH_TOKEN,
// SENTRY_ORG and SENTRY_PROJECT are set) uploads source maps so stack traces
// point at real code. Without a DSN the build is exactly as before.
export default sentryDsn
  ? withSentryConfig(nextConfig, {
      org: process.env.SENTRY_ORG,
      project: process.env.SENTRY_PROJECT,
      authToken: process.env.SENTRY_AUTH_TOKEN,
      sourcemaps: { disable: !process.env.SENTRY_AUTH_TOKEN, deleteSourcemapsAfterUpload: true },
      widenClientFileUpload: true,
      silent: !process.env.CI,
      telemetry: false,
    })
  : nextConfig;
