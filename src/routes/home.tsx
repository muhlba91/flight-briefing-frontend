import { Link, useNavigate } from "@tanstack/react-router";
import { Calendar, ChevronRight, Compass, Gauge, Info, Settings } from "lucide-react";

import { UnverifiedBanner } from "@/components/profiles/unverified-banner";
import { useAuth } from "@/lib/auth";
import { formatSeedDate, resolveSeedStatus, seedStatusBadgeLabel } from "@/lib/seed-status";

export function HomePage() {
  const auth = useAuth();
  const navigate = useNavigate();

  const greetingName = auth.user?.displayName || auth.user?.email || "Pilot";
  const hasSeed = Boolean(auth.seed.edition);
  const seedStatus = resolveSeedStatus(auth.seed.status, auth.seed.validFrom, auth.seed.validTo);
  const seedStatusLabel = seedStatusBadgeLabel(seedStatus);

  return (
    <div className="flex flex-col gap-5">
      <header className="flex flex-col gap-1">
        <h1 className="text-2xl font-bold tracking-tight">Flights</h1>
        <p className="text-sm text-muted-foreground">Signed in as {greetingName}.</p>
      </header>

      {auth.hasUnverifiedAircraft ? (
        <UnverifiedBanner
          onReview={() => void navigate({ to: "/profiles" })}
          reviewLabel="Review"
        />
      ) : null}

      <section
        aria-label="Reference aerodrome seed"
        className="rounded-xl border border-border bg-card p-4 text-card-foreground shadow-card"
      >
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex flex-col gap-1">
            <h2 className="text-sm font-bold tracking-tight">Active reference seed</h2>
            <p className="text-sm text-muted-foreground">
              Aerodrome and runway metadata currently loaded on the server.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 rounded-full border border-border-strong bg-surface-subtle px-2.5 py-1 font-mono text-xs font-semibold text-foreground">
              {auth.seed.edition ?? "No edition loaded"}
            </span>
            {seedStatusLabel ? (
              <span className="inline-flex items-center rounded-full border border-dashed border-muted-foreground bg-surface-subtle px-2.5 py-1 text-xs font-semibold text-foreground">
                {seedStatusLabel}
              </span>
            ) : null}
          </div>
        </div>

        <dl className="mt-4 grid grid-cols-1 gap-3 border-t border-border pt-3 text-sm sm:grid-cols-2">
          <div className="flex items-center gap-2">
            <Calendar className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
            <div>
              <dt className="text-xs text-muted-foreground">Valid from (UTC)</dt>
              <dd className="font-mono text-sm font-semibold tabular-nums">
                {hasSeed ? formatSeedDate(auth.seed.validFrom) : "Not available"}
              </dd>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <Calendar className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
            <div>
              <dt className="text-xs text-muted-foreground">Valid until (UTC)</dt>
              <dd className="font-mono text-sm font-semibold tabular-nums">
                {hasSeed ? formatSeedDate(auth.seed.validTo) : "Not available"}
              </dd>
            </div>
          </div>
        </dl>
      </section>

      <section aria-label="Workspace shortcuts" className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <Link
          to="/quick-check"
          className="group flex min-h-11 flex-col justify-between gap-3 rounded-xl border border-border bg-card p-4 text-card-foreground shadow-card transition-colors outline-none hover:border-primary/50 hover:bg-surface-subtle focus-visible:ring-3 focus-visible:ring-ring/50"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="flex size-9 items-center justify-center rounded-lg bg-accent text-accent-foreground">
              <Compass className="size-4" aria-hidden="true" />
            </span>
            <ChevronRight
              className="size-4 text-muted-foreground transition-transform group-hover:translate-x-0.5"
              aria-hidden="true"
            />
          </div>
          <div>
            <h2 className="text-sm font-bold">Quick Check</h2>
            <p className="mt-0.5 text-xs text-muted-foreground">
              Browse reference aerodromes and runway details.
            </p>
          </div>
        </Link>

        <Link
          to="/profiles"
          className="group flex min-h-11 flex-col justify-between gap-3 rounded-xl border border-border bg-card p-4 text-card-foreground shadow-card transition-colors outline-none hover:border-primary/50 hover:bg-surface-subtle focus-visible:ring-3 focus-visible:ring-ring/50"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="flex size-9 items-center justify-center rounded-lg bg-accent text-accent-foreground">
              <Gauge className="size-4" aria-hidden="true" />
            </span>
            <ChevronRight
              className="size-4 text-muted-foreground transition-transform group-hover:translate-x-0.5"
              aria-hidden="true"
            />
          </div>
          <div>
            <h2 className="text-sm font-bold">Aircraft & Profiles</h2>
            <p className="mt-0.5 text-xs text-muted-foreground">
              Edit pilot profile, personal minima, aircraft data, and YAML imports.
            </p>
          </div>
        </Link>

        <Link
          to="/settings"
          className="group flex min-h-11 flex-col justify-between gap-3 rounded-xl border border-border bg-card p-4 text-card-foreground shadow-card transition-colors outline-none hover:border-primary/50 hover:bg-surface-subtle focus-visible:ring-3 focus-visible:ring-ring/50"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="flex size-9 items-center justify-center rounded-lg bg-accent text-accent-foreground">
              <Settings className="size-4" aria-hidden="true" />
            </span>
            <ChevronRight
              className="size-4 text-muted-foreground transition-transform group-hover:translate-x-0.5"
              aria-hidden="true"
            />
          </div>
          <div>
            <h2 className="text-sm font-bold">Settings</h2>
            <p className="mt-0.5 text-xs text-muted-foreground">
              Theme, UTC/local display, units, preferred aircraft, and station pins.
            </p>
          </div>
        </Link>
      </section>

      <div className="flex items-start gap-2.5 rounded-xl border border-info-border/60 bg-info-bg px-4 py-3 text-xs leading-relaxed text-foreground">
        <Info className="mt-0.5 size-4 shrink-0 text-info-icon" aria-hidden="true" />
        <p>
          Advisory planning workspace only. Official Austro Control briefings (MET, AIS/NOTAM)
          remain mandatory for every flight.
        </p>
      </div>
    </div>
  );
}
