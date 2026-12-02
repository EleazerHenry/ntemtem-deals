"use client";

import { useEffect } from "react";
import { reportError } from "@/lib/report-error";
import "./globals.css";

// Last-resort page for when the whole site shell fails (very rare). It replaces
// the root layout, so it brings its own <html> and <body>.
export default function GlobalError({ error, retry }: { error: Error & { digest?: string }; retry: () => void }) {
  useEffect(() => {
    reportError(error);
  }, [error]);

  return (
    <html lang="en-GH">
      <body className="flex min-h-screen items-center justify-center bg-paper px-4 font-sans text-ink">
        <main className="max-w-md text-center">
          <h1 className="text-2xl font-semibold">Something went wrong</h1>
          <p className="mt-2 text-muted-foreground">
            The page couldn&apos;t load. Please try again — if it keeps happening, message us on WhatsApp.
          </p>
          <button
            type="button"
            onClick={() => retry()}
            className="mt-6 rounded-full bg-brand-500 px-6 py-3 font-semibold text-ink hover:bg-brand-600"
          >
            Try again
          </button>
          {error.digest && <p className="mt-6 font-mono text-xs text-muted-foreground">Reference: {error.digest}</p>}
        </main>
      </body>
    </html>
  );
}
