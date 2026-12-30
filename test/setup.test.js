import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { cp, mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import sharp from "sharp";
import { integrateHtml } from "../lib/html.js";

const exec = promisify(execFile);
const cli = fileURLToPath(new URL("../bin/pwa-setup.js", import.meta.url));
const icon = fileURLToPath(new URL("../examples/plain/mark.svg", import.meta.url));
const example = fileURLToPath(new URL("../examples/plain/site", import.meta.url));

async function fixture(t) {
  const temp = await mkdtemp(join(tmpdir(), "pwa-setup-test-"));
  t.after(() => rm(temp, { recursive: true, force: true }));
  const site = join(temp, "site");
  await cp(example, site, { recursive: true });
  const run = (...args) => exec(process.execPath, [
    cli, "setup", "--dir", site, "--name", 'Field notes & "maps"', "--icon", icon, ...args,
  ]);
  return { site, run, read: (path) => readFile(join(site, path), "utf8") };
}

test("injects once, preserves authored HTML, and creates the four PNGs", async (t) => {
  const { site, run, read } = await fixture(t);
  const original = await read("index.html");
  await run("--color", "#113355");
  const html = await read("index.html");
  const worker = await read("pwa-sw.js");
  assert.match(html, /<app-install><\/app-install>/);
  assert.match(html, /\.\/_pwa\/register\.js/);
  assert.match(html, /<h1>Field notes<\/h1>/);
  assert.match(html, /#113355/);
  const manifest = JSON.parse(await read("_pwa/manifest.webmanifest"));
  assert.equal(manifest.name, 'Field notes & "maps"');
  assert.equal(manifest.start_url, "../");
  assert.equal(manifest.scope, "../");
  for (const [file, size] of [
    ["icon-192", 192], ["icon-512", 512], ["icon-maskable", 512], ["apple-touch-icon", 180],
  ]) {
    const { width, height, format } = await sharp(join(site, "_pwa", file + ".png")).metadata();
    assert.deepEqual([width, height, format], [size, size, "png"]);
  }
  const corner = await sharp(join(site, "_pwa/icon-maskable.png"))
    .extract({ left: 0, top: 0, width: 1, height: 1 }).removeAlpha().raw().toBuffer();
  assert.deepEqual([...corner], [17, 51, 85]);
  await run("--color", "#113355");
  assert.equal(await read("index.html"), html);
  assert.equal(await read("pwa-sw.js"), worker);
  assert.notEqual(html, original);
});

test("dry-run and an existing authored manifest keep the site untouched", async (t) => {
  const { site, run, read } = await fixture(t);
  const original = await read("index.html");
  assert.match((await run("--dry-run")).stdout, /Would set up/);
  assert.deepEqual(await readdir(site), ["index.html"]);
  assert.equal(await read("index.html"), original);
  const authored = original.replace("</head>", '<link rel="manifest" href="mine.json"></head>');
  await writeFile(join(site, "index.html"), authored);
  await assert.rejects(run(), /already links a manifest/);
  assert.deepEqual(await readdir(site), ["index.html"]);
  assert.equal(await read("index.html"), authored);
});

test("rejects foreign and edited workers before touching HTML", async (t) => {
  const { site, read, run } = await fixture(t);
  const worker = join(site, "pwa-sw.js");
  await writeFile(worker, "// other worker");
  await assert.rejects(run(), /Won’t replace existing/);
  await rm(worker);
  await run();
  const after = await read("index.html");
  await writeFile(worker, "// custom worker");
  await assert.rejects(run("--color", "#112233"), /Won’t overwrite modified/);
  assert.equal(await read("index.html"), after);
  assert.equal(await read("pwa-sw.js"), "// custom worker");
});

test("precache revisions track public files and respect exclusions", async (t) => {
  const { site, run, read } = await fixture(t);
  await mkdir(join(site, "assets"));
  await writeFile(join(site, "assets", "hello #.js"), "first");
  await writeFile(join(site, "assets", "ignored.txt"), "skip");
  await writeFile(join(site, "script.js.map"), "{}");
  await run("--exclude", "assets/ignored.txt");
  const original = await read("pwa-sw.js");
  assert.match(original, /hello%20%23\.js/);
  assert.doesNotMatch(original, /ignored\.txt|script\.js\.map/);
  await writeFile(join(site, "assets", "hello #.js"), "second");
  await run("--exclude", "assets/ignored.txt");
  assert.notEqual(await read("pwa-sw.js"), original);
});

test("refuses symlink targets in the deploy tree", { skip: process.platform === "win32" }, async (t) => {
  const { site, run, read } = await fixture(t);
  const original = await read("index.html");
  await symlink(icon, join(site, "external.svg"));
  await assert.rejects(run(), /Unsupported entry in deploy folder/);
  assert.equal(await read("index.html"), original);
});

test("uses real HTML nodes and preserves an authored button and metadata", () => {
  const input = `<!doctype html><html><head><title>Test</title>
  <script>const text = "</head><body>";</script>
  <meta name="viewport" content="width=device-width">
  <link rel="apple-touch-icon" href="original.png"></head>
  <body><main><app-install></app-install></main></body></html>`;
  const result = integrateHtml(input, { color: "#ffffff" });
  assert.equal(integrateHtml(result, { color: "#ffffff" }), result);
  assert.equal(result.match(/<app-install>/g).length, 1);
  assert.equal(result.match(/name="viewport"/g).length, 1);
  assert.equal(result.match(/rel="apple-touch-icon"/g).length, 1);
  assert.match(result, /const text = "<\/head><body>";/);
});

test("skips hosting configuration that providers do not serve", async (t) => {
  const { site, run, read } = await fixture(t);
  await mkdir(join(site, "docs"));
  await writeFile(join(site, "_redirects"), "/* /index.html 200");
  await writeFile(join(site, "_headers"), "/*");
  await writeFile(join(site, "docs", "_headers"), "public");
  await run();
  const worker = await read("pwa-sw.js");
  assert.doesNotMatch(worker, /"\.\/_(redirects|headers)"/);
  assert.match(worker, /"\.\/docs\/_headers"/);
});

test("keeps a byte order mark and CRLF line endings, and refuses other encodings", async (t) => {
  const { site, run, read } = await fixture(t);
  const source = "\uFEFF<!doctype html>\r\n<html>\r\n<head>\r\n<title>Ü</title></head>\r\n<body>\r\n<p>x</p></body></html>";
  await writeFile(join(site, "index.html"), source);
  await run();
  const html = await read("index.html");
  assert.ok(html.startsWith("\uFEFF<!doctype html>\r\n"));
  assert.match(html, /<title>Ü<\/title>\n<!-- pwa-setup:head:start -->/);
  assert.match(html, /<body>\n<!-- pwa-setup:body:start -->/);
  await run();
  assert.equal(await read("index.html"), html);
  const latin = Buffer.from("<html><head></head><body>\xfc</body></html>", "latin1");
  await writeFile(join(site, "index.html"), latin);
  await assert.rejects(run(), /must use UTF-8/);
  assert.deepEqual(await readFile(join(site, "index.html")), latin);
});

test("explains a leftover lock and leaves it in place", async (t) => {
  const { site, run } = await fixture(t);
  await mkdir(join(site, ".pwa-setup.lock"));
  await assert.rejects(run(), /one was interrupted/);
  assert.ok((await readdir(site)).includes(".pwa-setup.lock"));
});

test("prints the package version", async () => {
  const { version } = JSON.parse(await readFile(new URL("../package.json", import.meta.url), "utf8"));
  assert.equal((await exec(process.execPath, [cli, "--version"])).stdout.trim(), version);
});
