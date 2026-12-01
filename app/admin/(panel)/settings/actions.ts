"use server";

import bcrypt from "bcryptjs";
import { requireAdmin } from "@/lib/dal";
import { prisma } from "@/lib/prisma";
import { LIMITS, hit, waitLabel } from "@/lib/rate-limit";
import { checkTotp, decryptSecret, encryptSecret, newBackupCodes, newEnrollment, totpDigits } from "@/lib/two-factor";
import {
  changePasswordErrors,
  changePasswordSchema,
  type ChangePasswordErrors,
  type ChangePasswordValues,
} from "@/lib/validations/account";

// ─── Two-step sign-in (2FA) ───────────────────────────────────────────────

export type StartTwoFactorResult = { ok: true; qrDataUrl: string; manualKey: string } | { ok: false; error: string };

/** Step 1: a new secret, saved but not switched on until a code proves the app has it. */
export async function startTwoFactorSetup(): Promise<StartTwoFactorResult> {
  const admin = await requireAdmin();
  try {
    const user = await prisma.user.findUnique({ where: { id: admin.id }, select: { twoFactorEnabled: true } });
    if (user?.twoFactorEnabled) return { ok: false, error: "Two-step sign-in is already on." };
    const { secret, qrDataUrl, manualKey } = await newEnrollment(admin.email);
    await prisma.user.update({ where: { id: admin.id }, data: { twoFactorSecret: encryptSecret(secret), twoFactorLastStep: null } });
    return { ok: true, qrDataUrl, manualKey };
  } catch (error) {
    console.error("startTwoFactorSetup failed", error);
    return { ok: false, error: "Couldn't start the setup. Please try again." };
  }
}

export type BackupCodesResult = { ok: true; backupCodes: string[] } | { ok: false; error: string };

async function twoFactorLimit(userId: string) {
  const limit = await hit(`2fa:user:${userId}`, LIMITS.twoFactorPerUser);
  return limit.ok ? null : `Too many tries. Wait ${waitLabel(limit.retryAfterSeconds)} and try again.`;
}

/** Step 2: the owner types a code from the app — only then does 2FA turn on. */
export async function confirmTwoFactorSetup(code: string): Promise<BackupCodesResult> {
  const admin = await requireAdmin();
  const limited = await twoFactorLimit(admin.id);
  if (limited) return { ok: false, error: limited };
  try {
    const user = await prisma.user.findUnique({ where: { id: admin.id }, select: { twoFactorEnabled: true, twoFactorSecret: true } });
    if (user?.twoFactorEnabled) return { ok: false, error: "Two-step sign-in is already on." };
    if (!user?.twoFactorSecret) return { ok: false, error: "Start the setup again — the QR code expired." };
    if (!totpDigits(String(code))) return { ok: false, error: "Enter the 6-digit code from the app." };
    const step = await checkTotp(decryptSecret(user.twoFactorSecret), String(code), null);
    if (step === null) {
      return { ok: false, error: "That code didn't match. Use the newest code in the app (they change every 30 seconds)." };
    }
    const { plain, hashes } = await newBackupCodes();
    await prisma.user.update({
      where: { id: admin.id },
      data: { twoFactorEnabled: true, twoFactorLastStep: step, twoFactorBackupCodes: hashes },
    });
    return { ok: true, backupCodes: plain };
  } catch (error) {
    console.error("confirmTwoFactorSetup failed", error);
    return { ok: false, error: "Couldn't turn on two-step sign-in. Please try again." };
  }
}

/** Password re-check for the sensitive 2FA changes. Returns an error message, or null when it matches. */
async function passwordProblem(userId: string, password: string) {
  const limit = await hit(`password-change:user:${userId}`, LIMITS.passwordChangePerUser);
  if (!limit.ok) return `Too many attempts. Try again in ${waitLabel(limit.retryAfterSeconds)}.`;
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { passwordHash: true } });
  const matches = !!user?.passwordHash && typeof password === "string" && (await bcrypt.compare(password.slice(0, 200), user.passwordHash));
  return matches ? null : "That's not your password.";
}

/** Replaces all backup codes (the old ones stop working). Needs the password. */
export async function regenerateBackupCodes(password: string): Promise<BackupCodesResult> {
  const admin = await requireAdmin();
  try {
    const problem = await passwordProblem(admin.id, password);
    if (problem) return { ok: false, error: problem };
    const user = await prisma.user.findUnique({ where: { id: admin.id }, select: { twoFactorEnabled: true } });
    if (!user?.twoFactorEnabled) return { ok: false, error: "Turn on two-step sign-in first." };
    const { plain, hashes } = await newBackupCodes();
    await prisma.user.update({ where: { id: admin.id }, data: { twoFactorBackupCodes: hashes } });
    return { ok: true, backupCodes: plain };
  } catch (error) {
    console.error("regenerateBackupCodes failed", error);
    return { ok: false, error: "Couldn't make new codes. Please try again." };
  }
}

export type SimpleTwoFactorResult = { ok: true } | { ok: false; error: string };

/** Turns 2FA off and forgets the secret and codes. Needs the password. */
export async function disableTwoFactor(password: string): Promise<SimpleTwoFactorResult> {
  const admin = await requireAdmin();
  try {
    const problem = await passwordProblem(admin.id, password);
    if (problem) return { ok: false, error: problem };
    await prisma.user.update({
      where: { id: admin.id },
      data: { twoFactorEnabled: false, twoFactorSecret: null, twoFactorBackupCodes: [], twoFactorLastStep: null },
    });
    return { ok: true };
  } catch (error) {
    console.error("disableTwoFactor failed", error);
    return { ok: false, error: "Couldn't turn it off. Please try again." };
  }
}

/** Abandoning a half-finished setup clears the unconfirmed secret. */
export async function cancelTwoFactorSetup(): Promise<SimpleTwoFactorResult> {
  const admin = await requireAdmin();
  await prisma.user.updateMany({ where: { id: admin.id, twoFactorEnabled: false }, data: { twoFactorSecret: null } });
  return { ok: true };
}

// ─── Password ─────────────────────────────────────────────────────────────

export type ChangePasswordResult = { ok: true } | { ok: false; fieldErrors?: ChangePasswordErrors; formError?: string };

export async function changePassword(input: ChangePasswordValues): Promise<ChangePasswordResult> {
  const admin = await requireAdmin();

  const parsed = changePasswordSchema.safeParse(input);
  if (!parsed.success) return { ok: false, fieldErrors: changePasswordErrors(parsed.error) };
  const limit = await hit(`password-change:user:${admin.id}`, LIMITS.passwordChangePerUser);
  if (!limit.ok) return { ok: false, formError: `Too many attempts. Try again in ${waitLabel(limit.retryAfterSeconds)}.` };

  try {
    const user = await prisma.user.findUnique({ where: { id: admin.id }, select: { passwordHash: true } });
    const matches = !!user?.passwordHash && (await bcrypt.compare(parsed.data.currentPassword, user.passwordHash));
    if (!matches) return { ok: false, fieldErrors: { currentPassword: "That's not your current password." } };

    await prisma.user.update({
      where: { id: admin.id },
      data: { passwordHash: await bcrypt.hash(parsed.data.newPassword, 12) },
    });
    return { ok: true };
  } catch (error) {
    console.error("changePassword failed", error);
    return { ok: false, formError: "Couldn't change your password. Please try again." };
  }
}
