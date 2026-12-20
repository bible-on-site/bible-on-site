import { execFile, execFileSync } from "node:child_process";
import { appendFileSync } from "node:fs";
import { resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { compareVersions, loadIosNativeSimulator, loadIosSimulatorDriver, selectSimulator } from "./simulator.mjs";
import { snapshotIosBoot, startIosBootObservation } from "./ios-boot-observation.mjs";

function handedOffSimulator(env, sdk) {
  const udid = env.MOBILE_UDID;
  const version = env.MOBILE_OS_VERSION;
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(udid ?? "")
    || !/^\d+(?:\.\d+){1,2}$/.test(version ?? "")) {
    throw new Error("The iOS boot handoff requires an explicit simulator UDID and numeric runtime version.");
  }
  if (!/^\d+(?:\.\d+){0,2}$/.test(sdk)) throw new Error("Invalid iOS SDK version in simulator handoff.");
  if (compareVersions(version, sdk) > 0) {
    throw new Error(`Handed-off iOS runtime ${version} is incompatible with SDK ${sdk}.`);
  }
  return { udid, version, state: "Booting" };
}

function nativeIosVersion(identifier) {
  const prefix = "com.apple.CoreSimulator.SimRuntime.iOS-";
  if (typeof identifier !== "string" || !identifier.startsWith(prefix)) return undefined;
  const parts = identifier.slice(prefix.length).split("-", 4);
  if (parts.length > 3) return undefined;
  for (const part of parts) {
    if (part.length === 0) return undefined;
    for (const character of part) {
      if (character < "0" || character > "9") return undefined;
    }
  }
  return parts.join(".");
}

