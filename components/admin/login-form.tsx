"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { signIn } from "next-auth/react";
import { ArrowLeft, Eye, EyeOff, Loader2, ShieldCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { RATE_LIMITED, SERVICE_UNAVAILABLE, TWO_FACTOR_INVALID, TWO_FACTOR_REQUIRED } from "@/lib/auth-errors";

// Only follow callbacks back into the admin — never off-site.
function safeCallback(url?: string) {
  if (!url?.startsWith("/admin")) return "/admin";
  // Resolve like the browser would, so only admin pages on this site get through
  const base = "https://store.invalid";
  const target = URL.canParse(url, base) ? new URL(url, base) : null;
  if (!target || target.origin !== base || !/^\/admin(\/|$)/.test(target.pathname) || target.pathname.startsWith("/admin/login")) return "/admin";
  return target.pathname + target.search + target.hash;
}

type Step = { kind: "password" } | { kind: "code"; email: string; password: string; backup: boolean };

export function LoginForm({ callbackUrl, notAdmin }: { callbackUrl?: string; notAdmin?: boolean }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [showPassword, setShowPassword] = useState(false);
  const [step, setStep] = useState<Step>({ kind: "password" });
  const [code, setCode] = useState("");
  const [error, setError] = useState(
    notAdmin ? "That account doesn't have admin access. Sign in with the admin account." : "",
  );

  function attempt(email: string, password: string, twoStepCode?: string) {
    startTransition(async () => {
      const result = await signIn("credentials", { email, password, code: twoStepCode ?? "", redirect: false });
      if (!result || result.error) {
        if (result?.error === TWO_FACTOR_REQUIRED) {
          setStep({ kind: "code", email, password, backup: false });
          setCode("");
          return;
        }
        setError(
          result?.error === SERVICE_UNAVAILABLE
            ? "We couldn't reach the store right now. Check your internet connection and try again in a moment."
            : result?.error === RATE_LIMITED
              ? "Too many sign-in attempts. Wait 15 minutes and try again."
              : result?.error === TWO_FACTOR_INVALID
                ? step.kind === "code" && step.backup
                  ? "That backup code didn't work. Check it, or use one you haven't used before."
                  : "That code didn't work. Type the newest code from the app — it changes every 30 seconds."
                : "That email and password don't match. Check for typos and try again.",
        );
        return;
      }
      router.replace(safeCallback(callbackUrl));
      router.refresh();
    });
  }

  function onPasswordSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setError("");
    attempt(String(form.get("email") ?? ""), String(form.get("password") ?? ""));
  }

  if (step.kind === "code") {
    const ready = step.backup ? code.replace(/[\s-]/g, "").length === 8 : code.replace(/\s/g, "").length === 6;
    return (
      <form
        onSubmit={(event) => {
          event.preventDefault();
          setError("");
          attempt(step.email, step.password, code);
        }}
        className="space-y-5"
        noValidate
      >
        <div className="flex items-start gap-3 rounded-xl bg-muted px-4 py-3.5">
          <ShieldCheck className="mt-0.5 size-5 shrink-0 text-brand-700" />
          <p className="text-sm">
            {step.backup
              ? "Type one of the backup codes you saved when you turned on two-step sign-in. Each one works once."
              : "Open your authenticator app (Google Authenticator or Authy) and type the 6-digit code for Ntemtem Deals."}
          </p>
        </div>

        <div className="space-y-2">
          <Label htmlFor="two-step-code">{step.backup ? "Backup code" : "6-digit code"}</Label>
          <Input
            id="two-step-code"
            name="code"
            value={code}
            onChange={(e) => {
              setCode(step.backup ? e.target.value.slice(0, 12) : e.target.value.replace(/[^\d ]/g, "").slice(0, 7));
              setError("");
            }}
            inputMode={step.backup ? "text" : "numeric"}
            autoComplete="one-time-code"
            autoCapitalize="none"
            autoFocus
            placeholder={step.backup ? "xxxx-xxxx" : "123 456"}
            className="h-12 text-center font-mono text-lg tracking-[0.3em]"
            aria-invalid={error ? true : undefined}
          />
        </div>

        {error && (
          <p role="alert" className="rounded-lg bg-destructive/10 px-3 py-2.5 text-sm text-destructive">
            {error}
          </p>
        )}

        <Button type="submit" size="xl" className="w-full" disabled={pending || !ready}>
          {pending && <Loader2 className="animate-spin" data-icon="inline-start" />}
          {pending ? "Checking…" : "Sign in"}
        </Button>

        <div className="flex items-center justify-between gap-4 text-sm">
          <button
            type="button"
            onClick={() => {
              setStep({ ...step, backup: !step.backup });
              setCode("");
              setError("");
            }}
            className="font-medium text-brand-700 hover:underline"
          >
            {step.backup ? "Use the app code instead" : "Lost your phone? Use a backup code"}
          </button>
          <button
            type="button"
            onClick={() => {
              setStep({ kind: "password" });
              setCode("");
              setError("");
            }}
            className="inline-flex items-center gap-1 text-muted-foreground hover:text-foreground"
          >
            <ArrowLeft className="size-4" /> Back
          </button>
        </div>
      </form>
    );
  }

  return (
    <form onSubmit={onPasswordSubmit} className="space-y-5" noValidate>
      <div className="space-y-2">
        <Label htmlFor="email">Email</Label>
        <Input
          id="email"
          name="email"
          type="email"
          autoComplete="email"
          inputMode="email"
          required
          className="h-12 text-base"
          placeholder="you@ntemtemdeals.com"
        />
      </div>

      <div className="space-y-2">
        <Label htmlFor="password">Password</Label>
        <div className="relative">
          <Input
            id="password"
            name="password"
            type={showPassword ? "text" : "password"}
            autoComplete="current-password"
            required
            className="h-12 pr-12 text-base"
          />
          <button
            type="button"
            onClick={() => setShowPassword((v) => !v)}
            className="absolute inset-y-0 right-0 grid w-12 place-items-center text-muted-foreground hover:text-foreground"
            aria-label={showPassword ? "Hide password" : "Show password"}
          >
            {showPassword ? <EyeOff className="size-5" /> : <Eye className="size-5" />}
          </button>
        </div>
      </div>

      {error && (
        <p role="alert" className="rounded-lg bg-destructive/10 px-3 py-2.5 text-sm text-destructive">
          {error}
        </p>
      )}

      <Button type="submit" size="xl" className="w-full" disabled={pending}>
        {pending && <Loader2 className="animate-spin" data-icon="inline-start" />}
        {pending ? "Signing in…" : "Sign in"}
      </Button>
    </form>
  );
}
