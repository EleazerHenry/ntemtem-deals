import "server-only";
import { createCipheriv, createDecipheriv, hkdfSync, randomBytes, randomInt } from "node:crypto";
import bcrypt from "bcryptjs";
import { generateSecret, generateURI, verify } from "otplib";
import QRCode from "qrcode";
import { prisma } from "@/lib/prisma";

// Two-step sign-in for admins: a 6-digit code from an authenticator app
// (Google Authenticator, Authy…) after the password, or a one-time backup code.
//
// Protection at rest:
// - The TOTP secret is AES-256-GCM encrypted with a key derived from
//   TWO_FACTOR_KEY, or NEXTAUTH_SECRET when that isn't set. A database copy alone
//   can't produce codes. NOTE: rotating the key secret makes stored secrets
//   unreadable — the admin then signs in with a backup code and sets up again
//   (or run scripts/admin-2fa-off.ts).
// - Backup codes are bcrypt-hashed and removed once used.

const ISSUER = "Ntemtem Deals";
export const BACKUP_CODE_COUNT = 10;
const BACKUP_ALPHABET = "23456789abcdefghjkmnpqrstuvwxyz"; // no 0/o, 1/l/i
const TOLERANCE_SECONDS = 30; // accept the previous/next 30s code too (phone clocks drift)

function key() {
  const base = process.env.TWO_FACTOR_KEY || process.env.NEXTAUTH_SECRET;
  if (!base) throw new Error("Two-step sign-in needs NEXTAUTH_SECRET (or TWO_FACTOR_KEY)");
  return Buffer.from(hkdfSync("sha256", base, "ntemtem-deals", "two-factor-secret v1", 32));
}

export function encryptSecret(secret: string) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key(), iv);
  const data = Buffer.concat([cipher.update(secret, "utf8"), cipher.final()]);
  return ["v1", iv.toString("base64url"), cipher.getAuthTag().toString("base64url"), data.toString("base64url")].join(".");
}

export function decryptSecret(stored: string) {
  const [version, iv, tag, data] = stored.split(".");
  if (version !== "v1" || !iv || !tag || !data) throw new Error("Unreadable two-factor secret");
  const decipher = createDecipheriv("aes-256-gcm", key(), Buffer.from(iv, "base64url"));
  decipher.setAuthTag(Buffer.from(tag, "base64url"));
  return Buffer.concat([decipher.update(Buffer.from(data, "base64url")), decipher.final()]).toString("utf8");
}

/** A new secret plus what the owner needs to add it to their app. */
export async function newEnrollment(accountEmail: string) {
  const secret = generateSecret(); // Base32, 20 bytes
  const uri = generateURI({ issuer: ISSUER, label: accountEmail, secret });
  const qrDataUrl = await QRCode.toDataURL(uri, { margin: 1, width: 240, errorCorrectionLevel: "M" });
  return { secret, qrDataUrl, manualKey: secret.match(/.{1,4}/g)!.join(" ") };
}

/** "123 456" / "123456" → "123456"; anything else → null */
export const totpDigits = (raw: string) => {
  const digits = raw.replace(/\s/g, "");
  return /^\d{6}$/.test(digits) ? digits : null;
};

/** Checks a 6-digit code. Returns the time step it belongs to, or null. */
export async function checkTotp(secret: string, code: string, lastStep: number | null) {
  const token = totpDigits(code);
  if (!token) return null;
  try {
    const result = await verify({
      secret,
      token,
      epochTolerance: TOLERANCE_SECONDS,
      // Replay protection: a code (time step) already used can't sign in again
      ...(lastStep !== null && { afterTimeStep: lastStep }),
    });
    return result.valid && "timeStep" in result ? (result.timeStep as number) : null;
  } catch {
    return null;
  }
}

const normalizeBackup = (raw: string) => raw.toLowerCase().replace(/[\s-]/g, "");

/** Ten fresh one-time codes like "k7m2-p9xq": the plain ones to show once, and their hashes to store. */
export async function newBackupCodes() {
  const plain = Array.from({ length: BACKUP_CODE_COUNT }, () => {
    const s = Array.from({ length: 8 }, () => BACKUP_ALPHABET[randomInt(BACKUP_ALPHABET.length)]).join("");
    return `${s.slice(0, 4)}-${s.slice(4)}`;
  });
  const hashes = await Promise.all(plain.map((c) => bcrypt.hash(normalizeBackup(c), 10)));
  return { plain, hashes };
}

/**
 * The sign-in check after a correct password: a 6-digit authenticator code or
 * an unused backup code. A used backup code is removed; a used authenticator
 * code's time step is recorded so it can't be replayed. Both updates are
 * conditional, so two sign-ins racing with the same code can't both win.
 */
export async function verifySecondFactor(userId: string, raw: string): Promise<{ ok: true; usedBackupCode: boolean } | { ok: false }> {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { twoFactorEnabled: true, twoFactorSecret: true, twoFactorBackupCodes: true, twoFactorLastStep: true },
  });
  if (!user?.twoFactorEnabled || !user.twoFactorSecret) return { ok: false };

  if (totpDigits(raw)) {
    let secret: string;
    try {
      secret = decryptSecret(user.twoFactorSecret);
    } catch (error) {
      console.error("two-factor: secret can't be decrypted (was the key secret rotated?)", error);
      return { ok: false };
    }
    const step = await checkTotp(secret, raw, user.twoFactorLastStep);
    if (step === null) return { ok: false };
    const claimed = await prisma.user.updateMany({
      where: { id: userId, OR: [{ twoFactorLastStep: null }, { twoFactorLastStep: { lt: step } }] },
      data: { twoFactorLastStep: step },
    });
    return claimed.count === 1 ? { ok: true, usedBackupCode: false } : { ok: false };
  }

  const candidate = normalizeBackup(raw);
  if (!/^[a-z0-9]{8}$/.test(candidate)) return { ok: false };
  for (const hash of user.twoFactorBackupCodes) {
    if (await bcrypt.compare(candidate, hash)) {
      // Atomic remove-if-present: of two sign-ins racing with the same code only one
      // succeeds, and using two different codes at once can't put either back
      const used = await prisma.$executeRaw`
        UPDATE "User" SET "twoFactorBackupCodes" = array_remove("twoFactorBackupCodes", ${hash})
        WHERE "id" = ${userId} AND ${hash} = ANY("twoFactorBackupCodes")`;
      return used === 1 ? { ok: true, usedBackupCode: true } : { ok: false };
    }
  }
  return { ok: false };
}
