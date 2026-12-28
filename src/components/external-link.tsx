import type { ReactNode } from "react";

import { isHttpsUrl } from "@/components/official-briefing-link";

export function ExternalLink({ href, children }: { href: string | null; children: ReactNode }) {
  if (!isHttpsUrl(href)) {
    return children;
  }
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      className="font-semibold text-primary underline-offset-2 hover:underline"
    >
      {children}
      <span className="sr-only"> (opens in a new tab)</span>
    </a>
  );
}
