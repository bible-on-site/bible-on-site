import { fileURLToPath, URL } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
	resolve: { alias: { "~": fileURLToPath(new URL("./src", import.meta.url)) } },
	test: {
		environment: "node",
		include: [
			// Every native-MySQL integration suite must run here, not only the
			// contribution tests: this is the single coverage-collecting run
			// whose report the merge requires at .coverage/mysql — suites left
			// in vitest.mysql.config.ts alone exercise their server modules
			// without ever measuring them.
			"tests/integration/archive-mysql.test.ts",
			"tests/integration/whatsapp-mysql.test.ts",
			"tests/integration/bulletin-approval-mysql.test.ts",
			"tests/integration/bulletin-rollout-mysql.test.ts",
			"tests/integration/bulletin-engagement-mysql.test.ts",
			"tests/integration/join-links-mysql.test.ts",
			"tests/integration/external-references-mysql.test.ts",
			"tests/integration/contributions-mysql.test.ts",
			"tests/integration/contribution-article-links-mysql.test.ts",
		],
		fileParallelism: false,
		coverage: {
			provider: "v8",
			include: [
				"src/**/*.{ts,tsx}",
				// Match the unit coverage universe for the shared TypeScript
				// counting contract owned by the admin flag.
				"../shared/reading-metrics/**/*.ts",
			],
			// The shared contract lives outside the admin project root.
			allowExternal: true,
			exclude: [
				"src/routeTree.gen.ts",
				"src/test/**",
				"**/*.d.ts",
				"**/*.test.ts",
			],
			reporter: ["text-summary", "json", "lcov"],
			reportsDirectory: "./.coverage/mysql",
		},
	},
});
