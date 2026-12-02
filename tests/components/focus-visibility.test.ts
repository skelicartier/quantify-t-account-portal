import { readFileSync } from "node:fs";
import { join } from "node:path";

/*
 * Keyboard focus has to be seen. The global rule draws a 2px accent outline; a control that
 * removes it and keeps only the faint focus ring (a 22% amber halo, about 1.4:1 on the dark
 * panels) is nearly invisible to someone tabbing through a form.
 */

const css = readFileSync(join(process.cwd(), "src/app/globals.css"), "utf8");

/** The declarations of the first rule whose selector list is exactly `selector`. */
function ruleBody(selector: string): string {
  const start = css.indexOf(`  ${selector} {`);
  if (start < 0) throw new Error(`No rule for ${selector}`);
  return css.slice(start, css.indexOf("}", start));
}

it.each([
  '.checkbox input[type="checkbox"]:focus-visible',
  ".chip__remove:hover,\n  .chip__remove:focus-visible",
  ".recipients__result:hover,\n  .recipients__result:focus-visible",
  ".disclosure > summary:focus-visible",
])("keeps the visible focus outline on %s", (selector) => {
  expect(ruleBody(selector)).not.toMatch(/outline:\s*none/u);
});

it("restates the focus ring in both light themes, where an alias from :root keeps the dark amber", () => {
  for (const selector of [
    '.shell[data-theme="light"]',
    'html[data-theme="light"] .auth--console,\n  html[data-theme="light"] .auth--entry',
  ]) {
    expect(ruleBody(selector)).toMatch(/--focus-ring: 0 0 0 3px var\(--accent-ring\);/u);
  }
});
