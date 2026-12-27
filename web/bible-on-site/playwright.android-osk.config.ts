import { defineConfig, type ReporterDescription } from "@playwright/test";
import { getBaseConfig } from "./playwright.base.config";
import {
	type TestConfigWebServer,
	TestType,
} from "./tests/util/playwright/types";

const baseConfig = getBaseConfig(TestType.ANDROID_OSK);

/**
 * Explicit local hardware verification for Android Chrome. This config is not
 * part of CI: it intentionally fails when ANDROID_SERIAL and its platform IME
 * are unavailable rather than silently downgrading to desktop emulation.
 */
export default defineConfig({
	...baseConfig,
	reporter: [...(baseConfig.reporter as ReporterDescription[])],
	webServer: {
		...(baseConfig.webServer as TestConfigWebServer),
		command: "node ./launch-e2e-server.mts",
		env: {
			...(baseConfig.webServer as TestConfigWebServer).env,
			NEXT_PRIVATE_DISABLE_DEV_OVERLAY_UX: "1",
		},
	},
	workers: 1,
	fullyParallel: false,
	retries: 0,
});
