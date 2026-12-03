// ============================================================
// NTEMTEM DEALS — back up the live database and check the backup is complete
//
//   npx tsx scripts/db-backup.ts
//
// READ-ONLY. It never writes to the live database:
//   - pg_dump runs in a read-only snapshot (that's how pg_dump works);
//   - the row counts are plain SELECTs, sent in a READ ONLY transaction
//     after the dump has finished.
//
// Output: backups/ntemtem-<date>_<time>.sql (plain SQL, the "public" schema —
// every table the store uses). backups/ is gitignored.
//
// ⚠ The file holds customer names, emails, phone numbers, addresses and
// password hashes. Keep it on an encrypted drive or in a private, access-
// controlled place. Never commit it, email it, or put it in a shared folder.
//
// Needs pg_dump 17 or newer (the live server is Postgres 17). On Windows:
//   winget install PostgreSQL.PostgreSQL.17
// (the script also finds it in C:\Program Files\PostgreSQL\<version>\bin).
//
// Connection: DATABASE_URL from .env. Supabase's DATABASE_URL is the
// transaction pooler (port 6543), which pg_dump can't use, so the script uses
// DIRECT_URL (session pooler, port 5432) if it's set, or otherwise the same
// address as DATABASE_URL on port 5432.
//
// ------------------------------------------------------------
// RESTORE TEST — prove the backup actually restores. NEVER restore over live.
// ------------------------------------------------------------
//  1. supabase.com → New project, e.g. "ntemtem-restore-test" (free tier is
//     fine; any region). It must be a NEW, THROWAWAY project — not the live
//     Ntemtem project. Note its database password.
//  2. Project → Connect → "Session pooler" connection string (port 5432).
//     Check the project ref in that string is NOT the live project's ref
//     (the live one is in DIRECT_URL in .env). If it matches, STOP.
//  3. Load the dump (PowerShell; put the throwaway string in quotes):
//
//       $env:RESTORE_URL = "postgresql://postgres.<throwaway-ref>:<pw>@aws-0-<region>.pooler.supabase.com:5432/postgres"
//       psql $env:RESTORE_URL -v ON_ERROR_STOP=0 -f backups\ntemtem-<date>_<time>.sql
//
//     One error is expected and harmless: schema "public" already exists.
//     Anything else (e.g. a failed COPY) means the restore is NOT good.
//  4. Check the counts match what this script printed:
//
//       psql $env:RESTORE_URL -c 'SELECT (SELECT count(*) FROM "Product") AS products, (SELECT count(*) FROM "Order") AS orders, (SELECT count(*) FROM "User") AS users, (SELECT count(*) FROM "Payment") AS payments;'
//
//  5. Delete the throwaway project: Project settings → General → Delete project.
//     It holds a full copy of customer data, so don't leave it running.
//     Then: Remove-Item Env:RESTORE_URL
//
// The dump has no --clean / DROP statements, so even pointed at the wrong
// database it can't wipe tables — but still, never run step 3 against live.
// ============================================================

import { spawn, execFileSync } from "node:child_process";
import { createReadStream, existsSync, mkdirSync, readdirSync, renameSync, rmSync, statSync } from "node:fs";
import path from "node:path";
import readline from "node:readline";
import { PrismaClient } from "@prisma/client";

process.loadEnvFile(".env");

const KEY_TABLES = [
  ["Product", "products"],
  ["Order", "orders"],
  ["User", "users"],
  ["Payment", "payments"],
] as const;

function dumpUrl(): URL {
  const direct = process.env.DIRECT_URL;
  const base = direct || process.env.DATABASE_URL;
  if (!base) throw new Error("DATABASE_URL isn't set in .env");
  const url = new URL(base);
  if (!direct && url.port === "6543") url.port = "5432"; // transaction pooler → session pooler
  url.searchParams.delete("pgbouncer");
  url.searchParams.delete("connection_limit");
  return url;
}

function findPgDump(): string {
  const exe = process.platform === "win32" ? "pg_dump.exe" : "pg_dump";
  const candidates = [exe];
  const pgRoot = "C:\\Program Files\\PostgreSQL";
  if (process.platform === "win32" && existsSync(pgRoot)) {
    for (const v of readdirSync(pgRoot).sort((a, b) => Number(b) - Number(a))) candidates.push(path.join(pgRoot, v, "bin", exe));
  }
  if (process.env.PG_DUMP) candidates.unshift(process.env.PG_DUMP);
  for (const c of candidates) {
    try {
      const out = execFileSync(c, ["--version"], { encoding: "utf8" });
      const major = Number(out.match(/(\d+)\.\d+/)?.[1]);
      if (major >= 17) return c;
      console.warn(`Skipping ${c}: ${out.trim()} (need 17 or newer)`);
    } catch {
      /* not here */
    }
  }
  throw new Error("pg_dump 17+ not found. Install it with:  winget install PostgreSQL.PostgreSQL.17  (or set PG_DUMP to its path)");
}

/**
 * Live row counts for every table. Two short queries, nothing held open:
 *  1. the table list;
 *  2. every count in ONE statement, sent as a batch with SET TRANSACTION READ ONLY
 *     (a batch isn't an interactive transaction, so there's no 5 s timeout to hit,
 *     and the read-only flag means even a mistake here couldn't write).
 * Runs after pg_dump has finished — never alongside it.
 */
