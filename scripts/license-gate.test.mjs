// @vitest-environment node
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { afterEach, expect, test } from "vitest";

const script = resolve("scripts/license-gate.mjs");
let project;

afterEach(() => rmSync(project, { recursive: true, force: true }));

// runs the gate in an invented project with the given packages installed and listed
function gate(packages, absent = [], invalidFiles = []) {
  project = mkdtempSync(join(tmpdir(), "license-gate-"));
  const write = (path, content) => {
    mkdirSync(dirname(join(project, path)), { recursive: true });
    writeFileSync(join(project, path), content);
  };
  mkdirSync(join(project, "node_modules"));
  write("package.json", JSON.stringify({ name: "fixture" }));
  for (const { group, name, version } of packages) {
    const id = group ? `${group}/${name}` : name;
    write(`node_modules/${id}/package.json`, JSON.stringify({ name: id, version }));
  }
  for (const path of invalidFiles) {
    write(path, "{invalid json");
  }
  write("sbom.json", JSON.stringify({ components: [...packages, ...absent] }));
  return spawnSync(process.execPath, [script, "sbom.json"], { cwd: project, encoding: "utf8" });
}

const licensed = { name: "licensed", version: "1.0.0", licenses: [{ license: { id: "MIT" } }] };

test("passes when every package has a license", () => {
  const result = gate([licensed]);
  expect(result.status).toBe(0);
  expect(result.stdout).toContain("1 licensed packages");
});

test("fails on an installed scoped package without a license", () => {
  const result = gate([licensed, { group: "@scope", name: "unlicensed", version: "2.0.0" }]);
  expect(result.status).toBe(1);
  expect(result.stderr).toContain("no license for\n  @scope/unlicensed@2.0.0");
});

test("ignores package.json files inside package subdirectories", () => {
  const result = gate([licensed], [], ["node_modules/licensed/subdir/package.json"]);
  expect(result.status).toBe(0);
  expect(result.stdout).toContain("1 licensed packages");
});

test("fails on an installed package without a license", () => {
  const result = gate([licensed, { name: "unlicensed", version: "2.0.0" }]);
  expect(result.status).toBe(1);
  expect(result.stderr).toContain("no license for\n  unlicensed@2.0.0");
});

test("passes over a package that is not installed", () => {
  const result = gate([licensed], [{ name: "other-platform", version: "3.0.0" }]);
  expect(result.status).toBe(0);
});

test("fails when no license is read at all", () => {
  const result = gate([]);
  expect(result.status).toBe(1);
  expect(result.stderr).toContain("no license read");
});
