// `yarn dev:desktop`: the Odin Dev desktop app from source. A terminal inside the installed Odin app inherits ODIN_*
// (the dev app would attach to the stable core on 8790) and ELECTRON_RUN_AS_NODE=1 (Electron would run as plain Node).
// Strip both before spawning `yarn workspace @odin/desktop dev`.
import { spawn, type ChildProcess } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";

export function cleanEnv(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const out: NodeJS.ProcessEnv = { ...env };
  for (const key of Object.keys(out)) if (key.startsWith("ODIN_")) delete out[key];
  delete out.ELECTRON_RUN_AS_NODE;
  return out;
}

const root = join(import.meta.dirname, "..");
const win = process.platform === "win32";

// Under corepack npm_execpath can be a shell shim (not JS), which Node can't run. Only use node for a real JS entry.
const execpath = process.env.npm_execpath;
const yarnJs = execpath && /\.c?js$/i.test(execpath) ? execpath : undefined;

function yarn(args: string[], env: NodeJS.ProcessEnv): ChildProcess {
  const [cmd, cmdArgs] = yarnJs ? [process.execPath, [yarnJs, ...args]] : ["corepack", ["yarn", ...args]];
  return spawn(cmd, cmdArgs, { cwd: root, env, stdio: "inherit", shell: !yarnJs && win }); // corepack is a .cmd shim on Windows; argv is constant
}

const env = cleanEnv(process.env);

// A fresh clone has no packages/web/dist, so the desktop window would show "The web app is not built yet".
if (!existsSync(join(root, "packages", "web", "dist", "index.html"))) {
  console.log("[dev:desktop] packages/web/dist is missing; building the web app first...");
  const build = yarn(["build:web"], env);
  build.on("exit", (code) => {
    if (code) process.exit(code);
    launch();
  });
} else launch();

function launch(): void {
  const child = yarn(["workspace", "@odin/desktop", "dev"], env);
  child.on("exit", (code) => process.exit(code ?? 1));
  for (const sig of ["SIGINT", "SIGTERM"] as const) process.on(sig, () => child.kill(sig));
}
