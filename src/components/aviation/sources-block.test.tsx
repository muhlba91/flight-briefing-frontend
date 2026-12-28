import { render, screen } from "@testing-library/react";
import { describe, expect, test } from "vitest";

import type { DataSource } from "@/api";
import { SourcesBlock } from "@/components/aviation/sources-block";

const WEATHER: DataSource = {
  kind: "weather",
  name: "NOAA Aviation Weather Center",
  url: "https://aviationweather.gov/",
  products: ["metar", "taf"],
  fetched_at: "2026-12-26T09:12:00Z",
  edition: null,
};

const AERODROMES: DataSource = {
  kind: "aerodromes",
  name: "Austrian eAIP",
  url: "https://eaip.austrocontrol.at/",
  products: [],
  fetched_at: null,
  edition: "261225",
};

function renderBlock(sources: DataSource[]) {
  return render(
    <SourcesBlock sources={sources} nowMs={Date.parse("2026-12-26T09:15:00Z")} timeDisplay="utc" />,
  );
}

describe("SourcesBlock", () => {
  test("has a linked row per kind of data", () => {
    renderBlock([WEATHER, AERODROMES]);

    const block = screen.getByRole("region", { name: "Sources" });
    expect(block).toHaveTextContent(
      "NOAA Aviation Weather Center (opens in a new tab): METAR, TAF, fetched 0912Z",
    );
    expect(block).toHaveTextContent("Austrian eAIP (opens in a new tab), edition 261225");
    expect(block).toHaveTextContent("Not affiliated with these providers.");
    for (const link of screen.getAllByRole("link")) {
      expect(link).toHaveAttribute("rel", "noopener noreferrer");
      expect(link).toHaveAttribute("target", "_blank");
    }
    for (const source of [WEATHER, AERODROMES]) {
      expect(screen.getByRole("link", { name: new RegExp(`^${source.name}`) })).toHaveTextContent(
        `${source.name} (opens in a new tab)`,
      );
    }
  });

  test("gives the date of a fetch of another day", () => {
    renderBlock([{ ...WEATHER, products: ["metar"], fetched_at: "2026-12-25T09:12:00Z" }]);

    expect(screen.getByRole("region")).toHaveTextContent("METAR, fetched 25 Dec 0912Z");
    expect(screen.queryByText("Aerodromes")).not.toBeInTheDocument();
  });

  test("has no link for reference data without an attribution", () => {
    const name = "Reference data prepared by the operator of this app";
    renderBlock([{ ...AERODROMES, name, url: null }]);

    expect(screen.getByRole("region")).toHaveTextContent(`${name}, edition 261225`);
    expect(screen.queryByRole("link")).not.toBeInTheDocument();
    expect(screen.queryByText("Weather")).not.toBeInTheDocument();
    expect(screen.queryByText("Not affiliated with these providers.")).not.toBeInTheDocument();
  });

  test("has one heading for several sources of a kind, with their names isolated", () => {
    renderBlock([WEATHER, { ...WEATHER, name: "Second source", products: ["taf"] }]);

    expect(screen.getAllByRole("term")).toHaveLength(1);
    const definition = screen.getByRole("definition");
    expect(definition).toHaveTextContent("NOAA Aviation Weather Center");
    expect(definition).toHaveTextContent("Second source (opens in a new tab): TAF");
    expect([...definition.querySelectorAll("bdi")].map((part) => part.textContent)).toEqual([
      WEATHER.name,
      "Second source",
    ]);
  });

  test.each(["http://example.test/", "javascript:alert(1)"])("does not link %s", (url) => {
    renderBlock([{ ...AERODROMES, url }]);

    expect(screen.queryByRole("link")).not.toBeInTheDocument();
    expect(screen.getByRole("region")).toHaveTextContent("Austrian eAIP, edition 261225");
    expect(screen.getByRole("region")).not.toHaveTextContent("Not affiliated");
    expect([...document.querySelectorAll("bdi")].map((part) => part.textContent)).toEqual([
      "Austrian eAIP",
      "261225",
    ]);
  });

  test("renders nothing without a source", () => {
    const { container } = renderBlock([]);

    expect(container).toBeEmptyDOMElement();
  });
});
