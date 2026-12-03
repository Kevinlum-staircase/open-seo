// Runs the alchemy CLI with --experimental-strip-types turned on, so the
// `alchemy` package.json script works on Windows as well as macOS and Linux.
// The old script set NODE_OPTIONS inline (`NAME=value command`), which only
// POSIX shells understand.
// We start alchemy's own JavaScript entry file with the Node that is running
// this script, instead of the alchemy/alchemy.cmd shim: recent Node versions
// refuse to spawn .cmd files without `shell: true`, and a shell would make us
// handle argument quoting per platform.
import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const FLAG = "--experimental-strip-types";

// The stack file moved from the repo root to deploy/alchemy/. Alchemy looks
// for ./alchemy.run.ts when no file is named, so commands typed without one
// (`pnpm alchemy login`, `pnpm alchemy plan --stage selfhost`) are pointed at
// the new location. A file named explicitly, such as the preview-access stack,
// is left alone.
const DEFAULT_STACK = "deploy/alchemy/alchemy.run.ts";
const STACK_COMMANDS = new Set([
  "deploy",
  "dev",
  "destroy",
  "plan",
  "tail",
  "logs",
  "login",
]);

const alchemyDir = fileURLToPath(
  new URL("../node_modules/alchemy/", import.meta.url),
);
const repoRoot = fileURLToPath(new URL("../", import.meta.url));
const { bin } = JSON.parse(
  readFileSync(path.join(alchemyDir, "package.json"), "utf8"),
);
const entry = path.join(
  alchemyDir,
  typeof bin === "string" ? bin : bin.alchemy,
);

// Keep any NODE_OPTIONS the user already set, without adding the flag twice.
const existing = process.env.NODE_OPTIONS ?? "";
const nodeOptions = existing.split(/\s+/).includes(FLAG)
  ? existing
  : `${existing} ${FLAG}`.trim();

const args = process.argv.slice(2);
if (
  STACK_COMMANDS.has(args[0]) &&
  !args.some((arg) => /\.[cm]?[jt]s$/.test(arg))
) {
  args.push(path.join(repoRoot, DEFAULT_STACK));
}

const child = spawn(process.execPath, [entry, ...args], {
  stdio: "inherit",
  env: { ...process.env, NODE_OPTIONS: nodeOptions },
});

// Exit with alchemy's own code so a failed deploy still shows as failed. A
// child killed by a signal has no code, so report that as a failure too.
child.on("exit", (code) => process.exit(code ?? 1));
