import { useQuery } from "@tanstack/react-query";
import { useRouterState } from "@tanstack/react-router";
import { type ReactNode, useEffect } from "react";

import { getAbout } from "@/api";
import { ExternalLink } from "@/components/external-link";
import { ADVISORY_NOTICE } from "@/components/layout/app-shell";
import { RetryButton } from "@/components/retry-button";
import { unwrapApiResult } from "@/lib/api-client";
import { useIsOffline } from "@/lib/online";
import { ABOUT_QUERY_KEY } from "@/lib/query-keys";
import { useLoadError } from "@/lib/use-load-error";

const SECTIONS = [
  { id: "about", label: "About" },
  { id: "privacy", label: "Privacy" },
];

function Card({
  title,
  level: Heading = "h2",
  children,
}: {
  title: string;
  level?: "h2" | "h3";
  children: ReactNode;
}) {
  return (
    <section className="flex flex-col gap-2 rounded-xl border border-border bg-card p-4 text-sm leading-relaxed text-card-foreground shadow-card">
      <Heading className="text-xs font-bold tracking-widest text-note-heading uppercase">
        {title}
      </Heading>
      {children}
    </section>
  );
}

function List({ children }: { children: ReactNode }) {
  return <ul className="flex list-disc flex-col gap-1 pl-5">{children}</ul>;
}

function Code({ children }: { children: ReactNode }) {
  return <code className="font-mono text-[0.9em] wrap-anywhere">{children}</code>;
}

function OperatorCard() {
  const isOffline = useIsOffline();
  const query = useQuery({
    queryKey: ABOUT_QUERY_KEY,
    queryFn: async ({ signal }) => unwrapApiResult(await getAbout({ signal })),
  });
  const error = useLoadError(query);

  if (query.data) {
    return query.data.operator_text ? (
      <Card title="Operator" level="h3">
        <p dir="auto" className="wrap-anywhere whitespace-pre-line">
          {query.data.operator_text}
        </p>
      </Card>
    ) : null;
  }
  if (error === null) {
    return null;
  }
  return (
    <Card title="Operator" level="h3">
      <p role="alert">Operator details could not be loaded.</p>
      {isOffline ? null : (
        <RetryButton
          isRetrying={query.isFetching}
          onClick={() => void query.refetch()}
          className="self-start px-4"
        />
      )}
    </Card>
  );
}

