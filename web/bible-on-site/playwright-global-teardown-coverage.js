import { addCoverageReport } from "monocart-reporter";
import { dumpSharedImpactCoverage } from "../shared/tests-util/e2e-impact";
import { sanitizeCoverage } from "./tests/util/coverage/sanitize-coverage";

/**
 * Drains the dev server's `global.__coverage__` once after all workers finish.
 *
 * Browser coverage is exact per context and flows through
 * tests/util/playwright/test-fixture.ts. Server coverage belongs to one shared
 * dev-server process, so per-test drains cannot attribute it honestly under
 * parallel workers and repeat the same large serialization hundreds of times.
 * This single drain preserves the server coverage union for the coverage
 * report and records its file set as shared e2e-impact evidence.
 *
 * The previous implementation pulled V8 coverage over CDP
 * (`CDPClient.getIstanbulCoverage()`). V8->Istanbul conversion uses a
 * different coordinate system than the SWC plugin and only enumerates scripts
 * the dev server happened to compile during the run, so it polluted the report
 * with generated modules and a run-dependent denominator (#2670).
 */
const globalTeardown = async (config) => {
	let coverageData;
	// The configured server URL carries the suite's per-worktree port (#2881).
	const webServerUrl = config.projects?.[0]?.use?.baseURL;
	if (!webServerUrl) {
		console.warn(
			"[coverage] No baseURL configured; server coverage will not be collected.",
		);
		return;
	}
	try {
		// Loopback drain of the dev server's coverage counters — the hardcoded
		// 127.0.0.1 playwright webServer never leaves this machine.
		// nosemgrep: typescript.react.security.react-insecure-request.react-insecure-request
		const res = await fetch(`${webServerUrl}/api/dev/coverage`);
		if (!res.ok) {
			console.warn(
				`[coverage] Server coverage drain returned ${res.status}. ` +
					"Server coverage will not be collected.",
			);
			return;
		}
		coverageData = await res.json();
	} catch {
		// The server is already down or was never started by Playwright
		// (reuseExistingServer may attach to a production server without the
		// dev-only /api/dev/coverage route).
		console.warn(
			`[coverage] Could not reach ${webServerUrl}/api/dev/coverage. ` +
				"Server coverage will not be collected.",
		);
		return;
	}
	if (!coverageData || typeof coverageData !== "object") {
		return;
	}
	sanitizeCoverage(coverageData);
	dumpSharedImpactCoverage("server", coverageData);

	// there is no test info on teardown, just mock one with required config
	const mockTestInfo = {
		config,
	};
	if (Object.keys(coverageData).length > 0) {
		await addCoverageReport(coverageData, mockTestInfo);
	}
};

export default globalTeardown;
