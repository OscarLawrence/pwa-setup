import assert from "node:assert/strict";
import { cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { join, extname } from "node:path";
import { tmpdir } from "node:os";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { setup } from "../lib/setup.js";

const mime = {
  ".html": "text/html",
  ".webmanifest": "application/manifest+json",
  ".js": "text/javascript",
  ".css": "text/css",
  ".png": "image/png",
};
const icon = fileURLToPath(new URL("../examples/plain/mark.svg", import.meta.url));

test("an installable subfolder starts offline and keeps the open tab on its current build", { timeout: 30_000 }, async (t) => {
  const temp = await mkdtemp(join(tmpdir(), "pwa-setup-browser-"));
  const site = join(temp, "site");
  t.after(() => rm(temp, { recursive: true, force: true }));
  await cp(new URL("../examples/plain/site/", import.meta.url), site, { recursive: true });
  await writeFile(join(site, "about.html"), "<!doctype html><title>About</title><h1>About</h1>");
  const options = { dir: site, icon, name: "Field notes", shortName: "Notes", color: "#ffffff", exclude: [] };
  await setup(options);

  const server = createServer(async (request, response) => {
    const { pathname } = new URL(request.url, "http://localhost");
    if (!pathname.startsWith("/notes/")) {
      response.writeHead(404).end();
      return;
    }
    // Match hosts that redirect HTML files to clean URLs.
    if (pathname.endsWith(".html")) {
      response.writeHead(308, { Location: pathname.replace(/(index)?\.html$/, "") }).end();
      return;
    }
    const name = pathname.slice("/notes/".length) || "index.html";
    const path = join(site, extname(name) ? name : `${name}.html`);
    try {
      const bytes = await readFile(path);
      response.writeHead(200, {
        "Content-Type": mime[extname(path)],
        "Cache-Control": "no-store",
        "Content-Security-Policy": "default-src 'self'; base-uri 'none'",
      }).end(bytes);
    } catch {
      response.writeHead(404).end();
    }
  });
  await new Promise((ok) => server.listen(0, "127.0.0.1", ok));
  t.after(() => new Promise((ok) => server.close(ok)));
  const url = `http://127.0.0.1:${server.address().port}/notes/`;

  const browser = await chromium.launch({ channel: "chromium" });
  t.after(() => browser.close());
  const context = await browser.newContext();
  await context.addInitScript(() => {
    window.addEventListener("beforeinstallprompt", (event) => event.stopImmediatePropagation());
  });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(url);
  await page.waitForFunction(() => !!navigator.serviceWorker.controller);
  const session = await context.newCDPSession(page);
  const details = await session.send("Page.getAppManifest");
  assert.deepEqual(details.errors, []);
  assert.equal(details.url, new URL("_pwa/manifest.webmanifest", url).href);
  const { installabilityErrors } = await session.send("Page.getInstallabilityErrors");
  assert.deepEqual(installabilityErrors.filter(({ errorId }) => errorId !== "in-incognito"), []);

  await page.getByRole("button", { name: "Install app" }).click();
  const dialog = page.getByRole("dialog", { name: "Install app" });
  await dialog.getByText(/install icon in the address bar/).waitFor();
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "hidden" });

  await context.setOffline(true);
  await page.reload();
  await page.getByRole("heading", { name: "Field notes" }).waitFor();
  await page.getByRole("button", { name: "Install app" }).waitFor();
  await page.goto(new URL("about.html", url).href);
  await page.getByRole("heading", { name: "About" }).waitFor();
  await page.goto(url);
  await context.setOffline(false);

  const entry = join(site, "index.html");
  const versionOne = await readFile(entry, "utf8");
  await writeFile(entry, versionOne.replace("<h1>Field notes", "<h1>Updated field notes"));
  await setup(options);
  const updatedEntry = await readFile(entry, "utf8");
  await writeFile(entry, updatedEntry.replace("offline shell", "changed after setup"));
  await page.evaluate(async () => {
    const registration = await navigator.serviceWorker.ready;
    await new Promise((resolve, reject) => {
      registration.addEventListener("updatefound", () => {
        const worker = registration.installing;
        worker.addEventListener("statechange", () => {
          if (worker.state === "redundant") resolve();
          if (worker.state === "installed") reject(new Error("A mixed build was installed"));
        });
      }, { once: true });
      registration.update().catch(reject);
    });
  });
  await page.reload();
  await page.getByRole("heading", { name: "Field notes", exact: true }).waitFor();

  await writeFile(entry, updatedEntry);
  await page.evaluate(async () => (await navigator.serviceWorker.ready).update().then(() => null));
  await page.waitForFunction(async () => !!(await navigator.serviceWorker.getRegistration())?.waiting);
  await page.reload();
  await page.getByRole("heading", { name: "Field notes", exact: true }).waitFor();
  assert.deepEqual(errors, []);
  await page.close();

  const fresh = await context.newPage();
  await fresh.goto(url);
  await fresh.getByRole("heading", { name: "Updated field notes" }).waitFor();
});
