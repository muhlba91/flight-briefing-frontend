import { cn } from "cn";
import { ExternalLink } from "lucide-react";

export const OFFICIAL_BRIEFING_URL = "https://www.austrocontrol.at/flugwetter";

export function OfficialBriefingLink({ className }: { className?: string }) {
  return (
    <a
      href={OFFICIAL_BRIEFING_URL}
      target="_blank"
      rel="noopener noreferrer"
      className={cn(
        "inline-flex min-h-11 items-center gap-1.5 rounded-lg border border-border bg-card px-3.5 text-sm font-semibold text-primary transition-colors visited:text-primary hover:bg-accent hover:text-accent-foreground focus-visible:outline-2 focus-visible:outline-ring active:text-primary",
        className,
      )}
    >
      <span>Austro Control Flugwetter</span>
      <ExternalLink className="size-4 shrink-0" aria-hidden="true" />
    </a>
  );
}
