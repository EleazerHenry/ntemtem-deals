// ============================================================
// NTEMTEM DEALS — create a permanent ADMIN account (e.g. the developer's own)
//
//   New account:        npx tsx scripts/create-admin.ts you@example.com [--name="Your Name"]
//                       (password from NEW_ADMIN_PASSWORD, at least 12 characters)
//   Promote existing:   npx tsx scripts/create-admin.ts you@example.com --promote
//                       (role → ADMIN only; password, name and 2FA are left as they are)
//
// Safety:
//   - The password is read from NEW_ADMIN_PASSWORD only — never an argument,
//     never stored here, never printed. Hashed with bcrypt cost 12, like the app.
//   - Without --promote it only ever CREATES: if the email already exists it
//     stops and changes nothing (no silent password resets).
//   - It never deletes anything and refuses to touch the client's own admin
//     account (admin@ntemtemdeals.com).
//   - Two-step sign-in is left OFF: turn it on yourself in Admin → Settings →
//     Two-step sign-in after your first sign-in.
//
// The database comes from DATABASE_URL in .env.
// ============================================================

import { PrismaClient } from "@prisma/client";
import bcrypt from "bcryptjs";
import { z } from "zod";

process.loadEnvFile(".env");

const BCRYPT_COST = 12; // same as the app and test-admin.ts
const PROTECTED = ["admin@ntemtemdeals.com"]; // the client's account — never modified here
const WEAK_PARTS = ["admin@1234", "password", "ntemtem", "qwerty", "123456", "letmein"];

const prisma = new PrismaClient();

function readArgs() {
  const args = process.argv.slice(2);
  const unknown = args.filter((a) => a.startsWith("--") && a !== "--promote" && !a.startsWith("--name="));
  if (unknown.length) throw new Error(`Unknown option ${unknown.join(", ")}. Options: --promote, --name="Your Name".`);
  const emails = args.filter((a) => !a.startsWith("--"));
  if (emails.length !== 1) throw new Error('Give exactly one email, e.g.  npx tsx scripts/create-admin.ts you@example.com');
  const email = z.string().trim().toLowerCase().pipe(z.email()).safeParse(emails[0]);
  if (!email.success) throw new Error(`"${emails[0]}" isn't a valid email.`);
  const name = args.find((a) => a.startsWith("--name="))?.slice("--name=".length).trim() || "Developer";
  return { email: email.data, name: name.slice(0, 80), promote: args.includes("--promote") };
}

/** Returns why the password is weak, or null if it's fine. */
function weakness(password: string, email: string): string | null {
  if (!password) return "NEW_ADMIN_PASSWORD isn't set.";
  if (password.length < 12) return "NEW_ADMIN_PASSWORD must be at least 12 characters.";
  if (password.length > 200) return "NEW_ADMIN_PASSWORD is too long (200 characters max).";
  if (new Set(password).size < 6) return "NEW_ADMIN_PASSWORD repeats too few different characters.";
  const lower = password.toLowerCase();
  const local = email.split("@")[0];
  if (WEAK_PARTS.some((w) => lower.includes(w)) || (local.length >= 4 && lower.includes(local))) {
    return "NEW_ADMIN_PASSWORD is too easy to guess (it contains a common word, the shop name or your email). Use a long phrase.";
  }
  return null;
}

async function main() {
  const { email, name, promote } = readArgs();
  if (PROTECTED.includes(email)) throw new Error(`${email} is the client's admin account — this script won't touch it.`);

  const existing = await prisma.user.findUnique({ where: { email }, select: { id: true, role: true } });

  if (promote) {
    if (!existing) throw new Error(`No account with ${email}. To create one, run without --promote (and set NEW_ADMIN_PASSWORD).`);
    if (existing.role === "ADMIN") {
      console.log(`${email} is already an ADMIN — nothing changed.`);
      return;
    }
    // Role only: password, name and 2FA stay exactly as they are
    const user = await prisma.user.update({ where: { id: existing.id }, data: { role: "ADMIN" }, select: { email: true, role: true } });
    console.log(`Promoted ${user.email} → role ${user.role}. Password unchanged.`);
    return;
  }

  if (existing) {
    throw new Error(`${email} already has an account (role ${existing.role}). Nothing changed. To make it an admin without touching its password, add --promote.`);
  }
  const password = process.env.NEW_ADMIN_PASSWORD ?? "";
  const problem = weakness(password, email);
  if (problem) throw new Error(`${problem} Nothing was created.`);

  const user = await prisma.user.create({
    data: {
      email,
      name,
      role: "ADMIN",
      passwordHash: await bcrypt.hash(password, BCRYPT_COST),
      emailVerified: new Date(),
      // Two-step sign-in left off on purpose — set it up in the admin
      twoFactorEnabled: false,
    },
    select: { email: true, role: true },
  });
  console.log(`Created ${user.email} → role ${user.role}. Password set from NEW_ADMIN_PASSWORD.`);
  console.log("Next: sign in at /admin, then Settings → Two-step sign-in to turn on 2FA.");
}

main()
  .catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
