import type { BriefingJob, BriefingJobState, BriefingStatus, RefreshFailure } from "@/api";

export function makeRun(state: BriefingJobState, overrides?: Partial<BriefingJob>): BriefingJob {
  const now = new Date().toISOString();
  return {
    id: "00000000-0000-4000-8000-000000000a01",
    trigger: "refresh",
    state,
    error_code: null,
    enqueued_at: now,
    started_at: null,
    finished_at: state === "queued" || state === "running" ? null : now,
    expires_at: new Date(Date.parse(overrides?.enqueued_at ?? now) + 360_000).toISOString(),
    progress: { stage: "queued", stations: [] },
    ...overrides,
  };
}

export function makeFailure(overrides?: Partial<RefreshFailure>): RefreshFailure {
  return { failed_at: new Date().toISOString(), error_code: "internal_error", ...overrides };
}

export function jsonResponse(
  body: unknown,
  status = 200,
  headers?: Record<string, string>,
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...headers },
  });
}

export function accepted(flight: object, alreadyRunning = false, job = makeRun("queued")) {
  // a run the app does not know yet comes with a higher sequence than the first one
  const { briefing_sequence: sequence = 1 } = flight as { briefing_sequence?: number };
  const queued = { ...flight, briefing_job: job, briefing_sequence: Math.max(sequence, 2) };
  return jsonResponse({ flight: queued, already_running: alreadyRunning }, 202);
}

export function statusResponse(
  job: BriefingJob | null,
  latestSnapshotId: string | null,
  etag = '"1"',
  refreshFailed = false,
  sequence = 1,
  headers?: Record<string, string>,
  versionFloor = 0,
): Response {
  const body: BriefingStatus = {
    flight_id: "00000000-0000-4000-8000-000000000701",
    latest_snapshot_id: latestSnapshotId,
    refreshing: false,
    refresh_failed: refreshFailed,
    refresh_failure: refreshFailed ? makeFailure() : null,
    briefing_sequence: sequence,
    version_floor: versionFloor,
    briefing_job: job,
  };
  return jsonResponse(body, 200, { ETag: etag, ...headers });
}
