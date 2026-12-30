const { mkdirSync, writeFileSync } = require("node:fs");
const { resolve } = require("node:path");

const BENCHMARK_OUTPUT_DIR = resolve(
	__dirname,
	".playwright-report/perf/bencher",
);
const BENCHMARK_OUTPUT_FILE = resolve(BENCHMARK_OUTPUT_DIR, "benchmark.json");
const PERUSH_READS = "api/tanah/perush-reads";
// Exercise the reader's read-only commentary handler. GET returns 405.
const PERUSH_REQUEST = {
	method: "POST",
	redirect: "error",
	headers: { "Content-Type": "application/json" },
	body: JSON.stringify({ read: "notes", perekId: 1, perushIds: [1] }),
};

// Routes to warm up before exercising a dev server. Every dynamic route
// pattern gets one sequential hit so its static-paths resolution finishes
// before parallel workers start — concurrent first-hits race a non-atomic
// .next/prerender-manifest.json write (vercel/next.js#96259) and surface in
// the browser as "Unexpected end of JSON input" (#2005). The same warmup keeps
// Next's per-route cold compilation outside the unchanged 20s interaction
// deadline; that compile is dev-server harness work, not application behavior.
const WARMUP_ROUTES = [
	"",
	// The home page fetches push capabilities while navigating to the reader.
	// Finish cold API compilation before it can block that browser navigation.
	"api/push/subscription",
	// Search results are loaded by a separate route handler after the page's
	// first interaction. Compile that handler before the search tests submit.
	`api/search?q=${encodeURIComponent("בראשית")}&limit=10&type=perek`,
	PERUSH_READS,
	"929",
	"929/1",
	"929/188",
	"929/250",
	"929/727",
	"929/764",
	// 929/[number]/[slug]
	"929/1/1",
	// 929/authors/[authorParam]
	`929/authors/${encodeURIComponent("הרב לדוגמא שליטא")}`,
	// pedia/[slug]
	`pedia/${encodeURIComponent("יעקב")}`,
	// Search and multi-unit reader navigation compile their own dev bundles.
	"search?type=perek",
	`${encodeURIComponent("מסורה")}/1`,
	`${encodeURIComponent("פרשה")}/${encodeURIComponent("בראשית")}`,
	encodeURIComponent("תיקון-קוראים"),
	`${encodeURIComponent("תיקון-קוראים")}/${encodeURIComponent("נח")}`,
	// The moadim detail's first dev-server hit resolves generateStaticParams
	// and reads the catalogue before rendering. Resolve both before parallel
	// workers instead of letting that first hit queue behind their work.
	encodeURIComponent("מועדים"),
	`${encodeURIComponent("מועדים")}/${encodeURIComponent("פסח")}`,
	// The fullscreen FlipBook debug surface compiles its own heavy route. Keep
	// that first hit out of the landmark/header specs' unchanged page budget.
	"dev/sefer/1",
	// [section]
	"tos",
];

/**
 * Warm up the server by making requests to key routes.
 * This keeps dev-server compilation and dynamic-route resolution out of the
 * unchanged per-test interaction budget.
 * @param {string | undefined} baseURL configured server URL (per-worktree port)
 * @param {string | undefined} webServerCommand resolved server command
 */
async function warmUpServer(baseURL, webServerCommand) {
	// Production standalone suites warm or measure their routes deliberately.
	// Only dev-server runs pay Next's per-route cold compilation in tests.
	if (webServerCommand?.includes("--standalone")) {
		return;
	}
	if (!baseURL) {
		console.warn("[global-setup] No baseURL configured, skipping warmup");
		return;
	}

	// webServerUrl fixes the host. Only the isolated checkout port varies.
	const configured = new URL(baseURL);
	const server = new URL("http://127.0.0.1/");
	server.port = configured.port;
	if (configured.origin !== server.origin) {
		throw new Error("Expected the local Playwright dev server");
	}
	console.log("[global-setup] Warming up dev-server routes...");

	// Wait for server to be ready
	const maxRetries = 30;
	const retryDelay = 1000;

	for (let i = 0; i < maxRetries; i++) {
		try {
			const response = await fetch(server, { redirect: "manual" });
			if (response.ok) {
				break;
			}
		} catch {
			// Server not ready yet
		}
		if (i === maxRetries - 1) {
			console.warn(
				"[global-setup] Server did not become ready for warmup, skipping",
			);
			return;
		}
		await new Promise((resolve) => setTimeout(resolve, retryDelay));
	}

	// Warm up each route sequentially to avoid overwhelming the dev server
	for (const route of WARMUP_ROUTES) {
		try {
			// The /929 GET intentionally redirects to today's chapter.
			const response = await fetch(
				new URL(route, server),
				route === PERUSH_READS ? PERUSH_REQUEST : undefined,
			);
			if (response.ok) {
				// Consume the response body to ensure full page generation
				await response.text();
				console.log(`[global-setup] Warmed up ${route || "/"}`);
			} else {
				console.warn(
					`[global-setup] Warmup request to ${route || "/"} returned ${response.status}`,
				);
			}
		} catch (err) {
			console.warn(
				`[global-setup] Failed to warm up ${route || "/"}:`,
				err.message,
			);
		}
	}

	console.log("[global-setup] Server warmup complete");
}

/** @param {import('@playwright/test').FullConfig} config */
module.exports = async function globalSetup(config) {
	// Clear benchmark file for fresh perf test run (Bencher Metric Format uses object)
	mkdirSync(BENCHMARK_OUTPUT_DIR, { recursive: true });
	writeFileSync(BENCHMARK_OUTPUT_FILE, "{}", "utf8");

	// Warm dev-server routes outside the measured interaction budget
	await warmUpServer(
		config.projects?.[0]?.use?.baseURL,
		config.webServer?.command,
	);
};
