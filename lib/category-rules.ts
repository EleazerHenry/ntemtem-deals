import "server-only";
import type { Prisma } from "@prisma/client";

// Kept out of the "use server" action files on purpose: anything exported
// there becomes a callable endpoint.

/**
 * Categories nest one level only (Electronics → Cameras). Returns why `id`
 * can't sit under `parentId`, or null when it can. Call it inside the
 * serializable transaction that saves, so the answer still holds when the
 * write lands (two edits at once can't build a loop or a second level).
 */
export async function oneLevelProblem(tx: Prisma.TransactionClient, id: string | null, parentId: string | null) {
  if (!parentId) return null;
  const [parent, ownSubs] = await Promise.all([
    tx.category.findUnique({ where: { id: parentId }, select: { parentId: true } }),
    id ? tx.category.count({ where: { parentId: id } }) : 0,
  ]);
  if (parentId === id || !parent) return "That category no longer exists. Choose another, or none.";
  if (parent.parentId) return "Choose a main category — a sub-category can't hold its own sub-categories.";
  if (ownSubs > 0) return "This category has its own sub-categories, so it has to stay a main category.";
  return null;
}
