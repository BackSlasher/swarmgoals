// Shared fixtures for the browser smoke tests. Import { test, expect } from
// here instead of "@playwright/test" to get:
//   - consoleErrors: every console error and uncaught page error is collected,
//     and the test fails at the end if there were any (opt out per test with
//     `test.use({ allowConsoleErrors: true })`);
//   - shot(name): saves a screenshot to <out>/screenshots/<name>.png;
//   - openApp(hash): loads the app at a route and waits for window.swarm.
import { test as base, expect } from "@playwright/test";

const OUT = process.env.SMOKE_OUT ?? "/out";

export const test = base.extend({
  allowConsoleErrors: [false, { option: true }],

  consoleErrors: [
    async ({ page, allowConsoleErrors }, use, testInfo) => {
      const errors = [];
      page.on("console", (m) => {
        if (m.type() === "error") errors.push(`console.error: ${m.text()}`);
      });
      page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));
      await use(errors);
      if (errors.length) await testInfo.attach("console-errors", { body: errors.join("\n"), contentType: "text/plain" });
      if (!allowConsoleErrors) expect(errors, "console errors").toEqual([]);
    },
    { auto: true },
  ],

  shot: async ({ page }, use) => {
    await use(async (name, opts = {}) => {
      const path = `${OUT}/screenshots/${name}.png`;
      await (opts.locator ?? page).screenshot({ path, animations: "disabled" });
      return path;
    });
  },

  openApp: async ({ page }, use) => {
    await use(async (hash = "") => {
      await page.goto(`/${hash ? `#/${hash.replace(/^#?\/?/, "")}` : ""}`);
      await page.waitForFunction(() => !!window.swarm?.editor);
    });
  },
});

export { expect };
