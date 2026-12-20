import { test as base, expect, type Page } from "@playwright/test";

export type Findings = {
  violations: string[];
  styles: string[];
  errors: string[];
};

export const STUB_CSRF_TOKEN = "stub-e2e-csrf-token";

export const STUB_SETTINGS: {
  display_name: string | null;
  units: {
    distance: string;
    altitude: string;
    wind: string;
    mass: string;
    fuel: string;
    temperature: string;
  };
  time_display: string;
  theme: string;
  preferred_registration_id: string | null;
  etd_before_min_default: number | null;
  etd_after_min_default: number | null;
} = {
  display_name: "Test Pilot",
  units: {
    distance: "nm",
    altitude: "ft",
    wind: "kt",
    mass: "kg",
    fuel: "l",
    temperature: "degC",
  },
  time_display: "utc",
  theme: "system",
  preferred_registration_id: "00000000-0000-4000-8000-000000000010",
  etd_before_min_default: 60,
  etd_after_min_default: 120,
};

export const STUB_ME = {
  user_id: "00000000-0000-4000-8000-000000000001",
  email: "pilot@example.test",
  csrf_token: STUB_CSRF_TOKEN,
  settings: STUB_SETTINGS,
  preferred_registration_id: STUB_SETTINGS.preferred_registration_id,
  has_unverified_aircraft: true,
  default_seed_edition: "2026-12-01-stub",
  default_seed_valid_from: "2026-12-01",
  default_seed_valid_to: "2026-12-28",
  default_seed_status: "ok",
};

export const STUB_AIRCRAFT_TYPES = {
  items: [
    {
      id: "00000000-0000-4000-8000-000000000100",
      code: "PA-28-TST",
      name: "PA-28 Test Trainer",
      current_revision: {
        id: "00000000-0000-4000-8000-000000000101",
        rev_no: 1,
        data: {
          limitations: { max_demonstrated_crosswind_kt: 17, mtow_kg: 1150 },
          fuel: { total_l: 180, unusable_l: 8, usable_l: 172 },
          cruise_default: { tas_kt: 112, fuel_flow_l_h: 34 },
        },
        data_hash: "type-stub-hash-1",
        status: "confirmed",
        confirmed_at: "2026-12-18T10:00:00Z",
        created_at: "2026-12-18T09:00:00Z",
      },
      diff_from_previous: [],
      diff_from_last_confirmed: [],
      messages: [],
    },
  ],
};

export function makeStubRegistrations(status: "unverified" | "confirmed" = "unverified") {
  return {
    items: [
      {
        id: "00000000-0000-4000-8000-000000000010",
        registration: "OE-TST1",
        type_id: "00000000-0000-4000-8000-000000000100",
        type_code: "PA-28-TST",
        type_name: "PA-28 Test Trainer",
        active: true,
        is_preferred: true,
        current_revision: {
          id: "00000000-0000-4000-8000-000000000201",
          rev_no: 1,
          data: {
            fuel_flow_factor_pct: 5,
            weight_and_balance: { empty_mass_kg: 725, empty_arm_m: 2.21 },
          },
          data_hash: "reg-stub-hash-1",
          status,
          confirmed_at: status === "confirmed" ? "2026-12-19T12:00:00Z" : null,
          created_at: "2026-12-18T09:00:00Z",
        },
        diff_from_previous: [],
        diff_from_last_confirmed: [],
        messages: [],
      },
    ],
    preferred_registration_id: "00000000-0000-4000-8000-000000000010",
    resolved_registration_id: "00000000-0000-4000-8000-000000000010",
    resolution_source: "preferred",
    preferred_inactive: false,
  };
}

export const STUB_MINIMA = {
  current: {
    id: "00000000-0000-4000-8000-000000000301",
    rev_no: 1,
    data: {
      personal_minima: {
        ceiling_aal_green_min_ft: 2500,
        visibility_green_min_km: 8,
        crosswind_green_max_kt: 10,
        tailwind_green_max_kt: 5,
        surface_wind_green_max_kt: 15,
        gust_spread_green_max_kt: 10,
        temp_dewpoint_spread_green_min_c: 3,
      },
      fuel_margins: {
        contingency_pct: 5,
        extra_margin_min: 0,
        final_reserve_min: 30,
      },
    },
    data_hash: "minima-stub-hash-1",
    created_at: "2026-12-18T09:00:00Z",
  },
  diff_from_previous: [],
  messages: [],
};

export const STUB_PILOT = {
  id: "00000000-0000-4000-8000-000000000401",
  rev_no: 1,
  data: { home_base: "LZZ1", night_vfr_privilege: false },
  data_hash: "pilot-stub-hash-1",
  created_at: "2026-12-18T09:00:00Z",
  messages: [],
};

export const STUB_STATION_PINS = {
  items: [
    {
      id: "00000000-0000-4000-8000-000000000501",
      aerodrome_icao: "LZZ1",
      station_icao: "LZZ2",
      role: "reference",
      note: "Valley reference station",
    },
  ],
};

export const STUB_AERODROMES = {
  items: [
    {
      icao: "LZZ1",
      name: "Alpha Test Field",
      country: "ZZ",
      ad_category: "PRI",
      lat: 47.9,
      lon: 16.2,
      elevation_ft: 900,
      primary_freq_mhz: "122.700",
      primary_ats_callsign: "Alpha Info",
      own_metar: false,
      own_taf: false,
    },
  ],
  reference: {
    source: "stub-seed",
    edition: "2026-12-01-stub",
    valid_from: "2026-12-01",
    valid_to: "2026-12-28",
    expired: false,
    default_seed_status: "ok",
  },
};

