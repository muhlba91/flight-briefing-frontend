import { DirectionChip } from "@/components/aviation";
import { ROLE_LABELS, type RouteAerodromeView } from "@/lib/route-briefing";

const LINE_CLASSES = "flex min-h-11 w-full items-center justify-between gap-3 py-1.5 text-left";

const HEADER_GAP_PX = 8;

// the block is opened by its own trigger, so that it keeps its open state itself
function showBlock(blockId: string) {
  const block = document.getElementById(blockId);
  const trigger = block?.querySelector<HTMLButtonElement>('[data-slot="collapsible-trigger"]');
  if (!trigger) {
    return;
  }
  if (trigger.getAttribute("aria-expanded") === "false") {
    trigger.click();
  }
  // once it has opened: the last block of the page cannot be scrolled up before that
  requestAnimationFrame(() => {
    // the block has the margin which keeps its head below the sticky header
    block?.scrollIntoView?.({ block: "start" });
    // the chips and buttons of the sticky header can wrap, so the margin of the block may not do
    const header = document.querySelector('[data-slot="flight-header"]');
    const headerBottom = header?.getBoundingClientRect().bottom ?? 0;
    const covered = headerBottom + HEADER_GAP_PX - (block?.getBoundingClientRect().top ?? 0);
    if (header && covered > 0) {
      window.scrollBy?.(0, -covered);
    }
    trigger.focus({ preventScroll: true });
  });
}

function Line({ role, subject, times }: { role: string; subject: string; times: string }) {
  return (
    <span className="min-w-0 wrap-anywhere">
      <span className="text-[11px] font-bold tracking-[0.06em] text-muted-foreground uppercase">
        {role}
      </span>{" "}
      <span dir="auto" className="font-mono text-sm font-bold text-foreground">
        {subject}
      </span>
      <span className="block font-mono text-xs text-muted-foreground">{times}</span>
    </span>
  );
}

export function RouteAerodromeLines({
  views,
  hasNoAlternate,
}: {
  views: readonly RouteAerodromeView[];
  hasNoAlternate: boolean;
}) {
  return (
    <ul aria-label="Aerodromes" className="divide-y divide-border-soft">
      {views.map(({ aerodrome, blockId, subject, times, direction, hasExceedsRed }) => {
        const line = <Line role={ROLE_LABELS[aerodrome.role]} subject={subject} times={times} />;
        return (
          <li key={aerodrome.role}>
            {direction ? (
              <button
                type="button"
                onClick={() => showBlock(blockId)}
                className={`${LINE_CLASSES} cursor-pointer hover:bg-surface-subtle focus-visible:outline-2 focus-visible:outline-ring`}
              >
                {line}
                <DirectionChip
                  rating={direction.rating}
                  subType={direction.subType}
                  hasExceedsRed={hasExceedsRed}
                  expired={direction.isExpired}
                  variant="compact"
                />
              </button>
            ) : (
              <div className={LINE_CLASSES}>
                {line}
                <span className="shrink-0 text-xs text-muted-foreground">no data</span>
              </div>
            )}
          </li>
        );
      })}
      {hasNoAlternate ? (
        <li className={LINE_CLASSES}>
          <Line role={ROLE_LABELS.alternate} subject="none" times="not set" />
        </li>
      ) : null}
    </ul>
  );
}
