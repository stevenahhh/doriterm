// Choosing the terminals' renderer makes a WebGL2 context to ask the browser about its GPU. The first load of the list
// made one while no terminal was on the page; it is made when a terminal is first drawn, once (#3180).
import { expect, test } from "./fixtures.ts";
import { openPhoneTerminal, PHONE } from "./phone-key-bar.ts";

test.use({ serviceWorkers: "block", ...PHONE });

test("the list loads without asking the GPU; the first terminal asks once", async ({ page }) => {
  await page.addInitScript(() => {
    Reflect.set(window, "__glAsks", 0);
    if (typeof OffscreenCanvas === "undefined") return;
    const getContext = OffscreenCanvas.prototype.getContext;
    OffscreenCanvas.prototype.getContext = function (this: OffscreenCanvas, ...args: Parameters<typeof getContext>) {
      if (args[0] === "webgl2") Reflect.set(window, "__glAsks", Number(Reflect.get(window, "__glAsks")) + 1);
      return getContext.apply(this, args);
    } as typeof getContext;
  });
  const asks = (): Promise<number> => page.evaluate(() => Number(Reflect.get(window, "__glAsks")));
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Agents" })).toBeVisible({ timeout: 20_000 });
  expect(await asks()).toBe(0);
  await openPhoneTerminal(page);
  expect(await asks()).toBe(1);
});
