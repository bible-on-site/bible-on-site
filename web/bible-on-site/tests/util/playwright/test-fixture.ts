import {
	type BrowserContext,
	expect,
	type Page,
	test as testBase,
} from "@playwright/test";
import { addCoverageReport } from "monocart-reporter";
import { dumpImpactCoverage } from "../../../../shared/tests-util/e2e-impact";
import { shouldMeasureCov } from "../../../../shared/tests-util/environment.mjs";
import { TABLET_MIN_WIDTH } from "../../../src/hooks/useIsWideEnough";
import { sanitizeCoverage } from "../coverage/sanitize-coverage.mjs";
import { trackTurnVisibilityPageEvidence } from "../turn-visibility-diagnostics";

declare global {
	interface Window {
		collectIstanbulCoverage: (
			coverage?: CoverageData,
			realm?: "browser" | "server",
		) => void;
	}
}

const test = testBase.extend<{
	isWideEnough: boolean;
	skipOnNotWideEnough: undefined;
}>({
	/**
	 * Fixture that returns true if the current viewport is tablet or larger (>= 768px)
	 */
	isWideEnough: async ({ page }, use) => {
		const viewportWidth = page.viewportSize()?.width ?? 0;
		await use(viewportWidth >= TABLET_MIN_WIDTH);
	},

	/**
	 * Fixture that skips the test on mobile viewports.
	 * Usage: include `skipOnNotWideEnough` in your test's destructured params.
	 * The underscore prefix silences unused variable warnings.
	 */
	skipOnNotWideEnough: [
		async ({ page }, use, testInfo) => {
			const viewportWidth = page.viewportSize()?.width ?? 0;
			if (viewportWidth < TABLET_MIN_WIDTH) {
				testInfo.skip(
					true,
					`Test requires tablet+ viewport (${viewportWidth}px < ${TABLET_MIN_WIDTH}px)`,
				);
			}
			await use(undefined);
		},
		{ auto: false },
	],

	context: async ({ context }, use) => {
		context.on("page", trackTurnVisibilityPageEvidence);
		if (shouldMeasureCov) await coverageSetup(context);

		await use(context);

		for (const page of context.pages()) {
			if (shouldMeasureCov) await handlePageCoverage(page);
		}
		return;
	},
});

async function handlePageCoverage(page: Page) {
	// Skip coverage collection for pages that haven't navigated (e.g., skipped tests)
	const url = page.url();
	if (!url || url === "about:blank" || !url.startsWith("http")) {
		return;
	}

	await page.evaluate(async () => {
		const coverage = window.__coverage__;
		window.__coverage__ = {};
		if (coverage && Object.keys(coverage).length > 0) {
			window.collectIstanbulCoverage(coverage);
		}
	});
	// Server counters belong to the shared dev-server process rather than this
	// test. Draining them here cannot produce exact per-test evidence under
	// parallel workers and serializes the whole instrumentation map hundreds of
	// times; playwright-global-teardown-coverage.js drains them once instead.
}

function collectCoverage(coverage: CoverageData, realm: "browser" | "server") {
	sanitizeCoverage(coverage as never); // TODO: fix types / migrate sanitizeCoverage to TS
	if (Object.keys(coverage).length === 0) return;
	// Per-test evidence for the deterministic e2e-impact selector (#2085):
	// the map lands under .coverage/e2e-impact/coverage/.
	dumpImpactCoverage(test.info(), realm, coverage);
	addCoverageReport(coverage, test.info());
}

async function coverageSetup(context: BrowserContext) {
	await context.addInitScript(() =>
		window.addEventListener("beforeunload", () => {
			// Context close also fires beforeunload after the fixture's explicit
			// drain. Move the map out so that close does not serialize the same
			// large instrumentation object a second time.
			const coverage = window.__coverage__;
			window.__coverage__ = {};
			if (coverage && Object.keys(coverage).length > 0) {
				window.collectIstanbulCoverage(coverage);
			}
		}),
	);
	await context.exposeFunction(
		"collectIstanbulCoverage",
		(coverage?: CoverageData, realm: "browser" | "server" = "browser") => {
			if (coverage) collectCoverage(coverage, realm);
		},
	);
}

export { expect, test };
