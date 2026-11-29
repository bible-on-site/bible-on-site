import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, test } from "node:test";
import { preinstallIosApp } from "./ios-install.mjs";

const udid = "79C39062-C95E-4A7E-AACE-1D4AE134039F";
const bundleId = "com.tanah.daily929";
const executable = "BibleOnSite";
const version = "123";
const plist = {
  CFBundleIdentifier: bundleId, CFBundleSupportedPlatforms: ["iPhoneSimulator"],
  CFBundleExecutable: executable, CFBundleVersion: version,
};

function binary({ cpu = 0x0100000c, platform = 7 } = {}) {
  const bytes = Buffer.alloc(56);
  for (const [offset, value] of [
    [0, 0xfeedfacf], [4, cpu], [12, 2], [16, 1], [20, 24],
    [32, 0x32], [36, 24], [40, platform], [48, 0x001b0200],
  ]) bytes.writeUInt32LE(value, offset);
  return bytes;
}

function fixture(t, { existing = false, sourceHeader = binary(), sourcePlist = plist } = {}) {
  const root = mkdtempSync(join(tmpdir(), "ios-preinstall-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const appPath = join(root, "source.app");
  mkdirSync(appPath);
  writeFileSync(join(appPath, executable), sourceHeader);
  const listing = "<plist>simulator inventory</plist>";
  const calls = [];
  const execute = (tool, args, options) => {
    calls.push({ tool, args, options });
    if (tool === "plutil") {
      if (args.at(-1) === "-") {
        assert.equal(options.input, listing);
        return JSON.stringify(existing ? { [bundleId]: {} } : {});
      }
      return JSON.stringify(sourcePlist);
    }
    assert.equal(tool, "xcrun");
    assert.equal(args[0], "simctl");
    assert.equal(args[2], udid);
    if (args[1] === "listapps") return listing;
    return "";
  };
  return { appPath, calls, args: { udid, appPath, execute } };
}

describe("preinstallIosApp", () => {
  describe("with a verified simulator bundle", () => {
    for (const existing of [false, true]) {
      test(`installs the exact simulator artifact on the selected UDID with existing app: ${existing}`, t => {
        const { appPath, calls, args } = fixture(t, { existing });
        assert.deepEqual(preinstallIosApp(args), { bundleId, version });
        assert.deepEqual(calls.map(({ tool, args }) => [tool, ...args]), [
          ["plutil", "-convert", "json", "-o", "-", join(appPath, "Info.plist")],
          ["xcrun", "simctl", "listapps", udid],
          ["plutil", "-convert", "json", "-o", "-", "-"],
          ...(existing ? [["xcrun", "simctl", "uninstall", udid, bundleId]] : []),
          ["xcrun", "simctl", "install", udid, appPath],
        ]);
        for (const call of calls) {
          assert.equal(call.options.timeout, call.args[1] === "install" ? 180000 : 30000);
          assert.equal(call.options.killSignal, "SIGKILL");
        }
      });
    }
  });

  describe("with a malformed or mismatched app", () => {
    test("checks the source bundle ID, platform and executable before touching the simulator", t => {
      for (const invalid of [
        { CFBundleIdentifier: "com.other.app" },
        { CFBundleSupportedPlatforms: ["iPhoneOS"] },
        { CFBundleExecutable: "../BibleOnSite" },
        { CFBundleVersion: undefined },
      ]) {
        const { args, calls } = fixture(t, { sourcePlist: { ...plist, ...invalid } });
        assert.throws(() => preinstallIosApp(args), /Expected the BibleOnSite iOS simulator app bundle/);
        assert.deepEqual(calls.map(call => call.tool), ["plutil"]);
      }
    });

    test("rejects non-simulator, non-ARM64 and truncated executables before installation", t => {
      const oversized = binary();
      oversized.writeUInt32LE(256 * 1024 + 1, 20);
      const invalidCommand = binary();
      invalidCommand.writeUInt32LE(4, 36);
      const incompleteSequence = binary({ platform: 2 });
      incompleteSequence.writeUInt32LE(2, 16);
      for (const [sourceHeader, error] of [
        [oversized, /Invalid iOS app Mach-O load commands/],
        [invalidCommand, /not built for the iOS simulator/],
        [incompleteSequence, /not built for the iOS simulator/],
        [binary({ platform: 2 }), /not built for the iOS simulator/],
        [binary({ cpu: 0x01000007 }), /not a thin ARM64 Mach-O/],
        [binary().subarray(0, 29), /not a thin ARM64 Mach-O/],
        [binary().subarray(0, 36), /Incomplete iOS app Mach-O load commands/],
      ]) {
        const { args, calls } = fixture(t, { sourceHeader });
        assert.throws(() => preinstallIosApp(args), error);
        assert.deepEqual(calls.map(call => call.tool), ["plutil"]);
      }
    });

  });

  describe("with device and deadline checks", () => {
    test("refuses non-exact device IDs and never exceeds the remaining pilot deadline", t => {
      const { args, calls } = fixture(t);
      assert.throws(() => preinstallIosApp({ ...args, udid: "booted" }), /exact iOS simulator UDID/);
      assert.throws(() => preinstallIosApp({ ...args, deadlineMs: Date.now() - 1 }), /pilot deadline expired/);
      assert.equal(calls.length, 0);

      preinstallIosApp({ ...args, deadlineMs: Date.now() + 25000 });
      assert.ok(calls.every(call => call.options.timeout > 0 && call.options.timeout <= 22000));
    });

    test("does not modify the device when its installed app inventory is invalid", t => {
      const { args, calls } = fixture(t);
      const execute = (tool, argv, options) => tool === "plutil" && argv.at(-1) === "-"
        ? "[]"
        : args.execute(tool, argv, options);
      assert.throws(() => preinstallIosApp({ ...args, execute }), /could not verify/i);
      assert.deepEqual(calls.filter(call => call.tool === "xcrun").map(call => call.args[1]), ["listapps"]);
    });

    test("requires a successful install before handing off the verified bundle ID", t => {
      const { args, calls } = fixture(t, { existing: true });
      const installFailure = new Error("simctl install failed");
      const execute = (tool, argv, options) => {
        const output = args.execute(tool, argv, options);
        if (argv[0] === "simctl" && argv[1] === "install") throw installFailure;
        return output;
      };
      assert.throws(() => preinstallIosApp({ ...args, execute }), installFailure);
      assert.deepEqual(calls.filter(call => call.tool === "xcrun").map(call => call.args[1]),
        ["listapps", "uninstall", "install"]);
    });
  });
});
