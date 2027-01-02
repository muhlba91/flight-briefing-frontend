import { Link, useNavigate, useRouter } from "@tanstack/react-router";
import { AlertCircle, LogIn, Plane } from "lucide-react";
import { useEffect } from "react";

import { ADVISORY_NOTICE } from "@/components/layout/app-shell";
import { RetryButton } from "@/components/retry-button";
import { SessionStatus } from "@/components/session-status";
import { Button } from "@/components/ui/button";
import { sanitizeNextPath, useAuth } from "@/lib/auth";
import { useIsOffline } from "@/lib/online";
import { useDocumentTitle } from "@/lib/use-document-title";

const AUTH_ERROR_MESSAGES = new Map<string, string>([
  ["access_denied", "Sign-in was canceled. Try again when ready."],
  [
    "account_not_allowed",
    "Your account is not allowed to use this app. Contact the administrator.",
  ],
  ["invalid_state", "The sign-in session expired. Try signing in again."],
  [
    "logout_failed",
    "Signed out on this device, but the server session could not be revoked. Sign in again or clear browser cookies on a shared device.",
  ],
  ["auth_failed", "Sign-in could not be completed. Try again or contact the administrator."],
  [
    "login_unavailable",
    "Signing in is not possible at the moment. Try again later, and use the official briefing meanwhile.",
  ],
  ["rate_limited", "Too many sign-in attempts. Wait a minute, then try again."],
]);

export function resolveAuthErrorMessage(code: string | null | undefined): string | null {
  if (!code) {
    return null;
  }
  return AUTH_ERROR_MESSAGES.get(code) ?? AUTH_ERROR_MESSAGES.get("auth_failed") ?? null;
}

const ABOUT_LINK_CLASS = "inline-flex min-h-11 items-center font-semibold text-primary";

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
  useDocumentTitle("Sign in");
  const auth = useAuth();
  const navigate = useNavigate();
  const router = useRouter();
  const isOffline = useIsOffline();
  const code = errorCode ?? (auth.logoutFailed ? "logout_failed" : readAuthErrorCode());
  const isSignOutPending = auth.signOutState === "pending";
  // the failed session check says this already, and the pending sign-out replaces any other
  const errorMessage =
    isSignOutPending || (auth.isAccountRefused && code === "account_not_allowed")
      ? null
      : resolveAuthErrorMessage(code);
  const resolvedNext = sanitizeNextPath(nextPath) ?? readNextPath();

  useEffect(() => {
    if (auth.status === "authenticated") {
      // the history takes a path with its query, which `to` does not
      if (resolvedNext) {
        router.history.replace(resolvedNext);
      } else {
        void navigate({ to: "/", replace: true });
      }
    }
  }, [auth.status, navigate, resolvedNext, router]);

  // the start finishes a sign-out before anything of the session is shown
  if (auth.isSigningOut) {
    return <SessionStatus>Signing out...</SessionStatus>;
  }

  return (
    <div className="flex min-h-dvh flex-col items-center justify-center bg-background px-4 py-8 text-foreground">
      <main className="flex w-full max-w-md flex-col gap-5 rounded-xl border border-border bg-card p-6 text-card-foreground shadow-card focus:outline-none">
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

        {auth.isSignedOutElsewhere && !isSignOutPending ? (
          <p
            role="alert"
            className="rounded-lg border border-info-border/60 bg-info-bg px-3 py-2.5 text-sm text-foreground"
          >
            You signed out in another tab.
          </p>
        ) : null}

        {errorMessage ? (
          <div
            role="alert"
            className="flex items-start gap-2.5 rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2.5 text-sm text-destructive"
          >
            <AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
            <p>{errorMessage}</p>
          </div>
        ) : null}

        {isSignOutPending ? (
          <div className="flex items-start gap-2.5 rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2.5 text-sm text-destructive">
            <AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
            <div className="flex flex-col items-start">
              <div role="alert">
                <p className="font-semibold">You are signed out on this device.</p>
                <p className="font-semibold">The server could not be told yet.</p>
                <p className="mt-1.5 text-xs text-foreground">
                  Clear browser cookies on a shared device.
                </p>
              </div>
              <RetryButton
                label="Try again"
                isRetrying={auth.isRetryingSignOut}
                onClick={auth.retrySignOut}
                className="mt-2 bg-background px-4 text-foreground"
              />
            </div>
          </div>
        ) : null}

        {auth.status === "error" ? (
          <div className="flex flex-col gap-2 rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2.5 text-sm text-destructive">
            <p role="alert">{auth.errorMessage}</p>
            {auth.isAccountRefused ? null : (
              <RetryButton
                isRetrying={auth.isChecking}
                onClick={() => void auth.refresh()}
                className="self-start bg-background px-4 text-foreground"
              />
            )}
          </div>
        ) : null}

        <p className="text-sm leading-relaxed text-muted-foreground">
          Sign in with your account to access your pilot profile, personal minima, aircraft data,
          and reference aerodromes.
        </p>

        <Button
          type="button"
          onClick={() => auth.login(resolvedNext)}
          disabled={auth.status === "loading" || isOffline}
          className="min-h-11 w-full gap-2 text-sm font-semibold"
        >
          <LogIn className="size-4" aria-hidden="true" />
          <span>Sign in</span>
        </Button>

        {isOffline ? (
          <p className="text-xs text-muted-foreground">Reconnect to sign in.</p>
        ) : isSignOutPending && auth.isSignInBlocked ? (
          <p role="alert" className="text-xs text-destructive">
            The server could not be reached.
          </p>
        ) : null}

        <div className="border-t border-dashed border-border-strong pt-4 text-xs leading-relaxed text-muted-foreground">
          <p>{ADVISORY_NOTICE}</p>
          {/* the links are high enough to tap, which the card need not show below them */}
          <p className="mt-1 -mb-3.5 flex items-center gap-2">
            <Link to="/about" search={{ next: resolvedNext }} className={ABOUT_LINK_CLASS}>
              About
            </Link>
            <span aria-hidden="true">·</span>
            <Link
              to="/about"
              hash="privacy"
              search={{ next: resolvedNext }}
              className={ABOUT_LINK_CLASS}
            >
              Privacy
            </Link>
          </p>
        </div>
      </main>
    </div>
  );
}
