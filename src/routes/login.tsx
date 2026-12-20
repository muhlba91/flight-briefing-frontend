import { useNavigate } from "@tanstack/react-router";
import { AlertCircle, LogIn, Plane } from "lucide-react";
import { useEffect } from "react";

import { ADVISORY_NOTICE } from "@/components/layout/app-shell";
import { Button } from "@/components/ui/button";
import { sanitizeNextPath, useAuth } from "@/lib/auth";

const AUTH_ERROR_MESSAGES = new Map<string, string>([
  ["access_denied", "Sign-in was canceled. Try again when ready."],
  ["invalid_state", "The sign-in session expired. Try signing in again."],
  [
    "logout_failed",
    "Signed out on this device, but the server session could not be revoked. Sign in again or clear browser cookies on a shared device.",
  ],
  ["auth_failed", "Sign-in could not be completed. Try again or contact the administrator."],
]);

export function resolveAuthErrorMessage(code: string | null | undefined): string | null {
  if (!code) {
    return null;
  }
  return AUTH_ERROR_MESSAGES.get(code) ?? AUTH_ERROR_MESSAGES.get("auth_failed") ?? null;
}

function readAuthErrorCode(): string | null {
  if (typeof window === "undefined") {
    return null;
  }
  return new URLSearchParams(window.location.search).get("error");
}

function readNextPath(): string | undefined {
  if (typeof window === "undefined") {
    return undefined;
  }
  return sanitizeNextPath(new URLSearchParams(window.location.search).get("next")) ?? undefined;
}

export function LoginPage({ errorCode, nextPath }: { errorCode?: string; nextPath?: string }) {
  const auth = useAuth();
  const navigate = useNavigate();
  const errorMessage = resolveAuthErrorMessage(
    errorCode ?? (auth.logoutFailed ? "logout_failed" : readAuthErrorCode()),
  );
  const resolvedNext = sanitizeNextPath(nextPath) ?? readNextPath();

  useEffect(() => {
    if (auth.status === "authenticated") {
      void navigate({ to: "/", replace: true });
    }
  }, [auth.status, navigate]);

  return (
    <div className="flex min-h-dvh flex-col items-center justify-center bg-background px-4 py-8 text-foreground">
      <main className="flex w-full max-w-md flex-col gap-5 rounded-xl border border-border bg-card p-6 text-card-foreground shadow-card">
        <div className="flex items-center gap-3">
          <span
            aria-hidden="true"
            className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-accent text-accent-foreground"
          >
            <Plane className="size-5" />
          </span>
          <div>
            <h1 className="text-xl font-bold tracking-tight">Flight Briefing</h1>
            <p className="text-sm text-muted-foreground">Advisory VFR flight briefing assistant</p>
          </div>
        </div>

        {errorMessage ? (
          <div
            role="alert"
            className="flex items-start gap-2.5 rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2.5 text-sm text-destructive"
          >
            <AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
            <p>{errorMessage}</p>
          </div>
        ) : null}

        <p className="text-sm leading-relaxed text-muted-foreground">
          Sign in with your account to access your pilot profile, personal minima, aircraft data,
          and reference aerodromes.
        </p>

        <Button
          type="button"
          onClick={() => auth.login(resolvedNext)}
          disabled={auth.status === "loading"}
          className="min-h-11 w-full gap-2 text-sm font-semibold"
        >
          <LogIn className="size-4" aria-hidden="true" />
          <span>Sign in</span>
        </Button>

        <p className="border-t border-dashed border-border-strong pt-4 text-xs leading-relaxed text-muted-foreground">
          {ADVISORY_NOTICE}
        </p>
      </main>
    </div>
  );
}
