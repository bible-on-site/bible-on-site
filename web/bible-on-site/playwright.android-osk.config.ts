import { defineConfig, type ReporterDescription } from "@playwright/test";
import { getBaseConfig } from "./playwright.base.config";
import { webServerPort } from "./tests/util/playwright/server-endpoint";
import {
	type TestConfigWebServer,
	TestType,
} from "./tests/util/playwright/types";

const baseConfig = getBaseConfig(TestType.ANDROID_OSK);
const port = webServerPort(TestType.ANDROID_OSK);

/**
 * Explicit local hardware verification for Android Chrome. This config is not
 * part of CI: it intentionally fails when ANDROID_SERIAL and its platform IME
 * are unavailable rather than silently downgrading to desktop emulation.
 */
export default defineConfig({
	...baseConfig,
	globalSetup: "./playwright-android-osk-global-setup.ts",
	reporter: [...(baseConfig.reporter as ReporterDescription[])],
	webServer: {
		...(baseConfig.webServer as TestConfigWebServer),
		// Hardware evidence should reflect the shipped React/reader artifact, not
		// Next's development hydration and HMR channel. Requires `bun run build`.
		command: "node ./launch-e2e-server.mts --standalone",
		env: {
			...(baseConfig.webServer as TestConfigWebServer).env,
			PORT: String(port),
			HOSTNAME: "127.0.0.1",
		},
	},
	workers: 1,
	fullyParallel: false,
	retries: 0,
});
