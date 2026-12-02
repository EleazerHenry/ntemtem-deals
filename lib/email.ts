import "server-only";

// Transactional email through Resend's HTTP API (no SDK needed).
// Without RESEND_API_KEY nothing is sent; callers show a friendly notice instead.

export const emailConfigured = () => !!process.env.RESEND_API_KEY?.startsWith("re_");

/**
 * Test-only: print email links to the server log instead of sending. Never on the
 * live site, where it would put reset/verify links (and addresses) in the logs.
 */
export const emailLogLinks = () => process.env.EMAIL_LOG_LINKS === "1" && process.env.VERCEL_ENV !== "production";

const FROM = () => process.env.EMAIL_FROM || "Ntemtem Deals <onboarding@resend.dev>";

export async function sendEmail(message: { to: string; subject: string; html: string; text: string }) {
  // Test-only escape hatch: print links to the server log instead of sending
  if (emailLogLinks()) {
    console.log(`[email] to=${message.to} subject="${message.subject}" ${message.text.match(/https?:\/\/\S+/)?.[0] ?? ""}`);
    return { sent: true as const };
  }
  if (!emailConfigured()) return { sent: false as const };
  try {
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${process.env.RESEND_API_KEY}`, "Content-Type": "application/json" },
      body: JSON.stringify({ from: FROM(), to: [message.to], subject: message.subject, html: message.html, text: message.text }),
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) {
      console.error("sendEmail failed", res.status, await res.text().catch(() => ""));
      return { sent: false as const };
    }
    return { sent: true as const };
  } catch (error) {
    console.error("sendEmail failed", error);
    return { sent: false as const };
  }
}

export const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

/**
 * The live site's address, for links and images in emails. Never taken from request
 * headers (a forged Host would put another domain in the email).
 */
export function siteOrigin() {
  const url =
    process.env.NEXT_PUBLIC_SITE_URL ||
    (process.env.VERCEL_PROJECT_PRODUCTION_URL ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}` : "http://localhost:3000");
  return url.replace(/\/$/, "");
}

// The logo must load from a public address: an inbox can't see localhost
const logoUrl = () => `${(process.env.NEXT_PUBLIC_SITE_URL || "https://ntemtemdeals.com").replace(/\/$/, "")}/brand/logo-horizontal.png`;

/** Simple branded layout that renders well in Gmail and on phones. */
export function layout(title: string, body: string, button: { label: string; url: string } | null, footnote: string) {
  return `<!doctype html><html><head><meta name="color-scheme" content="light"><meta name="supported-color-schemes" content="light"></head><body style="margin:0;background:#FBF8F4;font-family:Segoe UI,Helvetica,Arial,sans-serif;color:#1A1A1A">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:32px 16px">
<table role="presentation" width="100%" style="max-width:560px;background:#ffffff;border-radius:20px;overflow:hidden" cellpadding="0" cellspacing="0">
<tr><td style="height:5px;line-height:5px;font-size:0;background:linear-gradient(90deg,#CE1126 0 33%,#FCD116 33% 66%,#006B3F 66%)"><table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td width="33%" height="5" bgcolor="#CE1126" style="font-size:0;line-height:0">&nbsp;</td><td width="34%" height="5" bgcolor="#FCD116" style="font-size:0;line-height:0">&nbsp;</td><td width="33%" height="5" bgcolor="#006B3F" style="font-size:0;line-height:0">&nbsp;</td></tr></table></td></tr>
<tr><td style="padding:28px 32px 4px"><img src="${logoUrl()}" width="200" height="48" alt="Ntemtem Deals" style="display:block;width:200px;max-width:100%;height:auto;border:0;outline:none;text-decoration:none;font-size:20px;font-weight:700;line-height:48px;color:#1A1A1A"></td></tr>
<tr><td style="padding:8px 32px 0"><h1 style="font-size:24px;line-height:1.25;margin:16px 0 8px">${esc(title)}</h1>${body}</td></tr>
${button ? `<tr><td style="padding:24px 32px"><a href="${esc(button.url)}" style="display:inline-block;background:#F7941D;color:#1A1A1A;font-weight:700;text-decoration:none;padding:14px 24px;border-radius:12px">${esc(button.label)}</a></td></tr>` : '<tr><td style="padding:12px 0"></td></tr>'}
<tr><td style="padding:0 32px 32px;font-size:13px;color:#6b6460">${footnote}${button ? `<br><br>If the button doesn't work, copy this link:<br><span style="word-break:break-all">${esc(button.url)}</span>` : ""}</td></tr>
</table></td></tr></table></body></html>`;
}

export function verifyEmailMessage(name: string, url: string) {
  const first = name.split(/\s+/)[0] || "there";
  return {
    subject: "Confirm your email for Ntemtem Deals",
    html: layout(
      `Confirm your email, ${first}`,
      `<p style="font-size:15px;line-height:1.6;margin:0">Tap the button to confirm this is your email. We'll then add any earlier orders you placed with it to your account, so you can track them all in one place.</p>`,
      { label: "Confirm my email", url },
      "This link works for 3 days. If you didn't create an account, ignore this email.",
    ),
    text: `Hi ${first}, confirm your email for Ntemtem Deals: ${url}\nThe link works for 3 days.`,
  };
}

