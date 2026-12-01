import { chromium } from "playwright-core";

const port = process.env.CDP_PORT ?? "9333";
const shot = process.env.SHOT ?? "terminal.png";
const mode = process.env.MODE ?? "new";
const marker = process.env.MARKER ?? `dtproof${process.pid}`;

const browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`, { timeout: 60_000 });
let page;
for (let i = 0; i < 60 && page === undefined; i += 1) {
  page = browser.contexts().flatMap((context) => context.pages()).find((each) => each.url().startsWith("app://"));
  if (page === undefined) await new Promise((resolve) => setTimeout(resolve, 1000));
}
if (page === undefined) throw new Error("no app:// page appeared over CDP");
console.log(`page: ${page.url()} mode=${mode} marker=${marker}`);

const describe = async (label) => {
  const buttons = await page.getByRole("button").evaluateAll((els) =>
    els.map((el) => el.getAttribute("aria-label") ?? el.textContent?.trim() ?? "").filter(Boolean).slice(0, 40),
  );
  const body = ((await page.locator("body").textContent()) ?? "").replace(/\s+/g, " ").slice(0, 800);
  console.log(`[${label}] buttons: ${JSON.stringify(buttons)}`);
  console.log(`[${label}] body: ${body}`);
};

const terminals = page.locator("[data-terminal]");
const shows = (min, timeout) =>
  page.waitForFunction(
    ([m, n]) => [...document.querySelectorAll("[data-terminal]")].some((el) => (el.textContent ?? "").split(m).length - 1 >= n),
    [marker, min],
    { timeout },
  );

try {
  if (mode === "new") {
    const useThis = page.getByRole("button", { name: "Use this computer" });
    if (await useThis.isVisible({ timeout: 60_000 }).catch(() => false)) {
      await useThis.click();
      console.log("clicked Use this computer");
    }
    const install = page.getByRole("button", { name: "Install herdr-core" });
    const newTab = page.getByRole("button", { name: "New tab" }).or(page.getByRole("button", { name: "New terminal" })).first();
    await install.or(newTab).first().waitFor({ timeout: 120_000 });
    if (await install.isVisible().catch(() => false)) {
      await install.click();
      console.log("clicked Install herdr-core");
    }
    await newTab.click({ timeout: 300_000 });
    if ((await newTab.getAttribute("aria-haspopup")) === "menu") {
      await page.getByRole("menuitem", { name: /^Terminal/ }).click({ timeout: 30_000 });
    }
    const terminal = page.locator('[data-focused="true"] [data-terminal]');
    await terminal.waitFor({ timeout: 60_000 });
    await page.waitForFunction((el) => (el?.textContent ?? "").trim().length > 0, await terminal.elementHandle(), {
      timeout: 60_000,
    });
    await terminal.getByRole("textbox").focus();
    await page.keyboard.type(`echo ${marker}`);
    await page.keyboard.press("Enter");
    await shows(2, 30_000);
    console.log("NEW_TERMINAL ok: echo printed in a new terminal");
    await page.reload();
    console.log("reloaded the window; the running terminal must replay");
  } else {
    console.log("reattach: the restarted app must show the terminal that kept running");
  }
  await terminals.first().waitFor({ timeout: 120_000 });
  await shows(2, 60_000);
  console.log(`TERMINAL_DRAWS ok: the reattached terminal replayed "echo ${marker}" and its output`);
} catch (error) {
  console.log(`TERMINAL_DRAWS failed: ${error instanceof Error ? error.message.split("\n")[0] : String(error)}`);
  await describe("at failure");
  process.exitCode = 1;
} finally {
  const texts = await terminals.allTextContents().catch(() => []);
  for (const [i, text] of texts.entries()) console.log(`terminal ${i} text (${text.length} chars): ${JSON.stringify(text.trim().slice(-300))}`);
  await page.screenshot({ path: shot }).catch(() => undefined);
  await browser.close().catch(() => undefined);
}
