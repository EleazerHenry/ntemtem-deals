// ============================================================
// What Sentry is allowed to see. Shared by the browser, server and edge setups.
//
// Error reports keep the error type, message, stack trace and the page path —
// enough to fix the bug. Everything that could identify a shopper or unlock
// something is removed BEFORE the report leaves the app: cookies, headers,
// request bodies, query strings, the user, IP, emails, phone numbers, card-like
// numbers, tokens and keys. Console logs aren't sent at all.
// ============================================================

import type { Breadcrumb, ErrorEvent, Event } from "@sentry/nextjs";

const REDACTED = "[redacted]";

// Object keys whose values never go out, wherever they appear
const SENSITIVE_KEY =
  /pass|secret|token|auth|cookie|session|card|cvv|cvc|otp|code|key|signature|email|phone|address|name|reference|trxref|(?:^|_)(?:ip|pan|pin)(?:_|$)/i;

// Patterns scrubbed out of any free text (messages, stack values, URLs)
const TEXT_PATTERNS: [RegExp, string][] = [
  [/\b(?:postgres(?:ql)?|mysql|redis):\/\/[^\s"']+/gi, "[db-url]"], // connection strings carry passwords
  [/\b(?:sk|pk|rk)_(?:test|live)_[A-Za-z0-9]+/g, "[paystack-key]"],
  [/\bre_[A-Za-z0-9_]{10,}/g, "[resend-key]"],
  [/\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]+)?/g, "[jwt]"],
  [/\bBearer\s+[A-Za-z0-9._~+/-]+=*/gi, "Bearer [token]"],
  [/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, "[email]"],
  [/(?:\+?233|\b0)[\s-]?\d{2}[\s-]?\d{3}[\s-]?\d{4}\b/g, "[phone]"], // Ghana phone numbers
  [/\b(?:\d[ -]?){12,19}\b/g, "[number]"], // card numbers and other long digit runs
];

export function scrubText(text: string): string {
  let out = text;
  for (const [pattern, replacement] of TEXT_PATTERNS) out = out.replace(pattern, replacement);
  return out;
}

/** Drops the query string and fragment (Paystack references, reset tokens, search terms). */
export function scrubUrl(url: string): string {
  const cut = url.search(/[?#]/);
  return scrubText(cut === -1 ? url : url.slice(0, cut));
}

function scrubValue(value: unknown, depth = 0): unknown {
  if (typeof value === "string") return scrubText(value);
  if (!value || typeof value !== "object" || depth > 6) return value;
  if (Array.isArray(value)) return value.map((v) => scrubValue(v, depth + 1));
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value)) out[k] = SENSITIVE_KEY.test(k) ? REDACTED : scrubValue(v, depth + 1);
  return out;
}

function scrubEvent<T extends Event>(event: T): T {
  delete event.user; // no id, email or IP address
  delete event.server_name;

  if (event.request) {
    // Keep only the page path and method; no cookies, headers, body or query
    const userAgent = event.request.headers?.["user-agent"] ?? event.request.headers?.["User-Agent"];
    event.request = {
      method: event.request.method,
      url: event.request.url ? scrubUrl(event.request.url) : undefined,
      headers: userAgent ? { "user-agent": userAgent } : undefined, // just the browser/OS, for grouping
    };
  }

  if (event.message) event.message = scrubText(event.message);
  if (event.transaction) event.transaction = scrubUrl(event.transaction);
  for (const ex of event.exception?.values ?? []) {
    if (ex.value) ex.value = scrubText(ex.value);
    for (const frame of ex.stacktrace?.frames ?? []) {
      delete frame.vars; // local variables can hold anything
      if (frame.context_line) frame.context_line = scrubText(frame.context_line);
      if (frame.pre_context) frame.pre_context = frame.pre_context.map(scrubText);
      if (frame.post_context) frame.post_context = frame.post_context.map(scrubText);
    }
  }

  if (event.extra) event.extra = scrubValue(event.extra) as T["extra"];
  if (event.contexts) {
    const { trace, runtime, os, browser, device, app, react, nextjs, cloud_resource, culture } = event.contexts;
    // Only the technical contexts Sentry adds (browser, OS, runtime…); anything else is dropped
    const rest = JSON.parse(scrubText(JSON.stringify({ runtime, os, browser, device, app, react, nextjs, cloud_resource, culture })));
    // Next.js puts the full request path here, query string included
    if (rest.nextjs && typeof rest.nextjs.request_path === "string") rest.nextjs.request_path = scrubUrl(rest.nextjs.request_path);
    event.contexts = { trace, ...rest } as T["contexts"];
  }
  if (event.tags) event.tags = scrubValue(event.tags) as T["tags"];
  if (event.breadcrumbs) event.breadcrumbs = event.breadcrumbs.map(scrubBreadcrumb).filter((b): b is Breadcrumb => !!b);
  return event;
}

export function scrubBreadcrumb(crumb: Breadcrumb | null): Breadcrumb | null {
  if (!crumb) return null;
  if (crumb.category === "console") return null; // logs can contain anything
  const out: Breadcrumb = { ...crumb };
  if (out.message) out.message = scrubText(out.message);
  if (out.data) {
    const data: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(out.data)) {
      if (k === "url" || k === "from" || k === "to") data[k] = typeof v === "string" ? scrubUrl(v) : v;
      else if (k === "method" || k === "status_code") data[k] = v;
      // request/response sizes, bodies, etc. are dropped
    }
    out.data = data;
  }
  return out;
}

export const beforeSend = (event: ErrorEvent): ErrorEvent => scrubEvent(event);

/** The options every runtime shares: errors only, no PII, no tracing, no replay. */
export function sentryOptions(dsn: string, environment: string) {
  return {
    dsn,
    environment,
    sendDefaultPii: false,
    // Errors only. Performance tracing records URLs and timings of every request;
    // it can be turned on later if it's needed.
    tracesSampleRate: 0,
    maxBreadcrumbs: 30,
    beforeSend,
    beforeBreadcrumb: scrubBreadcrumb,
  };
}