export function resetPasswordMessage(name: string, url: string) {
  const first = name.split(/\s+/)[0] || "there";
  return {
    subject: "Reset your Ntemtem Deals password",
    html: layout(
      "Choose a new password",
      `<p style="font-size:15px;line-height:1.6;margin:0">Hi ${esc(first)}, someone (hopefully you) asked to reset your password. Tap below to choose a new one.</p>`,
      { label: "Choose a new password", url },
      "This link works for 1 hour and only once. If you didn't ask for this, you can ignore this email — your password stays the same.",
    ),
    text: `Hi ${first}, reset your Ntemtem Deals password: ${url}\nThe link works for 1 hour.`,
  };
}

/** Sent when someone registers with a new email: the account is made when they tap the link. */
export function signupMessage(name: string, url: string) {
  const first = name.split(/\s+/)[0] || "there";
  return {
    subject: "Finish creating your Ntemtem Deals account",
    html: layout(
      `One tap and you're in, ${first}`,
      `<p style="font-size:15px;line-height:1.6;margin:0">Confirm this is your email to finish creating your account. Any earlier orders you placed with it will be added, so you can track them all in one place.</p>`,
      { label: "Confirm and create my account", url },
      "This link works for 3 days. If you didn't try to sign up, ignore this email — no account is created.",
    ),
    text: `Hi ${first}, confirm your email to finish creating your Ntemtem Deals account: ${url}\nThe link works for 3 days. If you didn't sign up, ignore this email.`,
  };
}

/** Sent when someone registers with an email that already has an account. */
export function existingAccountMessage(name: string, signInUrl: string, resetUrl: string) {
  const first = name.split(/\s+/)[0] || "there";
  return {
    subject: "You already have a Ntemtem Deals account",
    html: layout(
      `You already have an account, ${first}`,
      `<p style="font-size:15px;line-height:1.6;margin:0">Someone (hopefully you) just tried to create a new account with this email. You don't need a new one — sign in with your existing password.</p>`,
      { label: "Sign in", url: signInUrl },
      `Forgot your password? <a href="${esc(resetUrl)}" style="color:#1A1A1A;font-weight:600">Reset it here</a>. If this wasn't you, you can ignore this email — nothing has changed on your account.`,
    ),
    text: `Hi ${first}, someone just tried to create a new Ntemtem Deals account with this email. You already have one — sign in: ${signInUrl}\nForgot your password? Reset it: ${resetUrl}\nIf this wasn't you, ignore this email.`,
  };
}
