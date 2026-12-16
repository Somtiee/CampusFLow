import axe from "axe-core";

/**
 * Runs axe-core (WCAG 2 A/AA rules) on a rendered container. Colour contrast
 * is excluded because jsdom doesn't compute styles; contrast is checked in
 * the browser pass instead.
 */
export async function axeViolations(container: Element): Promise<string[]> {
  const result = await axe.run(container, {
    runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"] },
    rules: { "color-contrast": { enabled: false } },
    resultTypes: ["violations"],
  });
  return result.violations.map((v) => `${v.id} (${v.nodes.length}): ${v.help}`);
}
