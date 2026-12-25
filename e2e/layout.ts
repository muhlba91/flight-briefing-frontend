import type { Page } from "@playwright/test";

export function overflow(page: Page) {
  return page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
}

// the texts of an area which are cut or reach past it, which the width of the document does not show
export function cutTexts(page: Page, area: string) {
  return page.evaluate((selector) => {
    const root = document.querySelector(selector);
    if (!root) {
      return ["no such area"];
    }
    const { right } = root.getBoundingClientRect();
    return [...root.querySelectorAll<HTMLElement>("*")]
      .filter((element) => {
        const style = getComputedStyle(element);
        const box = element.getBoundingClientRect();
        // hidden from sight on purpose for screen readers, or the title bar which cuts on purpose
        if (box.width <= 1 || element.matches("h1.truncate")) {
          return false;
        }
        const isCut = style.overflowX !== "visible" && element.scrollWidth > element.clientWidth;
        return element.textContent !== "" && (isCut || box.right > right + 1);
      })
      .map((element) => element.textContent ?? "");
  }, area);
}