async function installDefaultApiStubs(page: Page) {
  let settings = structuredClone(STUB_SETTINGS);
  let regStatus: "unverified" | "confirmed" = "unverified";

  await page.route("**/api/health", (route) => route.fulfill({ json: { status: "ok" } }));
  await page.route("**/api/me", (route) =>
    route.fulfill({
      json: {
        ...STUB_ME,
        settings,
        preferred_registration_id: settings.preferred_registration_id,
        has_unverified_aircraft: regStatus === "unverified",
      },
    }),
  );
  await page.route("**/api/settings", async (route) => {
    const req = route.request();
    if (req.method() === "PATCH") {
      const raw: unknown = req.postDataJSON();
      const patch = typeof raw === "object" && raw !== null ? raw : {};
      const next = { ...settings };
      if (
        "display_name" in patch &&
        (typeof patch.display_name === "string" || patch.display_name === null)
      ) {
        next.display_name = patch.display_name === "" ? null : patch.display_name;
      }
      if ("theme" in patch && typeof patch.theme === "string") {
        next.theme = patch.theme;
      }
      if ("time_display" in patch && typeof patch.time_display === "string") {
        next.time_display = patch.time_display;
      }
      if ("clear_preferred_registration" in patch && patch.clear_preferred_registration === true) {
        next.preferred_registration_id = null;
      } else if (
        "preferred_registration_id" in patch &&
        typeof patch.preferred_registration_id === "string"
      ) {
        next.preferred_registration_id = patch.preferred_registration_id;
      }
      settings = next;
      await route.fulfill({ json: settings });
      return;
    }
    await route.fulfill({ json: settings });
  });
  await page.route("**/api/station-pins**", (route) => route.fulfill({ json: STUB_STATION_PINS }));
  await page.route("**/api/aerodromes**", (route) => route.fulfill({ json: STUB_AERODROMES }));
  await page.route("**/api/profiles/pilot", async (route) => {
    if (route.request().method() === "PUT") {
      const body = route.request().postDataJSON();
      await route.fulfill({
        json: {
          ...STUB_PILOT,
          rev_no: 2,
          data: { home_base: body.home_base, night_vfr_privilege: body.night_vfr_privilege },
        },
      });
      return;
    }
    await route.fulfill({ json: STUB_PILOT });
  });
  await page.route("**/api/profiles/minima", async (route) => {
    if (route.request().method() === "PUT") {
      const body = route.request().postDataJSON();
      await route.fulfill({
        json: {
          current: {
            ...STUB_MINIMA.current,
            rev_no: 2,
            data: { personal_minima: body.personal_minima, fuel_margins: body.fuel_margins },
          },
          previous: STUB_MINIMA.current,
          diff_from_previous: [],
          messages: [],
        },
      });
      return;
    }
    await route.fulfill({ json: STUB_MINIMA });
  });
  await page.route("**/api/aircraft/types", (route) =>
    route.fulfill({ json: STUB_AIRCRAFT_TYPES }),
  );
  await page.route("**/api/aircraft/types/*/revisions/*/confirm", (route) =>
    route.fulfill({ json: STUB_AIRCRAFT_TYPES.items[0] }),
  );
  await page.route("**/api/aircraft/registrations", (route) =>
    route.fulfill({ json: makeStubRegistrations(regStatus) }),
  );
  await page.route("**/api/aircraft/registrations/*/revisions/*/confirm", (route) => {
    regStatus = "confirmed";
    return route.fulfill({ json: makeStubRegistrations("confirmed").items[0] });
  });
  await page.route("**/api/imports", (route) =>
    route.fulfill({
      json: {
        import_id: "00000000-0000-4000-8000-000000000901",
        kind: "aircraft_type",
        result: "ok",
        file_sha256: "abcdef0123456789abcdef0123456789",
        messages: [],
        revision: {
          id: "00000000-0000-4000-8000-000000000902",
          rev_no: 2,
          data_hash: "import-stub-hash",
          status: "unverified",
          confirmed_at: null,
        },
        diff_from_previous: [
          {
            path: "limitations.max_demonstrated_crosswind_kt",
            old_value: 17,
            new_value: 18,
          },
        ],
      },
    }),
  );
  await page.route("**/api/auth/logout", (route) => route.fulfill({ status: 204 }));
}

export const test = base.extend<{ findings: Findings }>({
  findings: [
    async ({ page }, use) => {
      const findings: Findings = { violations: [], styles: [], errors: [] };
      await page.exposeFunction("reportViolation", (text: string) =>
        findings.violations.push(text),
      );
      await page.exposeFunction("reportStyle", (text: string) => findings.styles.push(text));
      page.on("pageerror", (error) => findings.errors.push(error.message));
      page.on("console", (message) => {
        if (message.type() === "error") findings.errors.push(message.text());
      });
      await page.addInitScript(() => {
        const report = window as unknown as {
          reportViolation: (text: string) => void;
          reportStyle: (text: string) => void;
        };
        document.addEventListener("securitypolicyviolation", (event) => {
          report.reportViolation(`${event.violatedDirective} ${event.blockedURI} ${event.sample}`);
        });
        // records every <style> element ever inserted, also one that is removed again
        new MutationObserver((mutations) => {
          for (const node of mutations.flatMap((mutation) => [...mutation.addedNodes])) {
            if (!(node instanceof Element)) continue;
            const styles = node.matches("style") ? [node] : [...node.querySelectorAll("style")];
            for (const style of styles) report.reportStyle(style.textContent?.slice(0, 120) ?? "");
          }
        }).observe(document, { childList: true, subtree: true });
      });
      await installDefaultApiStubs(page);
      await use(findings);
    },
    // every test gets the mocked api, also one that reads no findings
    { auto: true },
  ],
});

export { expect };
