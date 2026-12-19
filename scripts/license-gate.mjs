// fails closed: Trivy's license scan passes a package without a detected license
import { readdirSync, readFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";

const [sbom] = process.argv.slice(2);
if (!sbom) throw new Error("usage: license-gate.mjs <cyclonedx json>");

const installed = new Set();
for (const path of readdirSync("node_modules", { recursive: true })) {
  if (basename(path) !== "package.json") continue;
  // package roots only: node_modules/<name> or node_modules/@<scope>/<name>
  const parent = dirname(dirname(join("node_modules", path)));
  const isUnscoped = basename(parent) === "node_modules";
  const isScoped = basename(parent).startsWith("@") && basename(dirname(parent)) === "node_modules";
  if (!isUnscoped && !isScoped) continue;
  const { name, version } = JSON.parse(readFileSync(join("node_modules", path), "utf8"));
  installed.add(`${name}@${version}`);
}

// Trivy lists this project too, which has a license also without any dependency installed
const own = JSON.parse(readFileSync("package.json", "utf8")).name;
const packages = JSON.parse(readFileSync(sbom, "utf8")).components.filter(
  (component) => component.type !== "application" && component.name !== own,
);
const licensed = packages.filter((component) => component.licenses?.length);
const unlicensed = packages
  .filter((component) => !component.licenses?.length)
  .map(({ group, name, version }) => `${group ? `${group}/` : ""}${name}@${version}`)
  // not installed is not used: other platforms' binaries and what only they depend on
  .filter((id) => installed.has(id));

if (licensed.length === 0) {
  console.error("license gate: no license read, run make install first");
  process.exit(1);
}
if (unlicensed.length > 0) {
  console.error(`license gate: no license for\n  ${unlicensed.join("\n  ")}`);
  process.exit(1);
}
console.log(`license gate: ${licensed.length} licensed packages`);
