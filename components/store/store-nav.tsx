"use client";

import { useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { ChevronDown, ChevronRight, Menu } from "lucide-react";
import { WhatsAppIcon } from "@/components/brand/whatsapp-icon";
import { Logo } from "@/components/brand/logo";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Sheet, SheetContent, SheetDescription, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { cn } from "@/lib/utils";

/** In tree order: each main category followed by its sub-categories */
type NavCategory = { id: string; name: string; slug: string; productCount: number; parentId: string | null };

function groups(categories: NavCategory[]) {
  return categories
    .filter((c) => !c.parentId)
    .map((main) => ({ main, subs: categories.filter((c) => c.parentId === main.id) }));
}

const navItemClass = (active: boolean) =>
  cn(
    "relative flex h-11 items-center gap-1 px-3 text-sm font-medium transition-colors outline-none focus-visible:ring-3 focus-visible:ring-ring/50",
    active ? "text-foreground" : "text-muted-foreground hover:text-foreground data-[state=open]:text-foreground",
  );
const ActiveBar = () => <span className="absolute inset-x-3 bottom-0 h-0.5 rounded-full bg-brand-500" />;
type LinkItem = { label: string; href: string };

/** Desktop category row under the header. A main category with sub-categories opens a small menu. */
export function CategoryNav({ categories }: { categories: NavCategory[] }) {
  const pathname = usePathname();
  const onShop = pathname === "/shop";
  return (
    <nav aria-label="Categories" className="hidden border-t md:block">
      <ul className="mx-auto flex max-w-7xl gap-1 overflow-x-auto px-4 sm:px-8 [&::-webkit-scrollbar]:hidden">
        <li className="shrink-0">
          <Link href="/shop" aria-current={onShop ? "page" : undefined} className={navItemClass(onShop)}>
            All products
            {onShop && <ActiveBar />}
          </Link>
        </li>
        {groups(categories).map(({ main, subs }) => {
          const href = `/categories/${main.slug}`;
          const active = pathname === href || subs.some((s) => pathname === `/categories/${s.slug}`);
          if (subs.length === 0) {
            return (
              <li key={main.slug} className="shrink-0">
                <Link href={href} aria-current={pathname === href ? "page" : undefined} className={navItemClass(active)}>
                  {main.name}
                  {active && <ActiveBar />}
                </Link>
              </li>
            );
          }
          return (
            <li key={main.slug} className="shrink-0">
              <DropdownMenu modal={false}>
                <DropdownMenuTrigger className={navItemClass(active)}>
                  {main.name}
                  <ChevronDown className="size-3.5 opacity-60" aria-hidden />
                  {active && <ActiveBar />}
                </DropdownMenuTrigger>
                <DropdownMenuContent className="w-auto min-w-56 p-1.5">
                  <DropdownMenuItem asChild className="h-10 px-3 font-semibold">
                    <Link href={href}>All {main.name}</Link>
                  </DropdownMenuItem>
                  <DropdownMenuSeparator />
                  {subs.map((sub) => (
                    <DropdownMenuItem key={sub.slug} asChild className="h-10 justify-between gap-6 px-3">
                      <Link href={`/categories/${sub.slug}`}>
                        {sub.name}
                        <span className="numeric text-xs text-muted-foreground">{sub.productCount}</span>
                      </Link>
                    </DropdownMenuItem>
                  ))}
                </DropdownMenuContent>
              </DropdownMenu>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

/** Phone menu: categories first, then help links. */
export function MobileMenu({
  categories,
  help,
  whatsapp,
}: {
  categories: NavCategory[];
  help: readonly LinkItem[];
  whatsapp: string | null;
}) {
  const [open, setOpen] = useState(false);
  const close = () => setOpen(false);

  return (
    <Sheet open={open} onOpenChange={setOpen}>
      <SheetTrigger className="-ml-2 grid size-11 place-items-center rounded-full hover:bg-muted md:hidden" aria-label="Open menu">
        <Menu className="size-[22px]" />
      </SheetTrigger>
      <SheetContent side="left" className="w-[88%] max-w-sm gap-0 overflow-y-auto p-0">
        <SheetTitle className="sr-only">Menu</SheetTitle>
        <SheetDescription className="sr-only">Browse categories and help pages</SheetDescription>
        <div className="ghana-stripe h-1 shrink-0" />
        <div className="px-5 pt-5 pb-3">
          <Link href="/" onClick={close}>
            <Logo />
          </Link>
        </div>
        <nav className="px-3 pb-6">
          <p className="eyebrow px-2 pt-4 pb-2 text-[0.65rem] text-muted-foreground">Shop</p>
          <MenuLink href="/shop" onClick={close} label="All products" />
          {groups(categories).map(({ main, subs }) => (
            <div key={main.slug}>
              <MenuLink
                href={`/categories/${main.slug}`}
                onClick={close}
                label={main.name}
                meta={main.productCount > 0 ? String(main.productCount) : undefined}
              />
              {subs.length > 0 && (
                <div className="mb-1 ml-4 border-l pl-2">
                  {subs.map((sub) => (
                    <MenuLink
                      key={sub.slug}
                      href={`/categories/${sub.slug}`}
                      onClick={close}
                      label={sub.name}
                      meta={String(sub.productCount)}
                      small
                    />
                  ))}
                </div>
              )}
            </div>
          ))}
          <p className="eyebrow px-2 pt-6 pb-2 text-[0.65rem] text-muted-foreground">Help</p>
          {help.map((h) => (
            <MenuLink key={h.href} href={h.href} onClick={close} label={h.label} />
          ))}
          {whatsapp && (
            <a
              href={whatsapp}
              target="_blank"
              rel="noreferrer"
              className="mt-6 flex items-center justify-center gap-2 rounded-xl bg-[#25D366] px-4 py-3 font-semibold text-ink"
            >
              <WhatsAppIcon className="size-5" /> Chat with us on WhatsApp
            </a>
          )}
        </nav>
      </SheetContent>
    </Sheet>
  );
}

function MenuLink({
  href,
  label,
  meta,
  small,
  onClick,
}: {
  href: string;
  label: string;
  meta?: string;
  /** A sub-category, listed under its main category */
  small?: boolean;
  onClick: () => void;
}) {
  return (
    <Link
      href={href}
      onClick={onClick}
      className={cn(
        "flex items-center justify-between rounded-xl px-2 hover:bg-muted",
        small ? "h-11 text-sm text-muted-foreground hover:text-foreground" : "h-12 text-[0.95rem] font-medium",
      )}
    >
      {label}
      <span className="flex items-center gap-1.5 text-muted-foreground">
        {meta && <span className="numeric text-xs">{meta}</span>}
        <ChevronRight className="size-4" />
      </span>
    </Link>
  );
}
