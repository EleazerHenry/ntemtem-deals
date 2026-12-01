import Image from "next/image";
import { cn } from "@/lib/utils";

// The client's brand art (ntemtem-brand set). On light backgrounds: the horizontal
// lockup — cart icon + "Ntemtem DEALS" wordmark, both cut from the client's logo.png.
// The wordmark's black text disappears on dark backgrounds, so there we use the round
// badge (it has its own white disc) next to the name in light text.
const LOCKUP = { src: "/brand/logo-horizontal.png", width: 669, height: 160 };
const BADGE = { src: "/brand/badge.png", width: 192, height: 192 };

export function Logo({
  tone = "dark",
  className,
  priority = false,
}: {
  /** "dark" = for light backgrounds (default); "light" = for dark backgrounds */
  tone?: "dark" | "light";
  className?: string;
  /** Load it first — for the logo at the top of the page */
  priority?: boolean;
}) {
  if (tone === "light") {
    return (
      <span className={cn("inline-flex items-center gap-3", className)}>
        <Image
          src={BADGE.src}
          width={BADGE.width}
          height={BADGE.height}
          alt=""
          unoptimized
          priority={priority}
          className="size-11 shrink-0 rounded-full"
        />
        <span className="font-heading text-lg leading-none font-bold tracking-tight text-paper">
          Ntemtem <span className="text-brand-500">Deals</span>
        </span>
      </span>
    );
  }
  return (
    <Image
      src={LOCKUP.src}
      width={LOCKUP.width}
      height={LOCKUP.height}
      alt="Ntemtem Deals"
      unoptimized // already sized and compressed; served as-is
      priority={priority}
      className={cn("h-10 w-auto sm:h-11", className)}
    />
  );
}
