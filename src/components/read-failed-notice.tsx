import { RunNotice } from "@/components/aviation/run-state";
import { RetryButton } from "@/components/retry-button";
import { describeLoadFailure, explainErrorCode, isApiErrorCode } from "@/lib/api-client";
import { useIsSessionExpired } from "@/lib/auth";
import { useIsOffline } from "@/lib/online";

// for a failed read which does not replace the screen around it
export function ReadFailedNotice({
  subject,
  onRetry,
  isRetrying,
  hasData = true,
  error,
  isOfflineSaid = false,
  shownInstead,
}: {
  subject: string;
  onRetry: () => void;
  isRetrying: boolean;
  hasData?: boolean;
  error: unknown;
  // by the page around it, which then does not say it twice
  isOfflineSaid?: boolean;
  // what stands on the screen although the first load failed
  shownInstead?: string;
}) {
  const isSessionExpired = useIsSessionExpired();
  const isOffline = useIsOffline();
  const loadFailure = describeLoadFailure(error, `the ${subject}`, isSessionExpired);
  // trying again does not help a refused account
  const isRefused = isApiErrorCode(error, "account_not_allowed");
  const canRetry = !isSessionExpired && !isRefused && (hasData || loadFailure.canRetry);
  let title = hasData ? `Could not update the ${subject}.` : loadFailure.text;
  let detail = hasData ? "The data shown was loaded earlier." : shownInstead;
  if (shownInstead && canRetry) {
    title = `Could not load the ${subject}.`;
    detail = [explainErrorCode(error), shownInstead].filter(Boolean).join(" ");
  }
  if (hasData && isRefused) {
    detail = `${explainErrorCode(error)} ${detail}`;
  } else if (canRetry && isOffline) {
    if (isOfflineSaid) {
      // nothing to try again is advised offline
      title = hasData ? title : `Could not load the ${subject}.`;
    } else if (hasData) {
      detail = `Offline. Reconnect to update the ${subject}. ${detail}`;
    } else {
      title = `Offline. Reconnect to load the ${subject}.`;
      detail = shownInstead;
    }
  }
  return (
    <RunNotice
      role="alert"
      tone="error"
      title={title}
      detail={detail}
      actions={
        canRetry ? (
          <RetryButton
            isRetrying={isRetrying}
            onClick={onRetry}
            className="bg-background px-4 font-semibold text-foreground"
          />
        ) : undefined
      }
    />
  );
}
