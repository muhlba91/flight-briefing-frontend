import { RunNotice } from "@/components/aviation/run-state";
import { Button } from "@/components/ui/button";

// for a failed read which does not replace the screen around it
export function ReadFailedNotice({
  subject,
  onRetry,
  isRetrying,
  hasData = true,
}: {
  subject: string;
  onRetry: () => void;
  isRetrying: boolean;
  hasData?: boolean;
}) {
  return (
    <RunNotice
      role="alert"
      tone="error"
      title={`Could not ${hasData ? "update" : "load"} the ${subject}.`}
      detail={hasData ? "The data shown was loaded earlier." : undefined}
      actions={
        <Button
          type="button"
          variant="outline"
          disabled={isRetrying}
          onClick={onRetry}
          className="min-h-11 bg-background px-4 font-semibold text-foreground"
        >
          {isRetrying ? "Retrying..." : "Retry"}
        </Button>
      }
    />
  );
}
