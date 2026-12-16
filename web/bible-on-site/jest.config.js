import nextJest from "next/jest.js";
import { isCI, shouldMeasureCov } from "../shared/tests-util/environment.mjs";
import { covIgnoreList, monocartAllFilter } from "./.covignore.mjs";

// SWC configuration with coverage instrumentation plugin
// Uses the same plugin as Next.js to ensure consistent branch line mappings
const swcCoverageConfig = [
	"@swc/jest",
	{
		jsc: {
			parser: {
				syntax: "typescript",
				tsx: true,
			},
			transform: {
				react: {
					runtime: "automatic",
				},
			},
			experimental: {
				plugins: [
					[
						"swc-plugin-coverage-instrument",
						{ unstableExclude: covIgnoreList },
					],
				],
			},
		},
	},
];

function jestMaxWorkers() {
	if (shouldMeasureCov && isCI) {
		return 2;
	}
	// Local Windows runs otherwise oversubscribe strict timer-sensitive jsdom tests.
	if (!isCI) {
		return 2;
	}
	return undefined;
}

const maxWorkers = jestMaxWorkers();

// TODO: transform into TS
/** @type {import('jest').Config} */
const config = {
	clearMocks: true,

	// When using SWC coverage instrumentation, we don't use Jest's built-in coverage
	// The coverage is collected via the SWC plugin and processed by our custom reporter
	collectCoverage: false,

	// Coverage suites write isolated shard files, so coverage measurement can use
	// worker parallelism without write races. CI overlaps this track with the
	// browser suite on a 4-vCPU runner; two workers leave scheduling headroom for
	// the dev-server compile and browser critical path while remaining parallel.
	...(maxWorkers === undefined ? {} : { maxWorkers }),
	setupFiles: ["./jest.setup.js"],
	// Use setupFilesAfterEnv for jest-dom matchers and to collect coverage after tests complete
	setupFilesAfterEnv: [
		"./jest-dom.setup.js",
		...(shouldMeasureCov ? ["./jest.coverage-setup.js"] : []),
	],
	preset: "ts-jest",
	// Path aliases from tsconfig.json - needed for test files to resolve @/ imports
	moduleNameMapper: {
		"^@/(.*)$": "<rootDir>/src/$1",
	},
	reporters: [
		isCI ? ["github-actions", { silent: false }] : "default",
		...(isCI
			? [
					[
						"jest-junit",
						{ outputDirectory: ".jest-report", outputName: "unit-results.xml" },
					],
				]
			: []),
		...(shouldMeasureCov
			? [
					[
						"./tests/util/jest/coverage",
						{
							name: "Jest Monocart Coverage Report",
							all: {
								dir: ["./src"],
								filter: monocartAllFilter,
							},
							outputDir: "./.coverage/unit",
							reports: ["lcovonly"],
						},
					],
				]
			: []),
	],
	testEnvironment: "jsdom",
	testMatch: ["**/tests/(unit|integration)/**/*.test.ts?(x)"],
	// Avoid haste collision between root package.json and .next/standalone/package.json
	modulePathIgnorePatterns: ["[\\\\/]\\.next[\\\\/]"],
	// Use SWC with coverage plugin when measuring coverage, otherwise use ts-jest
	transform: shouldMeasureCov
		? { "^.+\\.(t|j)sx?$": swcCoverageConfig }
		: { "^.+\\.tsx?$": "ts-jest" },
	extensionsToTreatAsEsm: [".ts", ".json"],
};

// work around https://github.com/vercel/next.js/issues/35634
async function nextJestConfigPromise() {
	const createNextJestConfig = nextJest({
		// path to Next.js app to load next.config.js and .env files into test environment
		dir: "./",
	});
	const nextJestConfig = await createNextJestConfig(config)();
	// This cannot be set directly in the jest config because it is overridden by next/jest.
	nextJestConfig.transformIgnorePatterns = [
		// ESM modules that need to be transformed for Jest's CommonJS runtime.
		// bun installs flat via `linker = "hoisted"` (bunfig.toml), so the
		// node_modules layout matches npm's — no store indirection to unwrap.
		// The @exodus/@asamuzakjp/@bramus/@csstools scopes and
		// css-tree/entities/lru-cache/parse5/parse5-parser-stream/tough-cookie
		// are jsdom's ESM-only dependency subtree; jsdom 31 adds bcp-47 and
		// bcp-47-match (CSS :lang() support) with their is-* transitive deps.
		"/node_modules/(?!(?:gematry|html-react-parser|html-dom-parser|htmlparser2|dom-serializer|domelementtype|domhandler|domutils|temporal-polyfill|temporal-utils|sunrise-sunset-js|@exodus|@asamuzakjp|@bramus|@csstools|bcp-47|bcp-47-match|character-entities|css-tree|entities|is-alphabetical|is-alphanumerical|is-decimal|lru-cache|parse5|parse5-parser-stream|tough-cookie)/)",
	];

	return nextJestConfig;
}

export default nextJestConfigPromise;
