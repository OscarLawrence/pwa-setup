import { createHash, randomUUID } from "node:crypto";
import { lstat, mkdir, readFile, readdir, realpath, rename, rm, rmdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { integrateHtml } from "./html.js";
import { makeIcons } from "./icons.js";

const workerPath = "pwa-sw.js";
const indexPath = "index.html";
const managedDir = "_pwa";
const inventoryPath = "_pwa/managed.json";
// Hosting configuration that providers read from the deploy folder but do not serve.
const hostFiles = new Set([
  "_headers", "_redirects", "_routes.json", "_worker.js",
  "netlify.toml", "staticwebapp.config.json", "vercel.json", "web.config",
]);
const limit = 64 * 1024 * 1024;

const hash = (data, encoding = "hex") => createHash("sha256").update(data).digest(encoding);
const json = (value) => `${JSON.stringify(value, null, 2)}\n`;
const browserFile = (name) => readFile(new URL(`../browser/${name}`, import.meta.url));

function decode(bytes) {
  try {
    return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    throw new Error(`${indexPath} must use UTF-8.`);
  }
}

async function acquire(lock) {
  try {
    await mkdir(lock);
  } catch (error) {
    if (error.code !== "EEXIST") throw error;
    throw new Error(`Another setup is running, or one was interrupted. If none is running, rebuild the deploy folder or remove ${lock}.`);
  }
}

async function info(path) {
  try {
    return await lstat(path);
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
}

async function regularFile(path) {
  const entry = await info(path);
  if (!entry?.isFile()) throw new Error(`Expected a regular file at ${path}.`);
  return readFile(path);
}

function manifest({ name, shortName, description, color }) {
  return json({
    name,
    short_name: shortName,
    ...(description ? { description } : {}),
    start_url: "../",
    scope: "../",
    display: "standalone",
    background_color: color,
    theme_color: color,
    icons: [
      { src: "./icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "./icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: "./icon-maskable.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  });
}

async function checkOwnership(root, expected) {
  const dir = await info(join(root, managedDir));
  const worker = await info(join(root, workerPath));
  if (!dir && !worker) return;
  if (!dir?.isDirectory()) throw new Error(`Won’t replace existing ${workerPath} or ${managedDir}.`);

  let inventory;
  try {
    inventory = JSON.parse(await regularFile(join(root, inventoryPath)));
  } catch {
    throw new Error(`Won’t replace an existing ${managedDir} without its PWA Setup inventory.`);
  }
  if (inventory.format !== 1 || !inventory.files || typeof inventory.files !== "object") {
    throw new Error("Unsupported PWA Setup inventory.");
  }

  for (const name of await readdir(join(root, managedDir))) {
    const path = `${managedDir}/${name}`;
    if (path === inventoryPath) continue;
    if (!expected.has(path)) throw new Error(`Unexpected file in ${managedDir}: ${name}.`);
  }
  for (const path of expected.keys()) {
    if (!await info(join(root, path))) continue;
    const bytes = await regularFile(join(root, path));
    if (inventory.files[path] !== hash(bytes)) {
      throw new Error(`Won’t overwrite modified or unmanaged file ${path}.`);
    }
  }
}

function ignore(path, exclude) {
  const name = path.split("/").at(-1);
  return path === managedDir || path === workerPath || hostFiles.has(path) || name.startsWith(".") || name.endsWith(".map") ||
    name === "node_modules" || exclude.some((prefix) => path === prefix || path.startsWith(`${prefix}/`));
}

async function* publicFiles(root, exclude, folder = "") {
  const entries = await readdir(join(root, folder), { withFileTypes: true });
  for (const entry of entries) {
    const path = folder ? `${folder}/${entry.name}` : entry.name;
    if (ignore(path, exclude)) continue;
    if (entry.isDirectory()) yield* publicFiles(root, exclude, path);
    else if (entry.isFile()) yield path;
    else throw new Error(`Unsupported entry in deploy folder: ${path}. Exclude it or remove it from the build.`);
  }
}

const assetURL = (path) => "./" + path.split("/").map(encodeURIComponent).join("/");

async function buildWorker(root, output, exclude) {
  let total = 0;
  const files = [];
  function add(path, bytes) {
    total += Buffer.byteLength(bytes);
    if (total > limit) throw new Error("The offline shell exceeds 64 MiB. Exclude large assets.");
    files.push([assetURL(path), `sha256-${hash(bytes, "base64")}`]);
  }

  for await (const path of publicFiles(root, exclude)) {
    if (output.has(path)) continue;
    const stat = await lstat(join(root, path));
    if (stat.size > limit - total) throw new Error("The offline shell exceeds 64 MiB. Exclude large assets.");
    add(path, await regularFile(join(root, path)));
  }
  for (const [path, bytes] of output) add(path, bytes);
  files.sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0);

  const template = await browserFile("worker.js");
  const version = hash(template.toString() + JSON.stringify(files));
  const script = template.toString().replace("/* PWA_SETUP_BUILD */ null", json({ version, files }).trim());
  return { script, count: files.length, size: total };
}

async function writeAtomic(path, contents) {
  const temporary = `${path}.${randomUUID()}.tmp`;
  try {
    await writeFile(temporary, contents, { flag: "wx" });
    await rename(temporary, path);
  } finally {
    await rm(temporary, { force: true });
  }
}

async function plan(root, options) {
  for (const file of ["sw.js", "service-worker.js", "registerSW.js"]) {
    if (await info(join(root, file))) throw new Error(`Existing worker integration found at ${file}.`);
  }
  const original = decode(await regularFile(join(root, indexPath)));
  const html = integrateHtml(original, options);
  const output = new Map([
    [`${managedDir}/manifest.webmanifest`, manifest(options)],
    ...await Promise.all(["install-button.js", "install.css", "register.js"].map(async (name) => (
      [`${managedDir}/${name}`, await browserFile(name)]
    ))),
  ]);
  const iconFiles = await makeIcons(resolve(options.icon), options.color);
  for (const [name, bytes] of iconFiles) output.set(`${managedDir}/${name}`, bytes);

  output.set(workerPath, "");
  await checkOwnership(root, output);
  output.delete(workerPath);
  output.set(indexPath, html);

  const { script, count, size } = await buildWorker(root, output, options.exclude);
  output.delete(indexPath);
  output.set(workerPath, script);
  const inventory = json({
    format: 1,
    files: Object.fromEntries([...output].map(([path, bytes]) => [path, hash(bytes)])),
  });
  return { output, html, inventory, count, size };
}

export async function setup(options) {
  const root = await realpath(options.dir);
  const lock = join(root, ".pwa-setup.lock");
  if (!options.dryRun) await acquire(lock);
  try {
    const { output, html, inventory, count, size } = await plan(root, options);
    if (!options.dryRun) {
      await mkdir(join(root, managedDir), { recursive: true });
      // Publish the worker last so it never targets assets that have yet to be written.
      for (const [path, bytes] of output) {
        if (path !== workerPath) await writeAtomic(join(root, path), bytes);
      }
      await writeAtomic(join(root, indexPath), html);
      await writeAtomic(join(root, workerPath), output.get(workerPath));
      await writeAtomic(join(root, inventoryPath), inventory);
    }
    return { root, count, size };
  } finally {
    if (!options.dryRun) await rmdir(lock);
  }
}
