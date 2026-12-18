import { test as base, expect } from "@playwright/test";

type Findings = {
  violations: string[];
  styles: string[];
  errors: string[];
};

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
      await page.route("**/api/health", (route) => route.fulfill({ json: { status: "ok" } }));
      await use(findings);
    },
    // every test gets the mocked api, also one that reads no findings
    { auto: true },
  ],
});

export { expect };