export function AboutPage() {
  const hash = useRouterState({ select: (state) => state.location.hash });

  // also after the frame changed with the session, which renders the page anew
  useEffect(() => {
    if (hash) {
      document.getElementById(hash)?.scrollIntoView?.();
    }
  }, [hash]);

  return (
    <div className="flex flex-col gap-4">
      <header className="flex flex-col gap-3">
        <h1 className="text-2xl font-bold tracking-tight">About</h1>
        <nav aria-label="Sections" className="flex gap-2">
          {SECTIONS.map((section) => (
            <a
              key={section.id}
              href={`#${section.id}`}
              className="inline-flex min-h-11 items-center rounded-full border border-border bg-card px-4 text-sm font-semibold text-primary hover:bg-accent hover:text-accent-foreground"
            >
              {section.label}
            </a>
          ))}
        </nav>
      </header>

      <div id="about" className="flex scroll-mt-16 flex-col gap-4">
        <Card title="What This Is">
          <p>
            Flight Briefing prepares briefings for flights under visual flight rules (VFR). It is
            intended for personal, non-commercial use.
          </p>
          <p className="font-semibold">{ADVISORY_NOTICE}</p>
        </Card>

        <Card title="Independent Project">
          <p>
            Not affiliated with or endorsed by any data provider or aviation authority. Names belong
            to their owners.
          </p>
        </Card>

        <Card title="Data Sources">
          <List>
            <li>
              Weather (METAR, TAF):{" "}
              <ExternalLink href="https://aviationweather.gov/">
                NOAA Aviation Weather Center
              </ExternalLink>
            </li>
            <li>Aerodromes: reference data loaded by the operator of this app, if any</li>
            <li>
              Public holidays:{" "}
              <ExternalLink href="https://github.com/rickar/cal">rickar/cal</ExternalLink>{" "}
              (BSD-3-Clause)
            </li>
          </List>
          <p>
            Data can be wrong, late or incomplete. Each briefing lists the sources it used and what
            it did not check.
          </p>
        </Card>

        <Card title="Route Import">
          <p>
            You can upload route files which you exported from{" "}
            <ExternalLink href="https://www.skydemon.aero/">SkyDemon</ExternalLink>. The app does
            not connect to SkyDemon or fetch anything from it.
          </p>
        </Card>

        <Card title="Open Source">
          <p>
            The code is licensed under{" "}
            <ExternalLink href="https://www.gnu.org/licenses/agpl-3.0.html">AGPL-3.0</ExternalLink>:{" "}
            <ExternalLink href="https://github.com/muhlba91/flight-briefing-backend">
              backend
            </ExternalLink>
            ,{" "}
            <ExternalLink href="https://github.com/muhlba91/flight-briefing-frontend">
              frontend
            </ExternalLink>
            .
          </p>
        </Card>
      </div>

      <div id="privacy" className="flex scroll-mt-16 flex-col gap-4">
        <h2 className="text-lg font-bold tracking-tight">Privacy</h2>

        <Card title="What Is Stored on the Server" level="h3">
          <List>
            <li>
              Your account: an internal user ID, the ID and email address from your sign-in service,
              and when you first and last signed in
            </li>
            <li>Your sign-ins: when each started, was last used and ends</li>
            <li>
              Your settings, with your display name and official briefing link if you set them
            </li>
            <li>
              Your pilot profile, personal minima and aircraft, with their earlier versions, and the
              preferred cruise settings of each aircraft
            </li>
            <li>
              Your flights: names, descriptions, times, aerodromes, aircraft, cruise settings,
              altitudes you typed, briefings with their earlier versions, and briefing marks
            </li>
            <li>
              The route files you upload, complete and unchanged, with everything SkyDemon wrote
              into them
            </li>
            <li>Your weather checks: when each ran, its progress and how it ended</li>
            <li>
              A record of each profile import, refused ones included, with its messages and a
              checksum, without the file
            </li>
          </List>
        </Card>

        <Card title="What Is Logged" level="h3">
          <List>
            <li>
              Your user ID, when you sign in, when a request fails the check against forged requests
              and when your account is no longer allowed
            </li>
            <li>The ID from your sign-in service, when a sign-in is refused</li>
            <li>
              The ID of a flight, when its weather check is stopped or fails, or its stored route
              fails
            </li>
            <li>The code of a weather station, when its report cannot be fetched or read</li>
            <li>
              The address of a request within the app, which can contain such IDs, when the server
              fails
            </li>
          </List>
          <p>
            Your email address, routes and briefings are not logged on purpose; an error message can
            contain details of the failed request. With detailed logging turned on by the operator,
            the address of every request and completed weather checks are logged. To limit sign-in
            attempts, the server keeps your IP address in memory until a later sign-in request
            clears it or the server restarts. Web servers in front of the app may log it.
          </p>
        </Card>

        <Card title="What Is Stored in Your Browser" level="h3">
          <List>
            <li>
              Cookie <Code>fb_session</Code>: keeps you signed in, by default until 30 days without
              use and for at most 90 days
            </li>
            <li>
              Cookie <Code>fb_oidc_tx</Code>: protects the sign-in and remembers the page to return
              to, 5 minutes
            </li>
            <li>
              Local storage <Code>fb-theme</Code>: your theme
            </li>
            <li>
              Local storage <Code>flight-briefing-sign-out</Code>: your user ID while a sign-out
              waits for the server
            </li>
            <li>Service worker cache: the files of the app, so that it opens offline</li>
            <li>
              Session storage <Code>tanstack_router_reload:…</Code>: that the app reloaded after a
              page file was missing, until the tab is closed
            </li>
          </List>
          <p>
            It is used only for sign-in, your theme, offline use and reloading after an update.
            There is no tracking, no analytics and no advertising.
          </p>
        </Card>

        <Card title="What Is Sent to Others" level="h3">
          <List>
            <li>
              The NOAA Aviation Weather Center gets the codes of the weather stations for your
              aerodromes. The server asks for them, so NOAA sees the server's IP address; if the app
              runs at your home, that can be your own. It does not get your name, your aircraft or
              your route files.
            </li>
            <li>Your sign-in service handles your sign-in.</li>
            <li>Links to other sites open there; what they store is up to them.</li>
          </List>
        </Card>

        <Card title="How Long It Is Kept" level="h3">
          <List>
            <li>
              Ended sign-ins are deleted automatically, finished weather checks by default after 7
              days. The last failed check of a flight stays until a later one replaces it.
            </li>
            <li>
              Everything else stays until it is deleted. Deleting a flight deletes its briefings,
              weather checks and route files.
            </li>
            <li>
              An aircraft which a flight uses is hidden instead of deleted, and stays hidden when
              the flight is deleted.
            </li>
            <li>
              Your profile and minima, with their earlier versions, and the import records cannot be
              deleted in the app.
            </li>
            <li>
              To delete your account or get a copy of your data, ask the operator, who also decides
              about backups.
            </li>
          </List>
        </Card>

        <OperatorCard />
      </div>
    </div>
  );
}
