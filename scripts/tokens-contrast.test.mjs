import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, test } from "vitest";

const TOKENS_CSS = readFileSync(resolve(process.cwd(), "src/tokens.css"), "utf8");

function extractBlock(css, selector) {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const match = css.match(new RegExp(`${escaped}\\s*\\{([\\s\\S]*?)\\n\\}`));
  if (!match) {
    throw new Error(`Could not find CSS block for ${selector}`);
  }
  return match[1];
}

function readHexToken(block, name) {
  const match = block.match(new RegExp(`${name}:\\s*(#[0-9a-fA-F]{6})\\s*;`));
  if (!match) {
    throw new Error(`Could not find hex token ${name}`);
  }
  return match[1];
}

function hexToRgb(hex) {
  const value = Number.parseInt(hex.slice(1), 16);
  return [(value >> 16) & 255, (value >> 8) & 255, value & 255];
}

function composite(fg, bg, alpha) {
  return [
    fg[0] * alpha + bg[0] * (1 - alpha),
    fg[1] * alpha + bg[1] * (1 - alpha),
    fg[2] * alpha + bg[2] * (1 - alpha),
  ];
}

function relativeLuminance([r, g, b]) {
  const channel = (v) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
}

function contrastRatio(a, b) {
  const l1 = relativeLuminance(a);
  const l2 = relativeLuminance(b);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

describe("destructive token WCAG 2.1 AA contrast", () => {
  test("light theme destructive text meets >= 4.5:1 over page, card, subtle and tinted alert backgrounds", () => {
    const root = extractBlock(TOKENS_CSS, ":root");
    const destructive = hexToRgb(readHexToken(root, "--destructive"));
    const destructiveFg = hexToRgb(readHexToken(root, "--destructive-foreground"));
    const background = hexToRgb(readHexToken(root, "--background"));
    const card = hexToRgb(readHexToken(root, "--card"));
    const subtle = hexToRgb(readHexToken(root, "--surface-subtle"));

    expect(contrastRatio(destructive, background)).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(destructive, card)).toBeGreaterThanOrEqual(4.5);
    expect(
      contrastRatio(destructive, composite(destructive, background, 0.1)),
    ).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(destructive, composite(destructive, card, 0.1))).toBeGreaterThanOrEqual(
      4.5,
    );
    expect(contrastRatio(destructive, composite(destructive, subtle, 0.1))).toBeGreaterThanOrEqual(
      4.5,
    );
    expect(contrastRatio(destructive, composite(destructive, card, 0.2))).toBeGreaterThanOrEqual(
      4.5,
    );
    expect(contrastRatio(destructiveFg, destructive)).toBeGreaterThanOrEqual(4.5);
  });

  test("dark theme destructive text meets >= 4.5:1 over page, card, subtle and tinted alert backgrounds", () => {
    const dark = extractBlock(TOKENS_CSS, ".dark");
    const destructive = hexToRgb(readHexToken(dark, "--destructive"));
    const destructiveFg = hexToRgb(readHexToken(dark, "--destructive-foreground"));
    const background = hexToRgb(readHexToken(dark, "--background"));
    const card = hexToRgb(readHexToken(dark, "--card"));
    const subtle = hexToRgb(readHexToken(dark, "--surface-subtle"));

    expect(contrastRatio(destructive, background)).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(destructive, card)).toBeGreaterThanOrEqual(4.5);
    expect(
      contrastRatio(destructive, composite(destructive, background, 0.1)),
    ).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(destructive, composite(destructive, card, 0.1))).toBeGreaterThanOrEqual(
      4.5,
    );
    expect(contrastRatio(destructive, composite(destructive, subtle, 0.1))).toBeGreaterThanOrEqual(
      4.5,
    );
    expect(contrastRatio(destructive, composite(destructive, card, 0.2))).toBeGreaterThanOrEqual(
      4.5,
    );
    expect(contrastRatio(destructiveFg, destructive)).toBeGreaterThanOrEqual(4.5);
  });
});

describe("primary link token WCAG 2.1 AA contrast", () => {
  test("light and dark theme primary link color meets >= 4.5:1 over page, card, and subtle backgrounds", () => {
    for (const selector of [":root", ".dark"]) {
      const block = extractBlock(TOKENS_CSS, selector);
      const primary = hexToRgb(readHexToken(block, "--primary"));
      const background = hexToRgb(readHexToken(block, "--background"));
      const card = hexToRgb(readHexToken(block, "--card"));
      const subtle = hexToRgb(readHexToken(block, "--surface-subtle"));

      expect(contrastRatio(primary, background)).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(primary, card)).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(primary, subtle)).toBeGreaterThanOrEqual(4.5);
    }
  });
});

describe("warning token WCAG 2.1 AA contrast", () => {
  test.each([":root", ".dark"])("meets text and graphics contrast in %s", (selector) => {
    const block = extractBlock(TOKENS_CSS, selector);
    const token = (name) => hexToRgb(readHexToken(block, name));
    const box = token("--warning-bg");

    expect(contrastRatio(token("--warning-text"), box)).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(token("--foreground"), box)).toBeGreaterThanOrEqual(4.5);
    // the triangle of a list row, and the border of the box against the page
    expect(contrastRatio(token("--warning-text"), token("--card"))).toBeGreaterThanOrEqual(3);
    expect(contrastRatio(token("--warning-border"), token("--background"))).toBeGreaterThanOrEqual(
      3,
    );
  });
});

describe("rating text token WCAG 2.1 AA contrast", () => {
  test.each([":root", ".dark"])("meets >= 4.5:1 on the rating tints in %s", (selector) => {
    const block = extractBlock(TOKENS_CSS, selector);
    const token = (name) => hexToRgb(readHexToken(block, name));

    for (const rating of ["green", "amber", "red", "purple"]) {
      const text = token(`--rating-${rating}-text`);
      for (const tint of ["tint", "tint-subtle"]) {
        expect(
          contrastRatio(text, token(`--rating-${rating}-${tint}`)),
          `${rating} text on ${tint}`,
        ).toBeGreaterThanOrEqual(4.5);
      }
    }
    expect(
      contrastRatio(token("--rating-unknown-fg"), token("--rating-unknown-bg")),
    ).toBeGreaterThanOrEqual(4.5);
  });
});
