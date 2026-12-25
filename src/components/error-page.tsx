// What a page shows which crashed or could not be loaded. It uses no hook and no router link, as the
// query client, the session or the router may be the cause.
import { ADVISORY_NOTICE } from "@/components/layout/app-shell";
import { OfficialBriefingLink } from "@/components/official-briefing-link";
import { Button } from "@/components/ui/button";

export function ErrorPage() {
  return (
    <div className="flex min-h-dvh flex-col items-center justify-center bg-background px-4 py-8 text-foreground">
      <main className="flex w-full max-w-md flex-col gap-4 rounded-xl border border-border bg-card p-6 text-card-foreground shadow-card">
        <div role="alert" className="flex flex-col gap-2">
          <h1 className="text-xl font-bold tracking-tight">This page could not be shown</h1>
          <p className="text-sm text-muted-foreground">
            Reload the page. If it fails again, go home and use the official briefing.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button type="button" onClick={() => window.location.reload()} className="min-h-11 px-4">
            Reload
          </Button>
          <a
            href="/"
            className="inline-flex min-h-11 items-center justify-center rounded-lg border border-border bg-card px-4 text-sm font-semibold text-foreground hover:bg-surface-subtle focus-visible:outline-2 focus-visible:outline-ring"
          >
            Home
          </a>
        </div>
        <OfficialBriefingLink className="self-start" />
        <p className="border-t border-dashed border-border-strong pt-4 text-xs leading-relaxed text-muted-foreground">
          {ADVISORY_NOTICE}
        </p>
      </main>
    </div>
  );
}
