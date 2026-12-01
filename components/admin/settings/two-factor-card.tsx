"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Check, Copy, Download, KeyRound, Loader2, ShieldCheck, ShieldOff, Smartphone } from "lucide-react";
import { toast } from "sonner";
import {
  cancelTwoFactorSetup,
  confirmTwoFactorSetup,
  disableTwoFactor,
  regenerateBackupCodes,
  startTwoFactorSetup,
} from "@/app/admin/(panel)/settings/actions";
import { Field } from "@/components/admin/form-section";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

type Status = { enabled: boolean; backupCodesLeft: number };
type View =
  | { step: "idle" }
  | { step: "setup"; qrDataUrl: string; manualKey: string }
  | { step: "codes"; codes: string[]; fresh: boolean }
  | { step: "confirm-password"; purpose: "regenerate" | "disable" };

/** Settings → Two-step sign-in. Plain words for a non-technical owner. */
export function TwoFactorCard({ status, email }: { status: Status; email: string }) {
  const router = useRouter();
  const [view, setView] = useState<View>({ step: "idle" });
  const [pending, startTransition] = useTransition();

  function start() {
    startTransition(async () => {
      const result = await startTwoFactorSetup();
      if (!result.ok) return void toast.error(result.error);
      setView({ step: "setup", qrDataUrl: result.qrDataUrl, manualKey: result.manualKey });
    });
  }

  if (view.step === "setup") {
    return (
      <SetupSteps
        qrDataUrl={view.qrDataUrl}
        manualKey={view.manualKey}
        onCancel={() => {
          setView({ step: "idle" });
          void cancelTwoFactorSetup();
        }}
        onEnabled={(codes) => {
          toast.success("Two-step sign-in is on");
          setView({ step: "codes", codes, fresh: true });
        }}
      />
    );
  }

  if (view.step === "codes") {
    return (
      <BackupCodes
        codes={view.codes}
        email={email}
        fresh={view.fresh}
        onDone={() => {
          setView({ step: "idle" });
          router.refresh();
        }}
      />
    );
  }

  if (view.step === "confirm-password") {
    return (
      <PasswordConfirm
        purpose={view.purpose}
        onCancel={() => setView({ step: "idle" })}
        onDone={(codes) => {
          if (codes) {
            toast.success("New backup codes made — the old ones no longer work");
            setView({ step: "codes", codes, fresh: false });
          } else {
            toast.success("Two-step sign-in is off");
            setView({ step: "idle" });
            router.refresh();
          }
        }}
      />
    );
  }

  if (!status.enabled) {
    return (
      <div className="space-y-4">
        <p className="text-sm text-muted-foreground">
          Add a second lock to your store. After your password, you&apos;ll also type a 6-digit code from an app on your
          phone — so even someone who learns your password can&apos;t get in.
        </p>
        <Button type="button" size="lg" onClick={start} disabled={pending}>
          {pending ? <Loader2 className="animate-spin" data-icon="inline-start" /> : <ShieldCheck data-icon="inline-start" />}
          Turn on two-step sign-in
        </Button>
      </div>
    );
  }

  const low = status.backupCodesLeft <= 3;
  return (
    <div className="space-y-4">
      <p className="flex items-center gap-2.5 rounded-xl bg-success/10 px-3.5 py-3 text-sm">
        <ShieldCheck className="size-5 shrink-0 text-success" />
        <span>
          <strong className="font-semibold">Two-step sign-in is on.</strong> Signing in needs your password and a code from
          your phone.
        </span>
      </p>
      <p className={low ? "rounded-xl bg-warning/25 px-3.5 py-3 text-sm" : "text-sm text-muted-foreground"}>
        <KeyRound className="mr-1.5 inline size-4 align-[-3px]" />
        {status.backupCodesLeft === 0
          ? "You have no backup codes left. Make new ones now in case you lose your phone."
          : `${status.backupCodesLeft} backup ${status.backupCodesLeft === 1 ? "code" : "codes"} left.${low ? " Make new ones soon." : ""}`}
      </p>
      <div className="flex flex-wrap gap-2">
        <Button type="button" variant="outline" onClick={() => setView({ step: "confirm-password", purpose: "regenerate" })}>
          <KeyRound data-icon="inline-start" /> Get new backup codes
        </Button>
        <Button type="button" variant="ghost" className="text-destructive" onClick={() => setView({ step: "confirm-password", purpose: "disable" })}>
          <ShieldOff data-icon="inline-start" /> Turn off
        </Button>
      </div>
    </div>
  );
}

