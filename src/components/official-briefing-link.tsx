import { ExternalLink } from "lucide-react";

// the address which the user saved; nothing but https becomes a link
export function isBriefingUrl(url: string | null | undefined): url is string {
  return url?.startsWith("https://") ?? false;
}

export function OfficialBriefingLink({ url }: { url?: string | null }) {
  if (!isBriefingUrl(url)) {
    return null;
  }
  return (
    <a
      href={url}
      target="_blank"
      rel="noopener noreferrer"
      className="inline-flex min-h-11 items-center gap-1.5 rounded-lg border border-border bg-card px-3.5 text-sm font-semibold text-primary transition-colors visited:text-primary hover:bg-accent hover:text-accent-foreground focus-visible:outline-2 focus-visible:outline-ring active:text-primary"
    >
      <span>Official briefing</span>
      <ExternalLink className="size-4 shrink-0" aria-hidden="true" />
    </a>
  );
}
