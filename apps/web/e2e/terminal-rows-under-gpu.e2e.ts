import type { Locator, Page } from "@playwright/test";
import { expect, openNewTerminal, test } from "./fixtures.ts";
import { drawWithWebgl } from "./preedit-ink.ts";

// The service worker reloads the page once it takes control; only pwa.e2e.ts tests it.
test.use({ serviceWorkers: "block" });

const ROW = "copy-42-selected end https://example.com/rows";
const SELECTED = "copy-42-selected ";
/** The selection as Copy leaves it with clipboard-trim-trailing-spaces on (the default). */
const TRIMMED = "copy-42-selected";

const clipboard = (page: Page) => page.evaluate(() => navigator.clipboard.readText());
const liveRow = (terminal: Locator) =>
  terminal.locator(".term-grid > .term-row:not(.term-scrollback-row)").filter({ hasText: ROW });

/** Where `text` is drawn in the row, from the row's own text: the rows keep their boxes under the WebGL frame. */
async function textBounds(terminal: Locator, text: string) {
  return liveRow(terminal).evaluate((line, wanted) => {
    const walker = document.createTreeWalker(line, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
      const at = node.textContent?.indexOf(wanted) ?? -1;
      if (at < 0) continue;
      const range = document.createRange();
      range.setStart(node, at);
      range.setEnd(node, at + wanted.length);
      const box = range.getBoundingClientRect();
      return { left: box.left + 1, right: box.right - 1, y: box.top + box.height / 2 };
    }
    throw new Error(`the row has no ${wanted}`);
  }, text);
}

