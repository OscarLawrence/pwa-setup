#!/usr/bin/env node
import { readFile } from "node:fs/promises";
import { parseArgs } from "node:util";
import { setup } from "../lib/setup.js";

const usage = `Usage: pwa-setup setup --dir <deploy-folder> --name <name> --icon <image> [options]

Options
  --short-name <text>  Label for a home screen or launcher (defaults to name)
  --description <text>  Manifest description
  --color <#RRGGBB>    Theme and icon background (defaults to #ffffff)
  --exclude <path>     Skip a file or directory in the offline shell (repeatable)
  --manual-button      Load the component without inserting a button into the body
  --dry-run            Check integration and calculate cache size without writing
  --version            Show the version
  --help               Show usage
`;

function argumentsFor(argv) {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      dir: { type: "string" },
      name: { type: "string" },
      icon: { type: "string" },
      "short-name": { type: "string" },
      description: { type: "string" },
      color: { type: "string", default: "#ffffff" },
      exclude: { type: "string", multiple: true, default: [] },
      "manual-button": { type: "boolean" },
      "dry-run": { type: "boolean" },
      version: { type: "boolean", short: "v" },
      help: { type: "boolean", short: "h" },
    },
  });
  if (values.help || argv.length === 0) return {};
  if (values.version) return { version: true };
  if (positionals.length !== 1 || positionals[0] !== "setup" ||
    !values.dir?.trim() || !values.name?.trim() || !values.icon?.trim()) {
    throw new Error("Use setup with --dir, --name, and --icon. See --help.");
  }
  if (!/^#[a-f0-9]{6}$/i.test(values.color)) throw new Error("Use #RRGGBB for --color.");
  const exclude = values.exclude.map((path) => path.replace(/^\.\//, "").replace(/\/$/, ""));
  if (exclude.some((path) => !path || path.split("/").some(
    (part) => !part || part === "." || part === ".." || part.includes("\\"),
  ))) throw new Error("Use relative deploy paths for --exclude.");
  return { setup: {
    dir: values.dir,
    icon: values.icon,
    name: values.name.trim(),
    shortName: values["short-name"]?.trim() || values.name.trim(),
    description: values.description?.trim(),
    color: values.color.toLowerCase(),
    exclude,
    manualButton: values["manual-button"],
    dryRun: values["dry-run"],
  } };
}

try {
  const { version, setup: options } = argumentsFor(process.argv.slice(2));
  if (version) {
    const metadata = await readFile(new URL("../package.json", import.meta.url), "utf8");
    console.log(JSON.parse(metadata).version);
  } else if (!options) console.log(usage);
  else {
    const { root, count, size } = await setup(options);
    console.log(`${options.dryRun ? "Would set up" : "Set up"} ${root}`);
    console.log(`Offline shell: ${count} files, ${(size / 1024).toFixed(1)} KiB.`);
  }
} catch (error) {
  console.error(`pwa-setup: ${error.message}`);
  process.exitCode = 1;
}
