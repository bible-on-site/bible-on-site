import { defineConfig } from "@playwright/test";
import standard from "./playwright.config";
import { contributionReviewerDatabase } from "./tests/util/contribution-reviewer-fixture";

// The ordinary E2E run already populated this disposable database. Reuse its
// port after that run exits, with a fresh development server for the reviewer.
contributionReviewerDatabase();
process.env.TANAHPEDIA_DEV_ACTOR = "doradsoft";

export default defineConfig({
	...standard,
	grep: /(?:reviews canonical word contexts and dismisses only a selected place occurrence|reviews and repairs a Tanahpedia link in an edited article)$/,
	testMatch: "**/contributions.test.ts",
	reporter: [
		["line"],
		["html", { outputFolder: ".playwright-report/reviewer", open: "never" }],
	],
	outputDir: ".playwright-results/reviewer",
	webServer: {
		command: "bun run dev:app",
		url: standard.use?.baseURL,
		reuseExistingServer: false,
	},
});