test("the live rows paint nothing under a WebGL frame, and still select, copy, link and read out", async ({ page }) => {
  await page.addInitScript(() => {
    let text = "";
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: {
        readText: async () => text,
        writeText: async (next: string) => {
          text = next;
        },
      },
    });
  });
  await drawWithWebgl(page);
  await page.goto("/");
  const terminal = await openNewTerminal(page);
  const grid = terminal.locator(".term-grid");
  await terminal.getByRole("textbox").focus();
  await page.keyboard.insertText(`clear; seq 1 300; printf '\\e[38;2;255;220;0m${ROW}\\e[0m\\n'; sleep 600`);
  await page.keyboard.press("Enter");
  await expect(liveRow(terminal)).toHaveCount(1, { timeout: 15_000 });
  await expect(grid).toHaveClass(/\bterm-gpu-active\b/);

  // Its cells clipped and its own box bare, so it paints nothing; its text is still the row's, for assistive technology too.
  await expect(liveRow(terminal).locator("> span").first()).toHaveCSS("clip-path", "inset(50%)");
  await expect(liveRow(terminal)).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
  expect(await terminal.ariaSnapshot()).toContain(ROW);
  // The WebGL frame draws the line: yellow ink where the row is.
  const ink = await liveRow(terminal).evaluate((line: HTMLElement) => {
    const canvas = line.parentElement?.querySelector<HTMLCanvasElement>("canvas.term-gpu-canvas");
    const context = canvas?.getContext("2d");
    if (canvas == null || context == null) return 0;
    // The row's band in the canvas, from where each is laid out: the frame starts with the history lines above the screen.
    const top = Math.round((line.getBoundingClientRect().top - canvas.getBoundingClientRect().top) * devicePixelRatio);
    const height = Math.round(line.offsetHeight * devicePixelRatio);
    const { data } = context.getImageData(0, top, canvas.width, height);
    let yellow = 0;
    for (let at = 0; at < data.length; at += 4)
      if ((data[at] ?? 0) > 180 && (data[at + 1] ?? 0) > 150 && (data[at + 2] ?? 255) < 90) yellow += 1;
    return yellow;
  });
  expect(ink).toBeGreaterThan(50);

  const drag = await textBounds(terminal, SELECTED);
  await page.mouse.move(drag.left, drag.y);
  await page.mouse.down();
  await page.mouse.move(drag.right, drag.y, { steps: 8 });
  await page.mouse.up();
  await expect(grid).toHaveClass(/\bterm-gpu-active\b/);
  await page.keyboard.press("ControlOrMeta+c");
  await expect.poll(() => clipboard(page)).toBe(TRIMMED);

  // A double click selects the word under it, as wterm picks a word.
  const word = await textBounds(terminal, "end");
  await page.mouse.dblclick(word.left + 2, word.y);
  await page.keyboard.press("ControlOrMeta+c");
  await expect.poll(() => clipboard(page)).toBe("end");

  const link = await textBounds(terminal, "https://example.com/rows");
  await page.keyboard.down("ControlOrMeta");
  await page.mouse.move(link.left + 10, link.y);
  await expect(terminal).toHaveClass(/\bterm-link-hover\b/);
  await page.keyboard.up("ControlOrMeta");

  // The first frame the DOM shows, sampled before its paint (as tab-switch-paint.e2e.ts does): the rows paint again.
  await terminal.evaluate((root) => {
    const probe = document.createElement("div");
    probe.style.cssText = "position:fixed;left:-10px;top:-10px;height:1px;pointer-events:none";
    document.body.appendChild(probe);
    const shown = root.querySelector(".term-grid");
    const row = root.querySelector(".term-grid > .term-row:not(.term-scrollback-row) > span");
    let frame = 0;
    let on = true;
    new ResizeObserver(() => {
      if (!on || shown === null || row === null || shown.classList.contains("term-gpu-active")) return;
      on = false;
      probe.remove();
      Reflect.set(window, "__rowClip", getComputedStyle(row).clipPath);
    }).observe(probe);
    const tick = (): void => {
      frame += 1;
      probe.style.width = `${1 + (frame % 2)}px`;
      if (on) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
  await page.mouse.move(drag.left, drag.y);
  // A wheel into the history hands the frame to the DOM.
  await page.mouse.wheel(0, -60);
  const clip = await page.waitForFunction(() => Reflect.get(window, "__rowClip") as string | undefined);
  expect(await clip.jsonValue()).toBe("none");

  await terminal.getByRole("textbox").focus();
  await page.keyboard.press("Control+C");
});

test("the history line in the strip above the live rows is drawn by the WebGL frame, and no row paints under it", async ({
  page,
}) => {
  await page.addInitScript(() => {
    let text = "";
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: {
        readText: async () => text,
        writeText: async (next: string) => {
          text = next;
        },
      },
    });
  });
  await drawWithWebgl(page);
  await page.goto("/");
  const terminal = await openNewTerminal(page);
  const grid = terminal.locator(".term-grid");
  await terminal.getByRole("textbox").focus();
  const live = await terminal.locator(".term-grid > .term-row:not(.term-scrollback-row)").count();
  // The yellow line, then as many lines as the screen holds less the cursor's: it is the newest history line, the one
  // that shows in the strip the view's height leaves over above the live rows.
  await page.keyboard.insertText(
    `clear; seq 1 300; printf '\\e[38;2;255;220;0m${ROW}\\e[0m\\n'; seq 1001 ${1000 + live - 1}; sleep 600`,
  );
  await page.keyboard.press("Enter");
  const history = terminal.locator(".term-grid > .term-scrollback-row").filter({ hasText: ROW });
  await expect(history).toHaveCount(1, { timeout: 15_000 });
  await expect(grid).toHaveClass(/\bterm-gpu-framed\b/);

  // It is in the view, above the first live row.
  const strip = await history.evaluate((row: HTMLElement) => {
    const view = row.closest(".wterm")?.getBoundingClientRect();
    const first = row.parentElement?.querySelector(".term-row:not(.term-scrollback-row)")?.getBoundingClientRect();
    const box = row.getBoundingClientRect();
    return { shown: Math.min(box.bottom, first?.top ?? 0) - Math.max(box.top, view?.top ?? 0) };
  });
  expect(strip.shown).toBeGreaterThan(8);

  // Its cells are clipped and its box bare, as every row's under a frame that covers the whole view; the frame draws it.
  await expect(history.locator("> span").first()).toHaveCSS("clip-path", "inset(50%)");
  await expect(history).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
  await expect(grid).toHaveClass(/\bterm-gpu-whole\b/);
  expect(await terminal.ariaSnapshot()).toContain(ROW);
  /** The canvas's pixels in the history row's band: yellow ink and every pixel, packed. */
  const band = () =>
    history.evaluate((row: HTMLElement) => {
      const canvas = row.parentElement?.querySelector<HTMLCanvasElement>("canvas.term-gpu-canvas");
      const context = canvas?.getContext("2d");
      if (canvas == null || context == null) return { yellow: 0, pixels: "" };
      const top = Math.round((row.getBoundingClientRect().top - canvas.getBoundingClientRect().top) * devicePixelRatio);
      if (top < 0) return { yellow: 0, pixels: "" };
      const { data } = context.getImageData(0, top, canvas.width, Math.round(row.offsetHeight * devicePixelRatio));
      let yellow = 0;
      for (let at = 0; at < data.length; at += 4)
        if ((data[at] ?? 0) > 180 && (data[at + 1] ?? 0) > 150 && (data[at + 2] ?? 255) < 90) yellow += 1;
      return { yellow, pixels: Array.from(data.subarray(0, Math.min(data.length, 4 * 400))).join(",") };
    });
  const before = await band();
  expect(before.yellow).toBeGreaterThan(50);

  // A double click selects a word of it (a drag this close to the view's edge scrolls the view), Copy copies it, and the
  // frame draws the selection there.
  const word = await history.evaluate((line, wanted) => {
    const walker = document.createTreeWalker(line, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
      const at = node.textContent?.indexOf(wanted) ?? -1;
      if (at < 0) continue;
      const range = document.createRange();
      range.setStart(node, at);
      range.setEnd(node, at + wanted.length);
      const box = range.getBoundingClientRect();
      const view = line.closest(".wterm")?.getBoundingClientRect();
      return { x: box.left + 2, y: Math.max(box.top, view?.top ?? 0) + 8 };
    }
    throw new Error(`the row has no ${wanted}`);
  }, "end");
  await page.mouse.dblclick(word.x, word.y);
  await page.keyboard.press("ControlOrMeta+c");
  await expect.poll(() => clipboard(page)).toBe("end");
  await expect(grid).toHaveClass(/\bterm-gpu-framed\b/);
  await expect.poll(async () => (await band()).pixels !== before.pixels).toBe(true);

  // The first frame the DOM shows after a wheel into the history, sampled before its paint: the history row paints again.
  await history.evaluate((line) => {
    const probe = document.createElement("div");
    probe.style.cssText = "position:fixed;left:-10px;top:-10px;height:1px;pointer-events:none";
    document.body.appendChild(probe);
    const shown = line.parentElement;
    const cell = line.querySelector(":scope > span");
    let frame = 0;
    let on = true;
    new ResizeObserver(() => {
      if (!on || shown === null || cell === null || shown.classList.contains("term-gpu-active")) return;
      on = false;
      probe.remove();
      Reflect.set(window, "__historyClip", getComputedStyle(cell).clipPath);
    }).observe(probe);
    const tick = (): void => {
      frame += 1;
      probe.style.width = `${1 + (frame % 2)}px`;
      if (on) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
  await page.mouse.wheel(0, -60);
  const clip = await page.waitForFunction(() => Reflect.get(window, "__historyClip") as string | undefined);
  expect(await clip.jsonValue()).toBe("none");

  await terminal.getByRole("textbox").focus();
  await page.keyboard.press("Control+C");
});

test("a WebGL context lost while the terminal idles gives the rows back in the next frame", async ({ page }) => {
  await page.addInitScript(() => {
    const own = OffscreenCanvas.prototype.getContext;
    const made: WebGL2RenderingContext[] = [];
    Reflect.set(window, "__webgl", made);
    OffscreenCanvas.prototype.getContext = function (this: OffscreenCanvas, kind: string, options?: unknown) {
      const context = Reflect.apply(own, this, [kind, options]) as unknown;
      if (kind === "webgl2" && context instanceof WebGL2RenderingContext) made.push(context);
      return context;
    } as typeof own;
  });
  await drawWithWebgl(page);
  await page.goto("/");
  const terminal = await openNewTerminal(page);
  await terminal.getByRole("textbox").focus();
  await page.keyboard.insertText(`clear; printf '${ROW}\\n'; sleep 600`);
  await page.keyboard.press("Enter");
  await expect(liveRow(terminal)).toHaveCount(1, { timeout: 15_000 });
  await expect(liveRow(terminal).locator("> span").first()).toHaveCSS("clip-path", "inset(50%)");

  // No key and no output from here: the loss alone must hand the frame to the rows, sampled in the first frame after it
  // before its paint (as tab-switch-paint.e2e.ts samples).
  await terminal.evaluate((root) => {
    const row = root.querySelector(".term-grid > .term-row:not(.term-scrollback-row) > span");
    const grid = root.querySelector(".term-grid");
    for (const context of Reflect.get(window, "__webgl") as WebGL2RenderingContext[]) {
      const canvas = context.canvas as OffscreenCanvas;
      canvas.addEventListener("webglcontextlost", () => {
        const probe = document.createElement("div");
        probe.style.cssText = "position:fixed;left:-10px;top:-10px;height:1px;width:1px;pointer-events:none";
        document.body.appendChild(probe);
        const observer = new ResizeObserver(() => {
          if (row === null || grid === null) return;
          observer.disconnect();
          probe.remove();
          Reflect.set(window, "__afterLoss", {
            clip: getComputedStyle(row).clipPath,
            gpu: grid.classList.contains("term-gpu-active"),
          });
        });
        requestAnimationFrame(() => {
          observer.observe(probe);
          probe.style.width = "2px";
        });
      });
      context.getExtension("WEBGL_lose_context")?.loseContext();
    }
  });
  const sampled = await page.waitForFunction(() => Reflect.get(window, "__afterLoss") as object | undefined);
  expect(await sampled.jsonValue()).toEqual({ clip: "none", gpu: false });

  await terminal.getByRole("textbox").focus();
  await page.keyboard.press("Control+C");
});