export async function bootIos({
  mode = "boot",
  env = process.env,
  prepareWallpaper = udid => execFileSync("/usr/bin/python3", [
    fileURLToPath(new URL("./ios_simulator_wallpaper.py", import.meta.url)), udid,
  ], { timeout: 15000 }),
  run = (...args) => execFileSync("xcrun", args, { encoding: "utf8", timeout: 300000 }),
  downloadPlatform = () => execFileSync("xcodebuild", ["-downloadPlatform", "iOS"], { stdio: "inherit", timeout: 900000 }),
  execute = promisify(execFile),
  loadDriver = loadIosSimulatorDriver,
  loadNativeDriver = loadIosNativeSimulator,
  snapshot = snapshotIosBoot,
  observe = startIosBootObservation,
  sleep = delay,
  now = Date.now,
  log = console.log,
} = {}) {
  if (!["start", "wait", "boot", "resolve", "heal"].includes(mode)) throw new Error(`Unknown ios:boot mode '${mode}'.`);
  const sdk = run("--sdk", "iphonesimulator", "--show-sdk-version").trim();
  const listDevices = () => JSON.parse(run("simctl", "list", "devices", "available", "--json")).devices;
  const select = () => selectSimulator(listDevices(), sdk);
  // The start step already selected and started this exact device. Re-listing
  // every simulator while it boots adds a blocking CoreSimulator round trip.
  // Standalone wait still selects normally; a partial handoff must never pick
  // another device or download a runtime instead.
  const handoff = (mode === "wait" || mode === "heal") && (env.MOBILE_UDID !== undefined || env.MOBILE_OS_VERSION !== undefined);
  // Start may receive the pre-restore resolver's identity. Validate that exact
  // device after optional state restoration rather than silently substituting
  // another simulator; an empty pair means no compatible runtime was resolved.
  const expected = mode === "start" && (env.MOBILE_UDID || env.MOBILE_OS_VERSION) ? handedOffSimulator(env, sdk) : undefined;
  let primary = handoff ? handedOffSimulator(env, sdk) : select();
  const capture = (stage) => {
    if (!env.MOBILE_E2E_ARTIFACTS || !primary) return;
    try { snapshot({ udid: primary.udid, stage, artifacts: env.MOBILE_E2E_ARTIFACTS, env }); }
    catch (error) { log(`Bootstrap evidence: ${error.message}`); }
  };
  // Resolve only reports the deterministic pick before optional state restore.
  if (mode === "resolve") {
    if (primary) {
      capture("before-cache");
      log(`Selected ${primary.name}, iOS ${primary.version}, ${primary.udid}`);
      if (env.GITHUB_OUTPUT) appendFileSync(env.GITHUB_OUTPUT, `udid=${primary.udid}\nversion=${primary.version}\n`);
    } else {
      log(`No available iPhone simulator runtime compatible with iOS SDK ${sdk}.`);
    }
    return;
  }
  if (!primary) {
    if (expected) throw new Error("The resolved iOS simulator identity disappeared after optional cache restore.");
    downloadPlatform();
    primary = select();
  }
  if (!primary) throw new Error(`No available iPhone simulator runtime compatible with iOS SDK ${sdk}.`);
  if (expected && (expected.udid.toLowerCase() !== primary.udid.toLowerCase() || compareVersions(expected.version, primary.version) !== 0)) {
    throw new Error("The resolved iOS simulator identity changed after optional cache restore.");
  }
  if (mode === "heal") {
    // The xcode-27-arm64 20261112.0361.1 runner image lets simdiskimaged
    // unmount the iOS runtime while a device boots; a straddling boot still
    // passes bootstatus, then powers off about a minute later when the
    // cleanup lands (actions/runner-images#15334). The Appium session then
    // spends its fixed 300-second deadline re-booting the dead device before
    // installing anything. Verify the handed-off device is still usable at
    // session entry and boot it again through the driver's own native bridge
    // — the same path Appium recovers with — so the session never inherits a
    // destroyed device.
    const { getSimulator } = await loadDriver();
    const simulator = await getSimulator(primary.udid);
    const stat = async () => (await simulator.stat()).state;
    let state = await stat();
    if (state === "Booted") return;
    // The session's readiness budget stays one absolute 300-second deadline
    // across both the power-off wait and the re-boot: giving each its own
    // window would double the recovery time a straddling shutdown can take.
    const deadline = now() + 300000;
    if (state === "Shutting Down") {
      // The runner's cleanup is mid-flight: the native waitForBoot rejects
      // 'Shutting Down', so wait for the power-off inside the shared deadline,
      // then boot the device once it is actually down.
      log(`Simulator ${primary.udid} is shutting down after the reported boot; waiting for the power-off.`);
      while (state === "Shutting Down") {
        if (now() > deadline) {
          throw new Error(`Simulator ${primary.udid} stayed 'Shutting Down' past the boot deadline.`);
        }
        await sleep(5000);
        state = await stat();
      }
    }
    if (state === "Shutdown") {
      log(`Simulator ${primary.udid} was powered off after the reported boot; booting it again.`);
      await simulator.boot();
    } else {
      log(`Simulator ${primary.udid} is still ${state ?? "unlisted"} after the reported boot; waiting for it.`);
    }
    const remaining = deadline - now();
    if (remaining <= 0) {
      throw new Error(`Simulator ${primary.udid} spent its boot deadline shutting down before it could boot.`);
    }
    await simulator.waitForBoot(remaining);
    return;
  }
  // Every shard has its own runner and boots exactly one simulator.
  const kick = (device) => {
    if (device.state !== "Shutdown") return;
    // simctl accepted --disabledJob on Xcode 27.2 but PosterBoard still
    // launched dozens of wallpaper extensions during the test. Configure only
    // the stopped device's launchd store on disposable macOS CI runners.
    if (mode === "start" && env.GITHUB_ACTIONS === "true" && env.RUNNER_ENVIRONMENT === "github-hosted") {
      prepareWallpaper(device.udid);
      log("Configured the CI simulator to skip PosterBoard.");
    }
    run("simctl", "boot", device.udid);
    device.state = "Booting";
  };
  if (mode !== "wait") {
    capture("before-boot");
    log(`Booting ${primary.name}, iOS ${primary.version}, ${primary.udid}`);
    kick(primary);
  }
  if (mode === "start") {
    // Publish only after boot initiation succeeds. The wait step consumes these
    // outputs verbatim, and exports the runtime env only after readiness.
    if (env.GITHUB_OUTPUT) appendFileSync(env.GITHUB_OUTPUT, `udid=${primary.udid}\nversion=${primary.version}\n`);
    return;
  }
  kick(primary);
  let evidence;
  if (env.MOBILE_E2E_ARTIFACTS) {
    try {
      evidence = observe({ udid: primary.udid, artifacts: env.MOBILE_E2E_ARTIFACTS, env, report: log });
      evidence.snapshot("wait-start");
    } catch (error) { log(`Bootstrap evidence: ${error.message}`); }
  }
  let ready = false;
  try {
  const { getSimulator } = await loadDriver();
  const warmup = async () => {
    if (!env.DEVELOPER_DIR) return getSimulator(primary.udid);
    // The workflow already selected this Xcode. The pinned native wrapper's
    // default discovery shells out to xcode-select even with DEVELOPER_DIR.
    const { NativeSimctl } = await loadNativeDriver();
    const devices = await new NativeSimctl({ developerDir: env.DEVELOPER_DIR }).getDevices();
    const owned = devices.find((device) => device.udid.toLowerCase() === primary.udid.toLowerCase());
    if (!owned) throw new Error(`No native simulator found with owned UDID '${primary.udid}'.`);
    const runtime = nativeIosVersion(owned.runtimeIdentifier);
    if (!runtime || compareVersions(runtime, primary.version) !== 0) {
      throw new Error(`Native simulator '${primary.udid}' does not match expected iOS runtime ${primary.version}.`);
    }
    // Keep Appium's Xcode compatibility check while reusing the exact native
    // identity just verified, rather than enumerating it a second time.
    return getSimulator(primary.udid, { checkExistence: false });
  };
  // Monitor without -b: it never re-issues a boot, and still waits out a Booted
  // device whose startup is in progress. Warm the locked driver's native bridge
  // for this exact UDID before allowing the test session to start.
  const readinessDeadline = now() + 300000;
  const booted = execute("xcrun", ["simctl", "bootstatus", primary.udid], { encoding: "utf8", timeout: 300000 })
    .then(({ stdout }) => process.stdout.write(stdout));
  const services = booted.then(async () => {
    const serviceWarmupTimeout = Math.floor(readinessDeadline - now());
    if (serviceWarmupTimeout <= 0) throw new Error("iOS boot readiness exhausted its 300 second deadline.");
    const [, launchd] = await Promise.all([
      ["simctl", "listapps", primary.udid],
      ["simctl", "spawn", primary.udid, "launchctl", "managerpid"],
    ].map(args => execute("xcrun", args, {
      encoding: "utf8", timeout: serviceWarmupTimeout, killSignal: "SIGKILL", maxBuffer: 8 * 1024 * 1024,
    })));
    if (env.GITHUB_ACTIONS === "true" && env.RUNNER_ENVIRONMENT === "github-hosted") {
      const loaded = launchd.stdout.split("\n").some(line => line.trim().split(/\s+/).at(-1) === "com.apple.PosterBoard");
      log(loaded ? "PosterBoard still listed by simulator launchd." : "PosterBoard absent from simulator launchd.");
    }
  });
  await Promise.all([services, warmup()]);
  ready = true;
  } finally {
    if (evidence) {
      evidence.snapshot(ready ? "wait-ready" : "wait-failed");
      try { await evidence.stop(); }
      catch (error) { log(`Bootstrap evidence: ${error.message}`); }
    }
  }
  log("Appium CoreSimulator lookup is ready.");
  const envLines = `MOBILE_UDID=${primary.udid}\nMOBILE_OS_VERSION=${primary.version}\n`;
  if (env.GITHUB_ENV) appendFileSync(env.GITHUB_ENV, envLines);
  log(envLines.trimEnd());
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await bootIos({ mode: process.argv[2] ?? "boot" });
}
