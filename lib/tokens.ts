import "server-only";
import { createCipheriv, createDecipheriv, createHash, createHmac, hkdfSync, randomBytes, timingSafeEqual } from "node:crypto";

// Signed, expiring tokens for email links — no table needed.
// Format: base64url(payload).signature

type Purpose = "verify-email" | "reset-password";
type Payload = { p: Purpose; u: string; e: string; x: number; h?: string };

function secret() {
  const s = process.env.NEXTAUTH_SECRET;
  if (!s) throw new Error("NEXTAUTH_SECRET is not set");
  return s;
}

const sign = (data: string) => createHmac("sha256", secret()).update(`token:${data}`).digest("base64url");

/** A short fingerprint of the password hash: a reset link dies once the password changes. */
export const passwordFingerprint = (passwordHash: string | null) =>
  createHash("sha256").update(passwordHash ?? "none").digest("base64url").slice(0, 16);

export function createToken(purpose: Purpose, user: { id: string; email: string }, ttlMinutes: number, fingerprint?: string) {
  const payload: Payload = { p: purpose, u: user.id, e: user.email, x: Date.now() + ttlMinutes * 60_000, ...(fingerprint && { h: fingerprint }) };
  const data = Buffer.from(JSON.stringify(payload)).toString("base64url");
  return `${data}.${sign(data)}`;
}

export type TokenCheck = { ok: true; userId: string; email: string; fingerprint?: string } | { ok: false; reason: "invalid" | "expired" };

export function readToken(token: string | undefined, purpose: Purpose): TokenCheck {
  if (!token || token.length > 1000) return { ok: false, reason: "invalid" };
  const [data, sig] = token.split(".");
  if (!data || !sig) return { ok: false, reason: "invalid" };
  const expected = Buffer.from(sign(data));
  const given = Buffer.from(sig);
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return { ok: false, reason: "invalid" };
  let payload: Payload;
  try {
    payload = JSON.parse(Buffer.from(data, "base64url").toString());
  } catch {
    return { ok: false, reason: "invalid" };
  }
  if (payload.p !== purpose) return { ok: false, reason: "invalid" };
  if (Date.now() > payload.x) return { ok: false, reason: "expired" };
  return { ok: true, userId: payload.u, email: payload.e, fingerprint: payload.h };
}

// ---- Sign-up links ----
// Registering creates NO account. The details travel inside the emailed link,
// encrypted (AES-256-GCM), and the account is only created when the owner of
// the inbox clicks it. So the register form can answer the same way whether or
// not the email already has an account. Format: "s1." + base64url(iv|tag|data)

export type PendingSignup = { name: string; email: string; phone: string | null; passwordHash: string };
type SignupPayload = { n: string; e: string; ph: string | null; h: string; x: number };

const signupKey = () => Buffer.from(hkdfSync("sha256", secret(), "ntemtem-deals", "signup-link v1", 32));

export function createSignupToken(signup: PendingSignup, ttlMinutes: number) {
  const payload: SignupPayload = { n: signup.name, e: signup.email, ph: signup.phone, h: signup.passwordHash, x: Date.now() + ttlMinutes * 60_000 };
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", signupKey(), iv);
  const data = Buffer.concat([cipher.update(JSON.stringify(payload), "utf8"), cipher.final()]);
  return `s1.${Buffer.concat([iv, cipher.getAuthTag(), data]).toString("base64url")}`;
}

export const isSignupToken = (token: string | undefined) => !!token?.startsWith("s1.");

export function readSignupToken(token: string | undefined): { ok: true; signup: PendingSignup } | { ok: false; reason: "invalid" | "expired" } {
  if (!token?.startsWith("s1.") || token.length > 2000) return { ok: false, reason: "invalid" };
  let payload: SignupPayload;
  try {
    const raw = Buffer.from(token.slice(3), "base64url");
    const decipher = createDecipheriv("aes-256-gcm", signupKey(), raw.subarray(0, 12));
    decipher.setAuthTag(raw.subarray(12, 28));
    payload = JSON.parse(Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString("utf8"));
  } catch {
    return { ok: false, reason: "invalid" }; // tampered, truncated, or made with another key
  }
  if (typeof payload?.e !== "string" || typeof payload.h !== "string" || typeof payload.x !== "number") return { ok: false, reason: "invalid" };
  if (Date.now() > payload.x) return { ok: false, reason: "expired" };
  return { ok: true, signup: { name: payload.n, email: payload.e, phone: payload.ph, passwordHash: payload.h } };
}
