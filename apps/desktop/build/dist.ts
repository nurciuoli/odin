// Builds the installer for the host OS from the staged app (run build/bundle.ts first): NSIS on Windows, dmg and zip
// on macOS. The bundle holds the host's Claude SDK binary, so each OS builds its own. electron-builder needs an exact
// Electron version and package.json holds a range, so pass the installed one.
import { Platform, build } from "electron-builder";
import { readFileSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { join, resolve } from "node:path";

const mac = process.platform === "darwin";
if (!mac && process.platform !== "win32") throw new Error(`no installer target for ${process.platform}`);

const desktop = resolve(import.meta.dirname, "..");
const electronPkg = createRequire(import.meta.url).resolve("electron/package.json");
const electronVersion: string = JSON.parse(readFileSync(electronPkg, "utf8")).version;

try {
  const out = await build({
    projectDir: desktop,
    // Arch.x64 = 1, Arch.arm64 = 3 (electron-builder's enum is not re-exported as a value). macOS builds the host arch.
    targets: mac
      ? Platform.MAC.createTarget(["dmg", "zip"], process.arch === "arm64" ? 3 : 1)
      : Platform.WINDOWS.createTarget("nsis", 1),
    publish: "never",
    config: {
      extends: resolve(desktop, "electron-builder.yml"),
      electronVersion,
      // electronDist copies Electron's default_app.asar (the "drop an app here" page); the packaged app never uses it.
      afterPack: async (ctx) => {
        const resources = mac ? join(ctx.appOutDir, `${ctx.packager.appInfo.productFilename}.app`, "Contents", "Resources") : join(ctx.appOutDir, "resources");
        rmSync(join(resources, "default_app.asar"), { force: true });
      },
    },
  });
  console.log(out.join("\n"));
} catch (err) {
  console.error(err);
  process.exit(1);
}
