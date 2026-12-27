import type { FullConfig } from "@playwright/test";
import baseGlobalSetup from "./playwright-global-setup.js";
import { createAndroidAdb } from "./tests/util/playwright/android-adb";
import {
	closeAndroidChromePages,
	prepareAndroidChromeHarness,
} from "./tests/util/playwright/android-osk-harness";
import {
	type StartedRecitationFixtureProxy,
	startRecitationFixtureProxy,
} from "./tests/util/playwright/recitation-fixture-proxy";
import {
	webServerPort,
	webServerUrl,
} from "./tests/util/playwright/server-endpoint";
import { TestType } from "./tests/util/playwright/types";

const PEREK_ID = 829;

/**
 * Android Chrome setup involves real device startup, hydration and recitation
 * preparation. Keep that harness preparation outside the 20s test/hook interaction
 * deadline; Playwright propagates the environment recorded here to workers and
 * invokes the returned cleanup even when a test times out.
 */
export default async function androidOskGlobalSetup(config: FullConfig) {
	const baseTeardown = (await baseGlobalSetup(config)) as unknown;
	const serial = process.env.ANDROID_SERIAL;
	if (!serial) {
		throw new Error(
			"Set ANDROID_SERIAL to the online Android emulator/device serial before running test:android-osk",
		);
	}
	const adb = createAndroidAdb({
		serial,
		executable: process.env.ANDROID_ADB ?? "adb",
	});
	const targetPort = webServerPort(TestType.ANDROID_OSK);
	let fixtureProxy: StartedRecitationFixtureProxy | undefined;
	let reverseArg: string | undefined;
	let forwardArg: string | undefined;
	let cdpPort: number | undefined;
	let reverseInstalled = false;
	let forwardInstalled = false;

	const cleanupHarness = async () => {
		try {
			if (cdpPort !== undefined) {
				await closeAndroidChromePages(cdpPort);
				cdpPort = undefined;
			}
		} finally {
			try {
				if (forwardInstalled && forwardArg) {
					await adb.run("forward", "--remove", forwardArg);
					forwardInstalled = false;
				}
			} finally {
				try {
					if (reverseInstalled && reverseArg) {
						await adb.run("reverse", "--remove", reverseArg);
						reverseInstalled = false;
					}
				} finally {
					if (fixtureProxy) {
						await fixtureProxy.close();
						fixtureProxy = undefined;
					}
				}
			}
		}
	};

	try {
		// Exercise the production routes once before device interaction so first-hit
		// server work is not mistaken for Android browser or hydration cost.
		for (const path of ["/search?type=perek", `/929/${PEREK_ID}?book`]) {
			const response = await fetch(`${webServerUrl(targetPort)}${path}`);
			if (!response.ok) {
				throw new Error(
					`Android OSK route warmup failed for ${path}: ${response.status}`,
				);
			}
			await response.arrayBuffer();
		}
		fixtureProxy = await startRecitationFixtureProxy({
			targetOrigin: webServerUrl(targetPort),
			perekId: PEREK_ID,
		});
		reverseArg = `tcp:${fixtureProxy.port}`;
		await adb.run("reverse", reverseArg, reverseArg);
		reverseInstalled = true;
		// Sequential setup keeps ownership exact: once the forward exists it is
		// recorded before any subsequent device-metadata failure can bypass cleanup.
		const chrome = await prepareAndroidChromeHarness(
			adb,
			fixtureProxy.origin,
			PEREK_ID,
		);
		cdpPort = chrome.cdpPort;
		forwardArg = chrome.forwardArg;
		forwardInstalled = true;
		const device = await adb.deviceDescription();
		process.env.ANDROID_OSK_FIXTURE_ORIGIN = fixtureProxy.origin;
		process.env.ANDROID_OSK_CDP_PORT = String(cdpPort);
		process.env.ANDROID_OSK_DEVICE_JSON = JSON.stringify(device);
	} catch (error) {
		await cleanupHarness();
		throw error;
	}

	return async () => {
		try {
			await cleanupHarness();
		} finally {
			if (typeof baseTeardown === "function") {
				await baseTeardown();
			}
		}
	};
}
