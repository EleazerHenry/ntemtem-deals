"use client";

import { useRef, useState, useTransition } from "react";
import { Loader2, Plus, X } from "lucide-react";
import { toast } from "sonner";
import { createCategory } from "@/app/admin/(panel)/products/actions";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { categoryPath, treeOrder } from "@/lib/category-tree";
import { cn } from "@/lib/utils";

/** In tree order: each main category followed by its sub-categories. */
export type CategoryOption = { id: string; name: string; isActive: boolean; parentId: string | null };

const NONE = "none"; // Radix Select can't use "" as a value

export function CategoryPicker({
  id,
  value,
  onChange,
  categories,
  onCategoriesChange,
  invalid,
}: {
  id: string;
  value: string;
  onChange: (id: string) => void;
  categories: CategoryOption[];
  onCategoriesChange: (next: CategoryOption[]) => void;
  invalid?: boolean;
}) {
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState("");
  const [parentId, setParentId] = useState(NONE);
  const [error, setError] = useState("");
  const [pending, startTransition] = useTransition();
  const inputRef = useRef<HTMLInputElement>(null);
  const mains = categories.filter((c) => !c.parentId);

  function openCreate() {
    setCreating(true);
    setError("");
    requestAnimationFrame(() => inputRef.current?.focus());
  }

  function submit() {
    setError("");
    const parent = parentId === NONE ? null : parentId;
    startTransition(async () => {
      const result = await createCategory(name, parent);
      if (!result.ok) {
        setError(result.error);
        return;
      }
      if (!result.existed) {
        // Keep the list in tree order so the new sub-category sits under its parent
        onCategoriesChange(treeOrder([...categories, { ...result.category, isActive: true }], { keepOrphans: true }));
        toast.success(`Category “${categoryPath(result.category, categories)}” created`);
      } else {
        toast.info(`“${result.category.name}” already exists — selected it for you`);
      }
      onChange(result.category.id);
      setName("");
      setParentId(NONE);
      setCreating(false);
    });
  }

  return (
    <div className="space-y-3">
      <Select value={value} onValueChange={onChange}>
        <SelectTrigger
          id={id}
          aria-invalid={invalid || undefined}
          aria-describedby={`${id}-message`}
          className="h-11 w-full text-base sm:text-sm"
        >
          <SelectValue placeholder="Choose a category" />
        </SelectTrigger>
        <SelectContent position="popper">
          {categories.map((c) => (
            <SelectItem key={c.id} value={c.id} className={cn(c.parentId && "pl-5")}>
              {categoryPath(c, categories)}
              {!c.isActive && <span className="text-muted-foreground"> (hidden)</span>}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>

      {creating ? (
        <div className="space-y-3 rounded-xl border border-dashed bg-muted/40 p-3">
          <div className="space-y-2">
            <label htmlFor={`${id}-new`} className="text-sm font-medium">
              New category name
            </label>
            <Input
              ref={inputRef}
              id={`${id}-new`}
              value={name}
              onChange={(e) => setName(e.target.value)}
              onKeyDown={(e) => {
                // Enter adds the category instead of submitting the product form
                if (e.key === "Enter") {
                  e.preventDefault();
                  submit();
                }
                if (e.key === "Escape") setCreating(false);
              }}
              placeholder="e.g. Cameras"
              className="h-10 bg-card"
              aria-invalid={!!error || undefined}
            />
          </div>
          {mains.length > 0 && (
            <div className="space-y-2">
              <label htmlFor={`${id}-new-parent`} className="text-sm font-medium">
                Put it inside <span className="font-normal text-muted-foreground">(optional)</span>
              </label>
              <Select value={parentId} onValueChange={setParentId}>
                <SelectTrigger id={`${id}-new-parent`} className="h-10 w-full bg-card">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent position="popper">
                  <SelectItem value={NONE}>Nothing — a main category</SelectItem>
                  {mains.map((m) => (
                    <SelectItem key={m.id} value={m.id}>
                      {m.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}
          <div className="flex gap-2">
            <Button type="button" onClick={submit} disabled={pending || !name.trim()} className="h-10">
              {pending ? <Loader2 className="animate-spin" /> : "Add category"}
            </Button>
            <Button type="button" variant="ghost" className="h-10" onClick={() => setCreating(false)} aria-label="Cancel new category">
              <X data-icon="inline-start" /> Cancel
            </Button>
          </div>
          {error && <p className="text-sm text-destructive">{error}</p>}
        </div>
      ) : (
        <Button type="button" variant="link" className="h-auto p-0" onClick={openCreate}>
          <Plus data-icon="inline-start" /> Create a new category
        </Button>
      )}
    </div>
  );
}
