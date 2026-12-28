// A sign-out which the server was not told of. Its flag holds the user id, so that a reload keeps
// it. A browser which blocks storage has no flag, and a reload brings such a session back.
import { authLogout, getMe } from "@/api";
import {
  getCsrfToken,
  isApiErrorCode,
  isApiErrorStatus,
  setCsrfToken,
  unwrapApiResult,
} from "@/lib/api-client";

const KEY = "flight-briefing-sign-out";

// `done`: this browser has no session left to end; `other`: it has one which stays
export type SignOutResult = "done" | "other" | "failed";

export function pendingSignOut(): string | null {
  try {
    return window.localStorage.getItem(KEY);
  } catch {
    return null;
  }
}

// false when it cannot be kept
export function keepSignOut(userId: string): boolean {
  try {
    window.localStorage.setItem(KEY, userId);
    return true;
  } catch {
    return false;
  }
}

export function dropSignOut(userId: string): void {
  try {
    if (window.localStorage.getItem(KEY) === userId) {
      window.localStorage.removeItem(KEY);
    }
  } catch {
    // the next start finds the session over
  }
}

export function listenToSignOut(listener: () => void): () => void {
  const receive = ({ key }: StorageEvent) => {
    if (key === KEY || key === null) {
      listener();
    }
  };
  window.addEventListener("storage", receive);
  return () => window.removeEventListener("storage", receive);
}

export async function revokeServerSession(): Promise<boolean> {
  try {
    const result = await authLogout();
    return Boolean(result.response?.ok || result.response?.status === 401);
  } catch {
    return false;
  }
}

// asks who the session is of, outside the query cache, so that nothing of it is shown
export async function finishSignOut(): Promise<SignOutResult> {
  const userId = pendingSignOut();
  if (!userId) {
    return "done";
  }
  let me: { user_id: string; csrf_token: string };
  try {
    me = unwrapApiResult(await getMe());
  } catch (error) {
    // no session, or one which the server gives nothing and offers no logout for
    if (isApiErrorStatus(error, 401) || isApiErrorCode(error, "account_not_allowed")) {
      dropSignOut(userId);
      return isApiErrorStatus(error, 401) ? "done" : "other";
    }
    // unless another tab got through
    return pendingSignOut() === userId ? "failed" : "done";
  }
  if (me.user_id !== userId) {
    dropSignOut(userId);
    return "other";
  }
  // another tab has finished it meanwhile, after which the same user may have signed in again
  if (pendingSignOut() !== userId) {
    return "done";
  }
  setCsrfToken(me.csrf_token);
  const revoked = await revokeServerSession();
  // unless a session which arrived meanwhile has set its own
  if (getCsrfToken() === me.csrf_token) {
    setCsrfToken(null);
  }
  if (revoked) {
    dropSignOut(userId);
    return "done";
  }
  return pendingSignOut() === userId ? "failed" : "done";
}
