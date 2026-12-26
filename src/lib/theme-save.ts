// Saves the theme chosen with the toggle to the account. Of several quick changes the last one counts.
import type { QueryClient } from "@tanstack/react-query";

import type { MeResponse } from "@/api";
import { explainErrorCode, isApiErrorStatus, isNotSentError, isUnanswered } from "@/lib/api-client";
import { SessionEndedError } from "@/lib/briefing-runs";
import { closeErrorToast, showErrorToast } from "@/lib/error-toast";
import { saveSettings } from "@/lib/queries";
import { ME_QUERY_KEY, SETTINGS_QUERY_KEY } from "@/lib/query-keys";
import type { ThemePreference } from "@/lib/theme";

const THEME_TOAST_ID = "theme";

const EXPIRED =
  "Your session expired, so the theme changed on this device only. Sign in again, then change it again to save it.";

interface Choice {
  chosen: ThemePreference | null;
  isSaving: boolean;
  // chosen on the settings page: not for the save of the toggle, as it may stay unsaved
  isChosenOnPage: boolean;
  // the last choice of the toggle was made with an expired session, so it is not sent
  isExpired: boolean;
}

const NO_CHOICE: Choice = {
  chosen: null,
  isSaving: false,
  isChosenOnPage: false,
  isExpired: false,
};

let choice: Choice = { ...NO_CHOICE };

// counted over all sessions, so that a save from elsewhere can tell that a later choice was made
let choiceCount = 0;
const choiceListeners = new Set<() => void>();

export function countThemeChoices(): number {
  return choiceCount;
}

export function subscribeThemeChoice(listener: () => void): () => void {
  choiceListeners.add(listener);
  return () => {
    choiceListeners.delete(listener);
  };
}

// after a choice on this device, the theme of the account no longer replaces it
export function hasChosenTheme(): boolean {
  return choice.chosen !== null || choice.isChosenOnPage;
}

export function keepDeviceTheme(): void {
  choice.isChosenOnPage = true;
}

export function resetThemeChoice(): void {
  choice = { ...NO_CHOICE };
}

function describeFailure(error: unknown): string {
  // the choice is still there, so the account was refused, which the page says itself
  if (error instanceof SessionEndedError) {
    return "The theme changed on this device and may not be saved to your account.";
  }
  if (isNotSentError(error)) {
    return "The app is offline, so the theme changed on this device only. Change it again once you are online to save it.";
  }
  if (isApiErrorStatus(error, 401)) {
    return EXPIRED;
  }
  if (isUnanswered(error)) {
    return "The server did not answer, so the theme changed on this device and may not be saved to your account. Reload the page to check.";
  }
  const reason = explainErrorCode(error);
  return `The theme was not saved to your account, so a reload brings back the previous one.${
    reason ? ` ${reason}` : ""
  }`;
}

export async function saveTheme(
  next: ThemePreference,
  queryClient: QueryClient,
  isExpired: boolean,
): Promise<void> {
  const own = choice;
  own.chosen = next;
  own.isExpired = isExpired;
  choiceCount += 1;
  for (const listener of choiceListeners) {
    listener();
  }
  closeErrorToast(THEME_TOAST_ID);
  if (isExpired) {
    showErrorToast(THEME_TOAST_ID, EXPIRED);
    return;
  }
  // the save under way sends it next
  if (own.isSaving) {
    return;
  }
  own.isSaving = true;
  let sent: ThemePreference;
  do {
    sent = own.chosen;
    try {
      const settings = await saveSettings({ theme: sent }, queryClient);
      // of an earlier user nothing is stored or sent anymore
      if (choice !== own) {
        return;
      }
      if (sent === own.chosen) {
        queryClient.setQueryData(SETTINGS_QUERY_KEY, settings);
        queryClient.setQueryData<MeResponse | undefined>(ME_QUERY_KEY, (me) =>
          me ? { ...me, settings } : me,
        );
      }
    } catch (error) {
      // after a sign-out or another user the choice is reset, and they hear nothing of it
      if (choice !== own) {
        return;
      }
      // of an earlier choice the failure does not matter, as the later one is sent now, or has been
      // said to stay on this device
      if (sent === own.chosen && !own.isExpired) {
        console.error("failed to save the theme:", error);
        showErrorToast(THEME_TOAST_ID, describeFailure(error));
      }
    }
  } while (sent !== own.chosen && !own.isExpired);
  own.isSaving = false;
}
