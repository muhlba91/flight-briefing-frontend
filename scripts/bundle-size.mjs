// gzip sizes of the build output: what the first load fetches and what follows later
import { readdirSync, readFileSync } from "node:fs";
import { extname, join, relative } from "node:path";
import { gzipSync } from "node:zlib";

const dist = "dist";
const html = readFileSync(join(dist, "index.html"), "utf8");

const files = readdirSync(dist, { recursive: true })
  .filter((file) => [".js", ".mjs", ".css", ".woff2"].includes(extname(file)))
  .map((file) => {
    const content = readFileSync(join(dist, file));
    // woff2 is already compressed
    const size = extname(file) === ".woff2" ? content.length : gzipSync(content).length;
    const name = relative(dist, join(dist, file));
    return { name, size, initial: html.includes(`/${name}"`) };
  })
  .sort((a, b) => b.size - a.size);

const kib = (bytes) => `${(bytes / 1024).toFixed(1).padStart(7)} KiB`;
const sum = (list) => list.reduce((total, file) => total + file.size, 0);
const code = files.filter((file) => !file.name.endsWith(".woff2"));

for (const [title, list] of [
  ["initial load", code.filter((file) => file.initial)],
  ["on demand and workers", code.filter((file) => !file.initial)],
  ["fonts", files.filter((file) => file.name.endsWith(".woff2"))],
]) {
  console.log(`${kib(sum(list))}  ${title}`);
  for (const file of list) console.log(`  ${kib(file.size)}  ${file.name}`);
}
