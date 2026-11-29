import { execFileSync } from "node:child_process";
import { closeSync, openSync, readSync } from "node:fs";
import { basename, isAbsolute, join, resolve } from "node:path";
import { remainingBudget } from "./shutdown-budget.mjs";

const simulationBundleId = "com.tanah.daily929";
const simulatorUdid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const probeTimeoutMs = 30000;
const installTimeoutMs = 180000;
const machHeaderSize = 32;
const maxLoadCommandsSize = 256 * 1024;

function simulatorExecutableHeader(path) {
  const fd = openSync(path, "r");
  try {
    const header = Buffer.alloc(machHeaderSize);
    const bytesRead = readSync(fd, header, 0, header.length, 0);
    if (bytesRead !== header.length || header.readUInt32LE(0) !== 0xfeedfacf ||
        header.readUInt32LE(4) !== 0x0100000c || header.readUInt32LE(12) !== 2) {
      throw new Error("The iOS app executable is not a thin ARM64 Mach-O executable.");
    }

    const commandCount = header.readUInt32LE(16);
    const commandsSize = header.readUInt32LE(20);
    if (commandCount * 8 > commandsSize || commandsSize > maxLoadCommandsSize) {
      throw new Error("Invalid iOS app Mach-O load commands.");
    }
    const commands = Buffer.alloc(commandsSize);
    if (readSync(fd, commands, 0, commands.length, header.length) !== commands.length) {
      throw new Error("Incomplete iOS app Mach-O load commands.");
    }
    let offset = 0;
    for (let index = 0; index < commandCount; index++) {
      if (offset + 8 > commands.length) break;
      const command = commands.readUInt32LE(offset);
      const size = commands.readUInt32LE(offset + 4);
      if (size < 8 || offset + size > commands.length) break;
      // LC_BUILD_VERSION marks the simulator platform independently of CPU type.
      if (command === 0x32 && size >= 24 && commands.readUInt32LE(offset + 8) === 7) {
        return Buffer.concat([header, commands]);
      }
      offset += size;
    }
    throw new Error("The ARM64 app is not built for the iOS simulator.");
  } finally {
    closeSync(fd);
  }
}

function readBundle(appPath, run) {
  const plist = JSON.parse(run("plutil", ["-convert", "json", "-o", "-", join(appPath, "Info.plist")]));
  const executable = plist.CFBundleExecutable;
  if (plist.CFBundleIdentifier !== simulationBundleId ||
      !Array.isArray(plist.CFBundleSupportedPlatforms) ||
      !plist.CFBundleSupportedPlatforms.includes("iPhoneSimulator") ||
      typeof executable !== "string" || executable === "" || executable === "." || executable === ".." ||
      basename(executable) !== executable || typeof plist.CFBundleVersion !== "string") {
    throw new Error("Expected the BibleOnSite iOS simulator app bundle.");
  }
  return { executable, version: plist.CFBundleVersion, header: simulatorExecutableHeader(join(appPath, executable)) };
}

/** Install the verified archive before Appium starts its bundle-ID-only session. */
export function preinstallIosApp({ udid, appPath, deadlineMs, execute = execFileSync }) {
  if (!simulatorUdid.test(udid)) throw new Error("An exact iOS simulator UDID is required for preinstallation.");
  const bundle = resolve(appPath);
  const run = (file, args, { timeoutMs = probeTimeoutMs, input } = {}) => {
    const timeout = Math.min(timeoutMs, remainingBudget(deadlineMs, 3000));
    if (timeout <= 0) throw new Error("The iOS pilot deadline expired before app preinstallation.");
    return execute(file, args, { encoding: "utf8", input, timeout, killSignal: "SIGKILL" });
  };
  const simctl = (command, args, options) => run("xcrun", ["simctl", command, udid, ...args], options);
  const expected = readBundle(bundle, run);
  const listing = simctl("listapps", []);
  const apps = JSON.parse(run("plutil", ["-convert", "json", "-o", "-", "-"], { input: listing }));
  if (!apps || typeof apps !== "object" || Array.isArray(apps)) {
    throw new Error("Could not verify the iOS simulator's installed application list.");
  }
  if (Object.hasOwn(apps, simulationBundleId)) {
    simctl("uninstall", [simulationBundleId]);
  }
  simctl("install", [bundle], { timeoutMs: installTimeoutMs });

  const installedBundle = simctl("get_app_container", [simulationBundleId, "app"]).trim();
  if (!isAbsolute(installedBundle) || !installedBundle.endsWith(".app")) {
    throw new Error("The iOS simulator did not report an installed app bundle.");
  }
  const installed = readBundle(installedBundle, run);
  if (installed.version !== expected.version || installed.executable !== expected.executable ||
      !installed.header.equals(expected.header)) {
    throw new Error("The installed iOS app does not match the verified simulator build.");
  }
  return { bundleId: simulationBundleId, version: expected.version };
}
