import { expect, test } from "@playwright/test";

// what the Caddyfile answers: the preview server of vite behaves differently
test.skip(!process.env.BASE_URL, "needs the container, see BASE_URL");

for (const path of ["/api", "/api/x", "/assets/missing.js"]) {
  test(`answers ${path} with 404`, async ({ request }) => {
    const response = await request.get(path);
    expect(response.status()).toBe(404);
    expect(response.headers()["cache-control"] ?? "").not.toContain("immutable");
  });
}

test("caches hashed assets only", async ({ request }) => {
  const app = await request.get("/");
  expect(app.headers()["cache-control"]).toBe("no-cache");
  const worker = await request.get("/sw.js");
  expect(worker.headers()["cache-control"]).toBe("no-cache");

  const [asset] = (await app.text()).match(/\/assets\/[^"]+\.js/) ?? [];
  if (!asset) throw new Error("the app names no script");
  const script = await request.get(asset);
  expect(script.headers()["cache-control"]).toBe("public, max-age=31536000, immutable");
});
