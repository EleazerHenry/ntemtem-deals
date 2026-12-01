// ============================================================
// NTEMTEM DEALS — Developer test admin (NOT part of the seed)
//
// Creates or updates a separate ADMIN login for the developer's own testing,
// so the owner's password never has to be shared. Remove it when done.
//
//   Create / update:  TEST_ADMIN_PASSWORD=... npx tsx scripts/test-admin.ts
//   Delete:           npx tsx scripts/test-admin.ts --delete
//
// The password is read from the environment only. It is never stored in this
// file and never printed. The database comes from DATABASE_URL in .env.
// ============================================================

import { PrismaClient } from "@prisma/client";
import bcrypt from "bcryptjs";

const EMAIL = "test-admin@ntemtemdeals.com";
const NAME = "Test Admin";
const BCRYPT_COST = 12; // same as the app

const prisma = new PrismaClient();

async function create() {
  const password = process.env.TEST_ADMIN_PASSWORD ?? "";
  if (password.length < 12) {
    throw new Error("Set TEST_ADMIN_PASSWORD to a password of at least 12 characters.");
  }
  const passwordHash = await bcrypt.hash(password, BCRYPT_COST);
  const user = await prisma.user.upsert({
    where: { email: EMAIL },
    create: { email: EMAIL, name: NAME, role: "ADMIN", passwordHash, emailVerified: new Date() },
    update: { name: NAME, role: "ADMIN", passwordHash },
    select: { id: true, createdAt: true, updatedAt: true },
  });
  const isNew = user.createdAt.getTime() === user.updatedAt.getTime();
  console.log(`${isNew ? "Created" : "Updated"} test admin ${EMAIL} (id ${user.id}). Password set from TEST_ADMIN_PASSWORD.`);
}

async function remove() {
  const user = await prisma.user.findUnique({
    where: { email: EMAIL },
    select: { id: true, _count: { select: { orders: true } } },
  });
  if (!user) {
    console.log(`No test admin (${EMAIL}) found — nothing to delete.`);
    return;
  }
  // Addresses and cart go with the account (cascade). Orders are kept, unlinked.
  await prisma.user.delete({ where: { id: user.id } });
  console.log(`Deleted test admin ${EMAIL}.`);
  if (user._count.orders > 0) {
    console.log(`Note: ${user._count.orders} order(s) it placed were kept, now without an account. Delete them in the admin if they were tests.`);
  }
}

const mode = process.argv.includes("--delete") ? remove : create;

mode()
  .catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
