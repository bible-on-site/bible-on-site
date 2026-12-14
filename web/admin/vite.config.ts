import { copyFileSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { fileURLToPath, URL } from "node:url";
import tailwindcss from "@tailwindcss/vite";
import { tanstackStart } from "@tanstack/react-start/plugin/vite";
import viteReact from "@vitejs/plugin-react";
import { createInstrumenter } from "istanbul-lib-instrument";
import { nitro } from "nitro/vite";
import type { LoggingFunction, RollupLog } from "rolldown";

import type { Plugin } from "vite";
import istanbul from "vite-plugin-istanbul";
import { defineConfig } from "vitest/config";

const measureCoverage = process.env.MEASURE_COV === "1";

// Canonical shared branding (#3708): public/ brand assets are staged copies,
// not tracked files. Nitro serves public/ at the site root, so every URL
// stays exactly what the app has always served.
const brandingRoot = fileURLToPath(
	new URL("../shared/branding/", import.meta.url),
);
const adminRoot = fileURLToPath(new URL(".", import.meta.url));
for (const [source, destination] of [
	["fonts/AlHeperekUI-Regular.woff2", "public/fonts/AlHeperekUI-Regular.woff2"],
	[
		"fonts/AlHeperekUI-SemiBold.woff2",
		"public/fonts/AlHeperekUI-SemiBold.woff2",
	],
	["fonts/AlHeperekUI-Bold.woff2", "public/fonts/AlHeperekUI-Bold.woff2"],
	["fonts/AlHeperek-license.txt", "public/fonts/AlHeperek-license.txt"],
	["derived/favicon.ico", "public/favicon.ico"],
] as const) {
	const target = `${adminRoot}${destination}`;
	mkdirSync(dirname(target), { recursive: true });
	copyFileSync(`${brandingRoot}${source}`, target);
}

// vite-plugin-istanbul only instruments the client transform (it returns early
// on `options.ssr`), so SSR modules need a matching instrumenter writing to the
// server realm's globalThis.__coverage__ — drained by /api/dev/coverage.
function ssrIstanbulPlugin(): Plugin {
	const srcRoot = fileURLToPath(new URL("./src/", import.meta.url)).replace(
		/\\/g,
		"/",
	);
	const instrumenter = createInstrumenter({
		esModules: true,
		produceSourceMap: true,
		autoWrap: true,
	});
	return {
		name: "admin-ssr-istanbul",
		apply: "serve",
		enforce: "post",
		transform(code, id, options) {
			if (!options?.ssr) return;
			const filename = id.split("?")[0].replace(/\\/g, "/");
			if (
				!filename.startsWith(srcRoot) ||
				filename.includes("routeTree.gen") ||
				filename.includes(".test.") ||
				filename.includes("/test/")
			) {
				return;
			}
			// istanbul's RawSourceMap and rolldown's SourceMap disagree on the
			// `version` field type (string vs number) — cast across both sides.
			return {
				code: instrumenter.instrumentSync(
					code,
					filename,
					this.getCombinedSourcemap() as never,
				),
				map: instrumenter.lastSourceMap() as never,
			};
		},
	};
}

// Coverage counts authored code only; TanStack split/HMR hooks map onto authored non-statements, causing false Codecov partials.
function coverageIgnoreTsrHmrPlugin(): Plugin {
	const srcRoot = fileURLToPath(new URL("./src/", import.meta.url)).replace(
		/\\/g,
		"/",
	);
	return {
		name: "admin-coverage-ignore-tsr-hmr",
		enforce: "post",
		apply: "serve",
		transform(code, id, options) {
			const normalizedId = id.split("?")[0].replace(/\\/g, "/");
			if (
				options?.ssr ||
				!normalizedId.startsWith(`${srcRoot}routes/`) ||
				!/\.[cm]?[jt]sx?$/.test(normalizedId) ||
				!code.includes("import.meta.hot")
			) {
				return;
			}

			let matches = 0;
			const newCode = code.replace(
				/^(const hot = import\.meta\.hot;|if \(hot && |if \(import\.meta\.hot\)|export function TSRFastRefreshAnchor\()/gm,
				(statement) => {
					matches += 1;
					return `/* istanbul ignore next */ ${statement}`;
				},
			);
			if (!matches) {
				throw new Error(
					`Expected TanStack route HMR statements in ${id}, but none matched.`,
				);
			}

			return { code: newCode, map: null };
		},
	};
}

function handleRollupWarning(warning: RollupLog, warn: LoggingFunction) {
	const sourceIds = [warning.id, ...(warning.ids ?? [])];
	const isTanStackDependency =
		sourceIds.some((id) =>
			id?.replace(/\\/g, "/").includes("/node_modules/@tanstack/"),
		) || warning.message.includes('in "node_modules/@tanstack/');
	const isKnownDirective =
		warning.code === "MODULE_LEVEL_DIRECTIVE" &&
		warning.message.includes('"use client"');
	const isKnownUnusedImport = warning.code === "UNUSED_EXTERNAL_IMPORT";
	const isNitroEmptyLibraryChunk =
		warning.code === "EMPTY_BUNDLE" &&
		warning.message.startsWith('Generated an empty chunk: "_libs/');

	if (
		(isTanStackDependency && (isKnownDirective || isKnownUnusedImport)) ||
		isNitroEmptyLibraryChunk
	) {
		return;
	}

	warn(warning);
}

export default defineConfig({
	build: {
		rollupOptions: {
			onwarn: handleRollupWarning,
		},
	},
	resolve: {
		alias: {
			"~": fileURLToPath(new URL("./src", import.meta.url)),
		},
	},
	server: {
		port: 3101,
		// Generated HTML reports must not reload an open editor or trigger
		// hundreds of redundant refreshes while a local coverage run finishes.
		watch: {
			ignored: [
				"**/.coverage/**",
				"**/.playwright-results/**",
				"**/.playwright-report/**",
				"**/.output/**",
			],
		},
		...(measureCoverage ? { hmr: false } : {}),
	},
	plugins: [
		tailwindcss(),
		tanstackStart(
			measureCoverage
				? { router: { codeSplittingOptions: { defaultBehavior: [] } } }
				: undefined,
		),
		nitro({
			plugins: [
				fileURLToPath(
					new URL("./src/server/bulletin-worker-plugin.ts", import.meta.url),
				),
			],
			// Nitro serves existing files before this fallback for missing build assets.
			routes: {
				"/assets/**": fileURLToPath(
					new URL(
						"./src/server/missing-build-asset.server.ts",
						import.meta.url,
					),
				),
			},
			rollupConfig: { onwarn: handleRollupWarning },
		}),
		viteReact(),
		// Instrument app modules for e2e coverage — both the client bundle and
		// Nitro SSR modules set globalThis.__coverage__ in their realm.
		...(measureCoverage
			? [
					coverageIgnoreTsrHmrPlugin(),
					istanbul({
						include: "src/**/*.{ts,tsx,js,jsx}",
						extension: [".ts", ".tsx", ".js", ".jsx"],
						exclude: [
							"src/routeTree.gen.ts",
							"src/**/*.test.{ts,tsx}",
							"src/test/**",
						],
						requireEnv: false,
					}),
					ssrIstanbulPlugin(),
				]
			: []),
	],
	test: {
		environment: "jsdom",
		globals: true,
		setupFiles: ["./src/test/setup.ts"],
		coverage: {
			provider: "v8",
			reportsDirectory: ".coverage/unit",
			reporter: ["text", "lcov", "html"],
			include: ["src/**/*.{ts,tsx}"],
			exclude: [
				"src/routeTree.gen.ts",
				"src/test/**",
				"**/*.d.ts",
				"**/*.test.ts",
			],
		},
	},
});