function SetupSteps({
  qrDataUrl,
  manualKey,
  onCancel,
  onEnabled,
}: {
  qrDataUrl: string;
  manualKey: string;
  onCancel: () => void;
  onEnabled: (codes: string[]) => void;
}) {
  const [code, setCode] = useState("");
  const [error, setError] = useState("");
  const [pending, startTransition] = useTransition();

  function confirm(event: React.FormEvent) {
    event.preventDefault();
    setError("");
    startTransition(async () => {
      const result = await confirmTwoFactorSetup(code);
      if (!result.ok) return void setError(result.error);
      onEnabled(result.backupCodes);
    });
  }

  return (
    <form onSubmit={confirm} className="space-y-6">
      <ol className="space-y-6">
        <li className="flex gap-3">
          <StepNumber n={1} />
          <div className="space-y-1">
            <p className="font-medium">Get an authenticator app</p>
            <p className="text-sm text-muted-foreground">
              Install <strong>Google Authenticator</strong> or <strong>Authy</strong> from the App Store or Play Store.
              It&apos;s free.
            </p>
          </div>
        </li>
        <li className="flex gap-3">
          <StepNumber n={2} />
          <div className="min-w-0 flex-1 space-y-3">
            <p className="font-medium">Scan this with the app</p>
            <p className="text-sm text-muted-foreground">In the app, tap + (add) → “Scan a QR code”, then point your camera here.</p>
            {/* eslint-disable-next-line @next/next/no-img-element -- a data: URL made on the server */}
            <img src={qrDataUrl} alt="QR code to add Ntemtem Deals to your authenticator app" width={200} height={200} className="rounded-xl border bg-white p-2" />
            <details className="text-sm">
              <summary className="cursor-pointer font-medium text-brand-700">Can&apos;t scan? Type this key instead</summary>
              <p className="mt-2 text-muted-foreground">Choose “Enter a setup key”, use any name (e.g. Ntemtem Deals), and type:</p>
              <code id="two-factor-manual-key" className="mt-2 block rounded-lg bg-muted px-3 py-2 font-mono text-sm tracking-wider break-all">
                {manualKey}
              </code>
            </details>
          </div>
        </li>
        <li className="flex gap-3">
          <StepNumber n={3} />
          <div className="flex-1">
            <Field
              id="two-factor-code"
              label="Type the 6-digit code the app shows"
              error={error}
              hint="This proves the app is set up. Two-step sign-in only turns on after this works."
            >
              <Input
                id="two-factor-code"
                value={code}
                onChange={(e) => {
                  setCode(e.target.value.replace(/[^\d ]/g, "").slice(0, 7));
                  setError("");
                }}
                inputMode="numeric"
                autoComplete="one-time-code"
                placeholder="123 456"
                className="h-12 max-w-48 text-center font-mono text-lg tracking-[0.3em]"
                aria-invalid={error ? true : undefined}
              />
            </Field>
          </div>
        </li>
      </ol>
      <div className="flex flex-wrap gap-2">
        <Button type="submit" size="lg" disabled={pending || code.replace(/\s/g, "").length !== 6}>
          {pending && <Loader2 className="animate-spin" data-icon="inline-start" />}
          Turn on
        </Button>
        <Button type="button" variant="ghost" size="lg" onClick={onCancel} disabled={pending}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

function StepNumber({ n }: { n: number }) {
  return <span className="grid size-7 shrink-0 place-items-center rounded-full bg-ink text-sm font-semibold text-paper">{n}</span>;
}

function BackupCodes({ codes, email, fresh, onDone }: { codes: string[]; email: string; fresh: boolean; onDone: () => void }) {
  const [saved, setSaved] = useState(false);
  const text = [
    "Ntemtem Deals — admin backup codes",
    `Account: ${email}`,
    "Each code works once. Use one if you can't get a code from your phone.",
    "",
    ...codes,
  ].join("\n");

  return (
    <div className="space-y-5">
      <div className="space-y-1">
        <p className="font-semibold">{fresh ? "Last step: save your backup codes" : "Your new backup codes"}</p>
        <p className="text-sm text-muted-foreground">
          Save these somewhere safe — they&apos;re your way in if you lose your phone. Each one works once. You won&apos;t
          see them again.
        </p>
      </div>
      <ul id="two-factor-backup-codes" className="grid grid-cols-2 gap-2 rounded-xl border bg-muted/50 p-4 font-mono text-base sm:grid-cols-5 sm:text-sm">
        {codes.map((c) => (
          <li key={c} className="text-center tracking-wider">
            {c}
          </li>
        ))}
      </ul>
      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          variant="outline"
          onClick={() =>
            navigator.clipboard.writeText(text).then(
              () => toast.success("Copied — paste them somewhere safe"),
              () => toast.error("Couldn't copy. Download them instead."),
            )
          }
        >
          <Copy data-icon="inline-start" /> Copy
        </Button>
        <Button
          type="button"
          variant="outline"
          onClick={() => {
            const url = URL.createObjectURL(new Blob([text], { type: "text/plain" }));
            const a = Object.assign(document.createElement("a"), { href: url, download: "ntemtem-deals-backup-codes.txt" });
            a.click();
            URL.revokeObjectURL(url);
          }}
        >
          <Download data-icon="inline-start" /> Download
        </Button>
      </div>
      <label className="flex cursor-pointer items-start gap-2.5 text-sm">
        <input type="checkbox" checked={saved} onChange={(e) => setSaved(e.target.checked)} className="mt-0.5 size-4 accent-brand-500" />
        I&apos;ve saved my backup codes somewhere safe
      </label>
      <Button type="button" size="lg" disabled={!saved} onClick={onDone}>
        <Check data-icon="inline-start" /> Done
      </Button>
    </div>
  );
}

function PasswordConfirm({
  purpose,
  onCancel,
  onDone,
}: {
  purpose: "regenerate" | "disable";
  onCancel: () => void;
  onDone: (codes?: string[]) => void;
}) {
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [pending, startTransition] = useTransition();

  function submit(event: React.FormEvent) {
    event.preventDefault();
    setError("");
    startTransition(async () => {
      if (purpose === "regenerate") {
        const result = await regenerateBackupCodes(password);
        if (!result.ok) return void setError(result.error);
        onDone(result.backupCodes);
      } else {
        const result = await disableTwoFactor(password);
        if (!result.ok) return void setError(result.error);
        onDone();
      }
    });
  }

  return (
    <form onSubmit={submit} className="space-y-4">
      <p className="text-sm">
        {purpose === "regenerate" ? (
          <>
            <Smartphone className="mr-1.5 inline size-4 align-[-3px]" />
            New codes replace all your old ones — the old ones stop working.
          </>
        ) : (
          <>Turning this off means only your password protects your store.</>
        )}
      </p>
      <Field id="two-factor-password" label="Enter your password to confirm" error={error}>
        <Input
          id="two-factor-password"
          type="password"
          autoComplete="current-password"
          value={password}
          onChange={(e) => {
            setPassword(e.target.value);
            setError("");
          }}
          className="h-11 max-w-sm"
          aria-invalid={error ? true : undefined}
        />
      </Field>
      <div className="flex flex-wrap gap-2">
        <Button type="submit" variant={purpose === "disable" ? "destructive" : "default"} disabled={pending || !password}>
          {pending && <Loader2 className="animate-spin" data-icon="inline-start" />}
          {purpose === "regenerate" ? "Make new codes" : "Turn off two-step sign-in"}
        </Button>
        <Button type="button" variant="ghost" onClick={onCancel} disabled={pending}>
          Cancel
        </Button>
      </div>
    </form>
  );
}
