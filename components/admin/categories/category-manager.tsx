"use client";

import { useState, useTransition } from "react";
import Image from "next/image";
import { useRouter } from "next/navigation";
import {
  DndContext,
  KeyboardSensor,
  MouseSensor,
  TouchSensor,
  closestCenter,
  useSensor,
  useSensors,
  type DragEndEvent,
} from "@dnd-kit/core";
import { SortableContext, arrayMove, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { ArrowDown, ArrowUp, CornerDownRight, GripVertical, Loader2, Pencil, Plus, Tags, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { reorderCategories } from "@/app/admin/(panel)/categories/actions";
import { CategoryDeleteDialog, type DeleteTarget } from "@/components/admin/categories/category-delete-dialog";
import { CategorySheet, type CategoryEditTarget } from "@/components/admin/categories/category-sheet";
import { PageHeader } from "@/components/admin/page-header";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { categoryPath } from "@/lib/category-tree";
import { thumbnailUrl } from "@/lib/product-images";
import { cn } from "@/lib/utils";

export type CategoryItem = {
  id: string;
  name: string;
  slug: string;
  description: string | null;
  image: string | null;
  isActive: boolean;
  productCount: number;
  /** null = main category */
  parentId: string | null;
  childCount: number;
};

export function CategoryManager({ categories, uploadsEnabled }: { categories: CategoryItem[]; uploadsEnabled: boolean }) {
  const router = useRouter();
  const [items, setItems] = useState(categories);
  const [editing, setEditing] = useState<CategoryEditTarget | null>(null);
  const [deleting, setDeleting] = useState<DeleteTarget | null>(null);
  const [savingOrder, startSavingOrder] = useTransition();

  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 220, tolerance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  function saveOrder(next: CategoryItem[]) {
    const previous = items;
    setItems(next); // show it straight away
    startSavingOrder(async () => {
      const result = await reorderCategories(next.map((c) => c.id));
      if (!result.ok) {
        setItems(previous);
        toast.error(result.error);
        return;
      }
      toast.success("New order saved", { id: "category-order" });
      router.refresh();
    });
  }

  const mains = items.filter((c) => !c.parentId);
  const subsOf = (id: string) => items.filter((c) => c.parentId === id);

  /** Reorder within one group (the main list, or one category's subs), keeping subs under their parent. */
  function reorderGroup(parentId: string | null, from: number, to: number) {
    const group = parentId ? subsOf(parentId) : mains;
    const moved = arrayMove(group, from, to);
    const nextMains = parentId ? mains : moved;
    saveOrder(nextMains.flatMap((m) => [m, ...(m.id === parentId ? moved : subsOf(m.id))]));
  }

  function move(category: CategoryItem, by: -1 | 1) {
    const group = category.parentId ? subsOf(category.parentId) : mains;
    const index = group.findIndex((c) => c.id === category.id);
    reorderGroup(category.parentId, index, index + by);
  }

  function onDragEnd({ active, over }: DragEndEvent) {
    if (!over || active.id === over.id) return;
    const a = items.find((c) => c.id === active.id);
    const o = items.find((c) => c.id === over.id);
    // Dragging only reorders within the same group; Edit moves a category under another
    if (!a || !o || a.parentId !== o.parentId) return;
    const group = a.parentId ? subsOf(a.parentId) : mains;
    reorderGroup(a.parentId, group.indexOf(a), group.indexOf(o));
  }

  const editTarget = (category: CategoryItem): CategoryEditTarget => ({
    mode: "edit",
    id: category.id,
    productCount: category.productCount,
    childCount: category.childCount,
    values: {
      name: category.name,
      slug: category.slug,
      description: category.description ?? "",
      image: category.image ?? "",
      isActive: category.isActive,
      parentId: category.parentId ?? "",
    },
  });
  const deleteTarget = (category: CategoryItem): DeleteTarget => ({
    id: category.id,
    name: category.name,
    productCount: category.productCount,
    subNames: subsOf(category.id).map((c) => c.name),
  });
  const rowProps = (category: CategoryItem, group: CategoryItem[], index: number) => ({
    category,
    index,
    last: index === group.length - 1,
    disabled: savingOrder,
    onMove: (by: -1 | 1) => move(category, by),
    onEdit: () => setEditing(editTarget(category)),
    onDelete: () => setDeleting(deleteTarget(category)),
  });

  const afterChange = () => {
    setEditing(null);
    setDeleting(null);
    router.refresh();
  };

  const addButton = (
    <Button size="lg" onClick={() => setEditing({ mode: "new", id: crypto.randomUUID() })}>
      <Plus data-icon="inline-start" /> Add category
    </Button>
  );

  return (
    <>
      <PageHeader
        title="Categories"
        description="How your products are grouped in the shop. To make a sub-category (e.g. Electronics → Cameras), add a category and choose its main category. The order here is the order customers see."
        actions={items.length > 0 && addButton}
      />

      {items.length === 0 ? (
        <div className="rounded-2xl border bg-card px-6 py-16 text-center shadow-soft">
          <span className="mx-auto grid size-14 place-items-center rounded-2xl bg-brand-500 text-ink shadow-glow">
            <Tags className="size-7" />
          </span>
          <h2 className="mt-5 text-2xl font-semibold">No categories yet</h2>
          <p className="mt-2 text-muted-foreground">Categories like “Phone Accessories” help customers find what they want.</p>
          <div className="mt-6">{addButton}</div>
        </div>
      ) : (
        <div className="overflow-hidden rounded-2xl border bg-card shadow-soft">
          <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}>
            <SortableContext items={mains.map((c) => c.id)} strategy={verticalListSortingStrategy}>
              <ol className="divide-y">
                {mains.map((main, index) => {
                  const subs = subsOf(main.id);
                  return (
                    <CategoryRow key={main.id} {...rowProps(main, mains, index)}>
                      {subs.length > 0 && (
                        <SortableContext items={subs.map((c) => c.id)} strategy={verticalListSortingStrategy}>
                          <ol aria-label={`Sub-categories of ${main.name}`} className="divide-y border-t border-dashed">
                            {subs.map((sub, i) => (
                              <CategoryRow key={sub.id} {...rowProps(sub, subs, i)} />
                            ))}
                          </ol>
                        </SortableContext>
                      )}
                    </CategoryRow>
                  );
                })}
              </ol>
            </SortableContext>
          </DndContext>
          <p className="flex items-start gap-2 border-t bg-muted/40 px-4 py-3 text-sm text-muted-foreground">
            {savingOrder && <Loader2 className="mt-0.5 size-4 shrink-0 animate-spin" />}
            <span>
              Drag the handle<span className="sm:hidden"> (press and hold)</span> or use the arrows to change the
              order. It saves by itself.
            </span>
          </p>
        </div>
      )}

      <CategorySheet
        target={editing}
        uploadsEnabled={uploadsEnabled}
        mains={mains.map(({ id, name }) => ({ id, name }))}
        onClose={() => setEditing(null)}
        onSaved={afterChange}
        onDelete={(id) => {
          const category = items.find((c) => c.id === id);
          setEditing(null);
          if (category) setDeleting(deleteTarget(category));
        }}
      />
      <CategoryDeleteDialog
        target={deleting}
        others={items.filter((c) => c.id !== deleting?.id).map((c) => ({ id: c.id, name: categoryPath(c, items) }))}
        onClose={() => setDeleting(null)}
        onDeleted={afterChange}
      />
    </>
  );
}

function CategoryRow({
  category,
  index,
  last,
  disabled,
  onMove,
  onEdit,
  onDelete,
  children,
}: {
  category: CategoryItem;
  index: number;
  last: boolean;
  disabled: boolean;
  onMove: (by: -1 | 1) => void;
  onEdit: () => void;
  onDelete: () => void;
  /** A main category's sub-category list */
  children?: React.ReactNode;
}) {
  const sub = category.parentId !== null;
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = useSortable({
    id: category.id,
  });
  const count = category.productCount;

  return (
    <li
      ref={setNodeRef}
      style={{ transform: CSS.Transform.toString(transform), transition }}
      className={cn("relative bg-card", isDragging && "z-10 shadow-lift")}
    >
      <div className={cn("flex items-center gap-2 px-2 py-3 sm:gap-3 sm:px-3", sub && "bg-muted/30 pl-5 sm:pl-10")}>
        <button
          ref={setActivatorNodeRef}
          type="button"
          {...attributes}
          {...listeners}
          className="grid size-10 shrink-0 cursor-grab touch-none place-items-center rounded-lg text-muted-foreground hover:bg-muted active:cursor-grabbing"
          aria-label={`Reorder ${category.name}. Press space to pick up.`}
        >
          <GripVertical className="size-5" />
        </button>

        {sub ? (
          <CornerDownRight className="hidden size-4 shrink-0 text-muted-foreground sm:block" aria-hidden />
        ) : (
          <span className="numeric hidden w-5 shrink-0 text-center text-sm text-muted-foreground sm:block">{index + 1}</span>
        )}

        <div className="relative grid size-12 shrink-0 place-items-center overflow-hidden rounded-xl border bg-brand-50 font-heading text-lg font-semibold text-brand-800">
          {category.image ? (
            <Image src={thumbnailUrl(category.image, 96)} alt="" fill sizes="48px" className="object-cover" unoptimized />
          ) : (
            category.name.charAt(0).toUpperCase()
          )}
        </div>

        <button type="button" onClick={onEdit} className="min-w-0 flex-1 text-left">
          <span className="flex items-center gap-2">
            <span className="truncate font-medium">{category.name}</span>
            {!category.isActive && <Badge className="bg-muted text-muted-foreground">Hidden</Badge>}
          </span>
          <span className="block truncate text-sm text-muted-foreground">
            {count === 0 ? "No products yet" : count === 1 ? "1 product" : `${count} products`}
            {category.childCount > 0 && ` · ${category.childCount} sub-${category.childCount === 1 ? "category" : "categories"}`}
          </span>
        </button>

        <div className="flex shrink-0 items-center">
          <Button variant="ghost" size="icon" className="size-10 sm:size-9" disabled={disabled || index === 0} onClick={() => onMove(-1)} aria-label={`Move ${category.name} up`}>
            <ArrowUp />
          </Button>
          <Button variant="ghost" size="icon" className="size-10 sm:size-9" disabled={disabled || last} onClick={() => onMove(1)} aria-label={`Move ${category.name} down`}>
            <ArrowDown />
          </Button>
          <Button variant="ghost" size="icon" className="hidden size-9 sm:inline-flex" onClick={onEdit} aria-label={`Edit ${category.name}`}>
            <Pencil />
          </Button>
          <Button variant="ghost" size="icon" className="hidden size-9 hover:text-destructive sm:inline-flex" onClick={onDelete} aria-label={`Delete ${category.name}`}>
            <Trash2 />
          </Button>
        </div>
      </div>
      {children}
    </li>
  );
}
