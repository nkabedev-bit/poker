// Do not let Vite or Next pick up developer credentials from .env.local.
import { readFileSync, readdirSync } from "node:fs";
import { spawnSync } from "node:child_process";

const [tool = "vitest", ...args] = process.argv.slice(2);
const env = { LOCAL_CHECK: "1", PATH: process.env.PATH, HOME: process.env.HOME, TMPDIR: process.env.TMPDIR };
if (tool === "next") for (const name of readdirSync(".").filter((file) => /^\.env(\.|$)/.test(file))) {
  for (const [, key] of readFileSync(name, "utf8").matchAll(/^\s*(?:export\s+)?(\w+)\s*=/gm)) {
    env[key] = "";
  }
}
if (!["vitest", "tsc", "next", "eslint"].includes(tool)) throw Error("Unknown local tool");
const result = spawnSync("node_modules/.bin/" + tool, args, { env, stdio: "inherit" });
if (result.error) throw result.error;
process.exitCode = result.status ?? 1;
