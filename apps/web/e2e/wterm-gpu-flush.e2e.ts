import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { expect, test } from "@playwright/test";
import type * as WTermModule from "@wterm/dom";
import type * as GhosttyModule from "@wterm/ghostty";

const require = createRequire(import.meta.url);
const domEntry = require.resolve("@wterm/dom");
const modules = new Map([
  ["/dom", dirname(domEntry)],
  ["/ghostty", dirname(require.resolve("@wterm/ghostty"))],
  ["/core", dirname(createRequire(domEntry).resolve("@wterm/core"))],
]);

// Four panes of 140x38 cells at a pixel ratio of 2 do not fit the shared WebGL target in one frame, so the frame that
// draws all four copies the first three out part way through it. The copy that ends that frame must still come, and so
// must every later one.
test.use({ serviceWorkers: "block", deviceScaleFactor: 2, viewport: { width: 2400, height: 1400 } });

test("four WebGL terminals drawn in one frame keep copying their frames to their canvases", async ({ page }) => {
  await page.route("http://flush.test/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/")
      return route.fulfill({
        contentType: "text/html",
        body: `<link rel="stylesheet" href="/style">
          <script type="importmap">{"imports":{"@wterm/core":"/core/index.js"}}</script>
          <div id="host" style="display:grid;grid-template-columns:repeat(2,max-content)"></div>`,
      });
    if (path === "/style") return route.fulfill({ path: require.resolve("@wterm/dom/css"), contentType: "text/css" });
    if (path === "/wasm")
      return route.fulfill({
        path: require.resolve("@doriface/ghostty-wasm/ghostty-vt.wasm"),
        contentType: "application/wasm",
      });
    const directory = modules.get(dirname(path));
    const file = path.slice(path.lastIndexOf("/") + 1);
    if (directory && /^[\w.-]+\.js$/.test(file))
      return route.fulfill({ path: join(directory, file), contentType: "text/javascript" });
    return route.abort();
  });
  await page.goto("http://flush.test/");
  await page.evaluate(
    async ({ dom, ghostty }) => {
      const { WTerm }: typeof WTermModule = await import(dom);
      const { GhosttyCore }: typeof GhosttyModule = await import(ghostty);
      const copies = new Map<HTMLCanvasElement, number>();
      const own = CanvasRenderingContext2D.prototype.drawImage;
      CanvasRenderingContext2D.prototype.drawImage = function (this: CanvasRenderingContext2D, ...args: unknown[]) {
        if (this.canvas.classList.contains("term-gpu-canvas"))
          copies.set(this.canvas, (copies.get(this.canvas) ?? 0) + 1);
        return Reflect.apply(own, this, args);
      } as typeof own;
      const terms: { element: HTMLElement; write(text: string): void }[] = [];
      for (let i = 0; i < 4; i++) {
        const element = document.createElement("div");
        document.getElementById("host")?.appendChild(element);
        // oxlint-disable-next-line no-await-in-loop -- each terminal its own core, made one after another
        const core = await GhosttyCore.load({ wasmPath: "/wasm" });
        // oxlint-disable-next-line no-await-in-loop -- as above
        const term = await new WTerm(element, {
          core,
          renderer: "webgl",
          autoResize: false,
          cols: 140,
          rows: 38,
        }).init();
        term.write(`terminal ${i}\r\n`);
        terms.push(term);
      }
      Reflect.set(window, "__terms", terms);
      Reflect.set(window, "__copiesOf", (index: number) => {
        const canvas = terms[index]?.element.querySelector<HTMLCanvasElement>("canvas.term-gpu-canvas");
        return canvas == null ? 0 : (copies.get(canvas) ?? 0);
      });
    },
    { dom: "/dom/index.js", ghostty: "/ghostty/index.js" },
  );
  await expect(page.locator("canvas.term-gpu-canvas:not([hidden])")).toHaveCount(4);

  // All four in one frame, then two more frames so that frame's copies are done.
  await page.evaluate(
    () =>
      new Promise<void>((done) => {
        for (const term of Reflect.get(window, "__terms") as { write(text: string): void }[])
          term.write("all at once\r\n");
        requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(() => done())));
      }),
  );
  // One terminal's next frame reaches its canvas in the frame that draws it, not once the idle trim copies it out.
  const copied = await page.evaluate(
    () =>
      new Promise<number>((done) => {
        const copiesOf = Reflect.get(window, "__copiesOf") as (index: number) => number;
        const before = copiesOf(0);
        (Reflect.get(window, "__terms") as { write(text: string): void }[])[0]?.write("one more\r\n");
        requestAnimationFrame(() => requestAnimationFrame(() => done(copiesOf(0) - before)));
      }),
  );
  expect(copied).toBeGreaterThan(0);
});
