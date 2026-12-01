// ============================================================
// NTEMTEM DEALS — turn off two-step sign-in for one account (lockout recovery)
//
// For when the owner has lost their phone AND their backup codes. Confirm it's
// really them (e.g. a call on their known number) before running this.
//
//   npx tsx scripts/admin-2fa-off.ts owner@example.com
//
// They then sign in with just their password and can set 2FA up again in
// Settings. The database comes from DATABASE_URL in .env.
// ============================================================

import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();
const email = process.argv[2]?.trim().toLowerCase();

async function main() {
  if (!email) throw new Error("Usage: npx tsx scripts/admin-2fa-off.ts <email>");
  const result = await prisma.user.updateMany({
    where: { email },
    data: { twoFactorEnabled: false, twoFactorSecret: null, twoFactorBackupCodes: [], twoFactorLastStep: null },
  });
  console.log(result.count ? `Two-step sign-in turned off for ${email}.` : `No account found for ${email}.`);
}

main()
  .catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
