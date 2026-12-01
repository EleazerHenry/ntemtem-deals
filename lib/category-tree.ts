// Categories nest one level: a main category (no parent) can hold sub-categories.
// Shared by the admin and the storefront (no server-only imports).

type Node = { id: string; parentId: string | null };

/**
 * Main categories in their order, each followed by its own sub-categories.
 * `items` must already be sorted by displayOrder. A sub whose parent is missing
 * from the list (e.g. hidden) is dropped, unless `keepOrphans` is set.
 */
export function treeOrder<T extends Node>(items: T[], { keepOrphans = false } = {}): T[] {
  const ids = new Set(items.map((c) => c.id));
  const isMain = (c: T) => !c.parentId || (keepOrphans && !ids.has(c.parentId));
  const out: T[] = [];
  for (const main of items.filter(isMain)) {
    out.push(main);
    for (const sub of items) if (sub.parentId === main.id) out.push(sub);
  }
  return out;
}

/** "Electronics → Cameras" for a sub-category, just "Electronics" for a main one. */
export function categoryPath(c: { name: string; parentId: string | null }, all: { id: string; name: string }[]) {
  const parent = c.parentId ? all.find((p) => p.id === c.parentId) : undefined;
  return parent ? `${parent.name} → ${c.name}` : c.name;
}