async function liveCounts(): Promise<Map<string, number>> {
  const prisma = new PrismaClient();
  try {
    const tables = await prisma.$queryRawUnsafe<{ table_name: string }[]>(
      "SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE' ORDER BY 1",
    );
    if (tables.length === 0) throw new Error("No tables found in the live database's public schema");
    const ident = (t: string) => `"public"."${t.replace(/"/g, '""')}"`;
    const lit = (t: string) => `'${t.replace(/'/g, "''")}'`;
    const sql = tables.map(({ table_name: t }) => `SELECT ${lit(t)} AS t, count(*)::bigint AS n FROM ${ident(t)}`).join(" UNION ALL ");
    const [, rows] = await prisma.$transaction([
      prisma.$executeRawUnsafe("SET TRANSACTION READ ONLY"),
      prisma.$queryRawUnsafe<{ t: string; n: bigint }[]>(sql),
    ]);
    return new Map(rows.map((r) => [r.t, Number(r.n)]));
  } finally {
    await prisma.$disconnect();
  }
}

/** pg_dump's last comment line is only written once everything else is. */
async function endsWithDumpComplete(file: string): Promise<boolean> {
  const lines = readline.createInterface({ input: createReadStream(file, "utf8"), crlfDelay: Infinity });
  let seen = false;
  for await (const line of lines) if (line === "-- PostgreSQL database dump complete") seen = true;
  return seen;
}

/** Rows per table inside the dump file (lines between "COPY public.x … FROM stdin;" and "\."). */
async function dumpCounts(file: string): Promise<Map<string, number>> {
  const counts = new Map<string, number>();
  let current: string | null = null;
  const lines = readline.createInterface({ input: createReadStream(file, "utf8"), crlfDelay: Infinity });
  for await (const line of lines) {
    if (current === null) {
      const m = line.match(/^COPY public\."?([^"\s(]+)"? .*FROM stdin;$/);
      if (m) {
        current = m[1];
        counts.set(current, 0);
      }
    } else if (line === "\\.") current = null;
    else counts.set(current, counts.get(current)! + 1);
  }
  return counts;
}

async function main() {
  const url = dumpUrl();
  const pgDump = findPgDump();
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, "0");
  const stamp = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}_${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
  mkdirSync("backups", { recursive: true });
  const file = path.join("backups", `ntemtem-${stamp}.sql`);
  // pg_dump writes to a ".partial" file; it only gets the real name once pg_dump
  // succeeded AND the file ends with pg_dump's "dump complete" line. A failed or
  // interrupted run deletes the partial file, so a half-written .sql never exists.
  const partial = `${file}.partial`;
  const dropPartial = () => rmSync(partial, { force: true });

  // Password goes in the environment, not on the command line
  const password = decodeURIComponent(url.password);
  url.password = "";
  console.log(`Dumping ${url.hostname}:${url.port}${url.pathname} (schema public) → ${file}`);
  try {
    await new Promise<void>((resolve, reject) => {
      const child = spawn(
        pgDump,
        ["--dbname", url.toString(), "--schema=public", "--no-owner", "--no-privileges", "--format=plain", "--encoding=UTF8", "--file", partial],
        { stdio: ["ignore", "inherit", "inherit"], env: { ...process.env, PGPASSWORD: password, PGSSLMODE: "require" } },
      );
      const stop = () => {
        child.kill();
        reject(new Error("Stopped before the dump finished"));
      };
      process.once("SIGINT", stop);
      child.on("error", reject);
      child.on("exit", (code) => {
        process.off("SIGINT", stop);
        if (code === 0) resolve();
        else reject(new Error(`pg_dump exited with code ${code}`));
      });
    });
    if (!(await endsWithDumpComplete(partial))) throw new Error("The dump file is incomplete (no \"dump complete\" line at the end)");
    renameSync(partial, file);
  } catch (error) {
    dropPartial();
    throw new Error(`Backup FAILED — no backup file was kept. ${error instanceof Error ? error.message : error}`);
  }

  const dumped = await dumpCounts(file);
  let live: Map<string, number>;
  try {
    live = await liveCounts();
  } catch (error) {
    // The dump itself is complete (pg_dump succeeded and wrote its end marker); only the check failed
    console.error(`
Backup written: ${file}, but the live row counts couldn't be read to check it:`);
    console.error(error instanceof Error ? error.message : error);
    console.error("Run the script again to get a checked backup.");
    process.exitCode = 1;
    return;
  }
  const sizeMb = (statSync(file).size / 1024 / 1024).toFixed(2);

  console.log(`\nBackup written: ${file} (${sizeMb} MB)\n`);
  console.log("Table                 Live   In dump");
  let mismatches = 0;
  const key = new Set<string>(KEY_TABLES.map(([t]) => t));
  for (const table of [...KEY_TABLES.map(([t]) => t), ...[...live.keys()].filter((t) => !key.has(t))]) {
    const l = live.get(table) ?? 0;
    const d = dumped.get(table);
    const ok = d === l;
    if (!ok) mismatches++;
    const label = KEY_TABLES.find(([t]) => t === table)?.[1] ?? table;
    console.log(`${ok ? " " : "!"} ${label.padEnd(18)} ${String(l).padStart(6)}   ${d === undefined ? "MISSING" : String(d).padStart(7)}`);
  }
  console.log(
    mismatches === 0
      ? "\n✓ Every table in the dump has the same row count as the live database."
      : `\n✗ ${mismatches} table(s) differ. If a few orders/carts arrived while dumping that's expected — run it again. A MISSING table means the backup is NOT complete.`,
  );
  if (mismatches) process.exitCode = 1;
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
