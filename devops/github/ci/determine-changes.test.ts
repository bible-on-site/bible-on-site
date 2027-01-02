import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
	mkdirSync,
	mkdtempSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { type TestContext, describe, test } from "node:test";
import { fileURLToPath } from "node:url";
import {
	MODULES,
	type ModuleKey,
	applyReleaseRecovery,
	baseRevision,
	codeqlLanguages,
	detectChanges,
	detectFlowChanges,
	isAppAndroidCiChange,
	isDataDeployChange,
	internallyChangedModuleEntries,
	internallyChangedWorkflowJobs,
	isDataDeployCiChange,
	isSchemaOnlyDataChange,
	listChangedFiles,
	workflowJobModuleOwner,
	main,
} from "./determine-changes.ts";
import {
	DOCSTRING_PYTHON,
	PUBLISH_SOURCE_PATH,
	isPublishDocstringOnlyChange,
} from "./publish-docstring.mts";

const changed = (files: string[], ...keys: ModuleKey[]) =>
	keys.map((key) => detectChanges(files)[key]);

const niqqudReading = "web/shared/niqqud/reading.json";
const taamimMapping = "web/shared/taamim/aseret-hadibrot.json";

describe("detectFlowChanges", () => {
	const iosPackage = "app_ios_package_ci_changed";
	const windowsPackage = "app_windows_package_ci_changed";
	const iosE2E = "app_ios_e2e_ci_changed";
	const androidE2E = "app_android_e2e_ci_changed";
	const audio = "app_ios_audio_ci_changed";
	const backups = "database_backups_ci_changed";
	const transcription = "transcription_ci_changed";
	const sharedApp = [iosPackage, windowsPackage, iosE2E, androidE2E];
	const scenarios: [string[], string[]][] = [
		[[], []],
		[["app/BibleOnSite/Platforms/Windows/App.xaml.cs"], [windowsPackage]],
		[["app/BibleOnSite.Tests.E2E/MainWindowTests.cs"], [windowsPackage]],
		[["app/BibleOnSite/Platforms/Android/MainActivity.cs"], [androidE2E]],
		[
			[
				"app/BibleOnSite/Platforms/Android/MainActivity.cs",
				"data/sefaria/pipelines/perushim-view/src/main.rs",
			],
			sharedApp,
		],
		[["data/sefaria/pipelines/perushim-view/src/main.rs"], []],
		[["data/reading-metrics/src/lib.rs"], []],
		[["app/BibleOnSite.DeviceTests/Tests/DeviceTests.cs"], [androidE2E]],
		[["app/mobile-e2e/android-install.test.mjs"], [androidE2E]],
		[["app/mobile-e2e/configure-avd-display.mjs"], [androidE2E]],
		[["devops/github/ci/android-sdk-install.mjs"], [androidE2E]],
		[["devops/github/ci/audit-android-aab-size.test.mjs"], [androidE2E]],
		[
			["app/BibleOnSite/Platforms/Android/AssetPacks/perushim_notes/.gitkeep"],
			[windowsPackage, iosE2E, androidE2E],
		],
		[["app/BibleOnSite/Platforms/iOS/AppDelegate.cs"], [iosPackage, iosE2E]],
		[["app/mobile-e2e/boot-ios.mjs"], [iosE2E]],
		[["app/mobile-e2e/prepare-wda.mjs"], [iosE2E, androidE2E]],
		[["app/mobile-e2e/android-install.mjs"], [iosE2E, androidE2E]],
		[
			["app/extensions/AssetPackDownloader/AssetPackDownloader/DownloaderExtension.swift"],
			[iosPackage, iosE2E],
		],
		[["app/BibleOnSite.Tests/Services/RecitationServiceTests.cs"], []],
		[
			["app/BibleOnSite.Tests.MobileE2E/Configuration/ConfigurationTests.cs"],
			[iosE2E, androidE2E],
		],
		[["app/BibleOnSite/Pages/PerekPage.xaml"], sharedApp],
		[["app/mobile-e2e/run.mjs"], [iosE2E, androidE2E]],
		[["data/recitation/recitation.sqlite"], sharedApp],
		[["web/shared/branding/icon.svg"], sharedApp],
		[[taamimMapping], sharedApp],
		[[niqqudReading], sharedApp],
		[["global.json"], sharedApp],
		[[".github/workflows/app-package.yml"], sharedApp],
		[[".github/workflows/app-mobile-e2e.yml"], sharedApp],
		[[".github/workflows/app-mobile-e2e-runner.yml"], sharedApp],
		[["devops/github/ci/dotnet-toolchain.mjs"], sharedApp],
		[["app/BibleOnSite/Resources/Raw/recitation-audio.html"], [...sharedApp, audio]],
		[["app/devops/recitation-decoder/bun.lock"], [...sharedApp, audio]],
		[["app/BibleOnSite.Tests/Fixtures/esther-10.mp3"], [audio]],
		[["data/recitation/fixtures/seek.ogg"], [audio]],
		[["web/bible-on-site/playwright.recitation.config.ts"], [audio]],
		[["web/bible-on-site/package.json"], [audio]],
		[["app-android/app/build.gradle.kts"], []],
		[[".github/workflows/ci-app-android.yml"], []],
		[["app-ios/BibleOnSite/App.swift"], []],
		[["web/bible-on-site/src/app/page.tsx"], []],
		[["web/api/src/main.rs"], []],
		[["web/admin/src/routes/index.tsx"], []],
		[["web/bulletin/src/main.rs"], []],
		[["data/mysql/tanah_structure.sql"], []],
		[["docs/practices/testing.md", "app/docs/evidence/review.md"], []],
		[["devops/backups/restore.py"], [backups]],
		[["docs/aws/cloudformation/db-backups.yaml"], [backups]],
		[[".github/workflows/ci-db-backup.yml"], [backups]],
		[[".github/workflows/db-backup.yml"], [backups]],
		[["devops/transcription/compare.py"], [transcription]],
		[[".github/workflows/ci-transcription.yml"], [transcription]],
		[["devops/backups-old/restore.py", "devops/transcription-notes.md"], []],
		[[".github/workflows/ci.yml"], [...sharedApp, audio, backups, transcription]],
		[["devops/github/ci/determine-changes.ts"], [...sharedApp, audio, backups, transcription]],
		[
			["app/BibleOnSite/Platforms/iOS/AppDelegate.cs", "app/BibleOnSite/Platforms/Android/MainActivity.cs", "devops/backups/restore.py"],
			[iosPackage, iosE2E, androidE2E, backups],
		],
	];
	for (const [files, expected] of scenarios) {
		test(`selects only the affected flows for ${files.join(", ") || "an empty diff"}`, () => {
			const selected = Object.entries(detectFlowChanges(files))
				.filter(([, value]) => value)
				.map(([name]) => name);
			assert.deepEqual(selected, expected);
		});
	}
});

describe("explicit service release recovery selection", () => {
	test("harness and recovery tooling fixes validate normal master without a store release or version bump", () => {
		const changes = detectChanges([
			"app/BibleOnSite.Tests.MobileE2E/Platforms/MobilePlatformAdapter.cs",
			"app/BibleOnSite.Tests.MobileE2E/Configuration/ConfigurationTests.cs",
			".github/workflows/ci.yml",
			".github/workflows/shared-release.yml",
			"devops/github/ci/determine-changes.ts",
			"devops/github/release/recovery-request.mjs",
		]);
		for (const [key, flags] of Object.entries(changes)) {
			assert.equal(flags.module_changed, false, key);
			assert.equal(flags.ci_changed, true, key);
		}
	});
	test("none leaves every ordinary push/PR/dispatch flag unchanged", () => {
		const source = detectChanges([
			"web/api/src/main.rs",
			"app/mobile-e2e/run.mjs",
		]);
		assert.deepEqual(applyReleaseRecovery(source, []), source);
	});
	for (const modules of [["admin"], ["bulletin"], ["admin", "bulletin"]]) {
		test(`forces only selected ${modules.join("+")} normal module and check flags`, () => {
			const original = detectChanges([]);
			const recovery = applyReleaseRecovery(original, modules);
			for (const [key, flags] of Object.entries(recovery))
				assert.deepEqual(
					flags,
					{
						module_changed: modules.includes(key),
						ci_changed: modules.includes(key),
					},
					key,
				);
			assert.deepEqual(original, detectChanges([]));
		});
	}
	test("keeps independently required checks while refusing every other recovery target", () => {
		const original = detectChanges(["web/api/src/main.rs"]);
		assert.deepEqual(
			applyReleaseRecovery(original, ["admin"]).api,
			original.api,
		);
		for (const modules of [
			["website"],
			["app"],
			["api"],
			["data"],
			["admin", "admin"],
			["admin", "website"],
		])
			assert.throws(() => applyReleaseRecovery(original, modules));
	});
	test("recovery helper changes require only the two consuming services without releasing", () => {
		for (const file of [
			"devops/github/release/recovery-request.mjs",
			"devops/github/release/recovery-request.test.mjs",
		]) {
			for (const [key, flags] of Object.entries(detectChanges([file])))
				assert.deepEqual(
					flags,
					{
						module_changed: false,
						ci_changed: key === "admin" || key === "bulletin",
					},
					key,
				);
		}
	});
});

describe("detectChanges", () => {
	test("exact app-ios shared CI edits do not select unrelated modules", () => {
		const files = [
			".github/workflows/ci.yml",
			"devops/github/ci/determine-changes.ts",
			"app-ios/TanahDaily929/ContentView.swift",
		];
		const scopes = new Map([
			[".github/workflows/ci.yml", ["app_ios_swift"]],
			["devops/github/ci/determine-changes.ts", ["app_ios_swift"]],
		] as const);
		const changes = detectChanges(files, scopes);
		assert.deepEqual(changes.app_ios_swift, {
			module_changed: false,
			ci_changed: true,
		});
		for (const key of ["website", "api", "app", "admin", "bulletin", "data"] as const)
			assert.deepEqual(
				changes[key],
				{ module_changed: false, ci_changed: false },
				key,
			);
	});

	test("merge-queue orchestration scopes select only queue-only Perushim validation", () => {
		const files = [
			".github/workflows/ci.yml",
			"devops/github/ci/determine-changes.ts",
			"app-ios/TanahDaily929/ContentView.swift",
		];
		const scopes = new Map([
			[".github/workflows/ci.yml", ["perushim_pipeline"]],
			["devops/github/ci/determine-changes.ts", ["perushim_pipeline"]],
		] as const);
		const changes = detectChanges(files, scopes);
		assert.deepEqual(changes.app_ios_swift, {
			module_changed: false,
			ci_changed: true,
		});
		assert.deepEqual(changes.perushim_pipeline, {
			module_changed: false,
			ci_changed: true,
		});
		for (const key of ["website", "api", "app", "admin", "bulletin", "data"] as const)
			assert.deepEqual(
				changes[key],
				{ module_changed: false, ci_changed: false },
				key,
			);
	});

	test("workflow job module ownership follows determine-changes output gates", () => {
		const source = [
			"jobs:",
			"  app_ios_swift_ci:",
			"    if: ${{ needs.determine_changes.outputs.app_ios_swift_ci_changed == 'true' }}",
			"    steps: []",
			"  app_mobile_e2e:",
			"    if: ${{ needs.determine_changes.outputs.app_module_changed == 'true' || needs.determine_changes.outputs.app_ci_changed == 'true' }}",
			"    steps: []",
			"  cross_module_ci:",
			"    if: ${{ needs.determine_changes.outputs.app_module_changed == 'true' || needs.determine_changes.outputs.website_module_changed == 'true' }}",
			"    steps: []",
			"",
		].join("\n");
		assert.equal(
			workflowJobModuleOwner(source, "app_ios_swift_ci"),
			"app_ios_swift",
		);
		assert.equal(workflowJobModuleOwner(source, "app_mobile_e2e"), "app");
		assert.equal(workflowJobModuleOwner(source, "cross_module_ci"), undefined);
	});

	test("unscoped shared CI edits keep their conservative module-wide routing", () => {
		const changes = detectChanges([
			".github/workflows/ci.yml",
			"devops/github/ci/determine-changes.ts",
		]);
		for (const [key, flags] of Object.entries(changes))
			assert.equal(flags.ci_changed, true, key);
	});

	test("workflow job attribution recognizes only edits inside one job block", () => {
		const base = [
			"jobs:",
			"  app_ios_swift_ci:",
			"    steps:",
			"      - run: old",
			"  cross_module_ci:",
			"    steps:",
			"      - run: unchanged",
			"",
		].join("\n");
		const internal = base.replace("- run: old", "- run: new");
		assert.deepEqual(
			[...(internallyChangedWorkflowJobs(base, internal) ?? [])],
			["app_ios_swift_ci"],
		);
		const shared = internal.replace("jobs:", "jobs: # shared");
		assert.equal(internallyChangedWorkflowJobs(base, shared), null);
		const reordered = `${internal}  added_job:\n    steps: []\n`;
		assert.equal(internallyChangedWorkflowJobs(base, reordered), null);
	});

	test("module entry attribution recognizes only edits inside one module block", () => {
		const base = [
			"export const MODULES = {",
			"\tapp: {",
			"\t\tdirectory: \"app\",",
			"\t},",
			"\tapp_ios_swift: {",
			"\t\tdirectory: \"app-ios\",",
			"\t},",
			"} satisfies Record<string, ModuleRule>;",
			"",
		].join("\n");
		const internal = base.replace(
			'\t\tdirectory: \"app-ios\",',
			'\t\tdirectory: \"app-ios\",\n\t\tciPaths: [],',
		);
		assert.deepEqual(
			[...(internallyChangedModuleEntries(base, internal) ?? [])],
			["app_ios_swift"],
		);
		const shared = internal.replace(
			"export const MODULES",
			"// shared helper change\nexport const MODULES",
		);
		assert.equal(internallyChangedModuleEntries(base, shared), null);
	});

	test("local transcription tooling cannot select a service or data deployment", () => {
		const files = [
			"devops/transcription/pipeline.py",
			"devops/transcription/sources.py",
			"devops/transcription/model.py",
			"devops/transcription/test_pipeline.py",
			".github/workflows/ci-transcription.yml",
		];
		for (const flags of Object.values(detectChanges(files)))
			assert.deepEqual(flags, { module_changed: false, ci_changed: false });
		assert.equal(isDataDeployChange(files), false);
		assert.equal(isSchemaOnlyDataChange(files), false);
	});

	test("native Kotlin scaffold validation stays independent of the MAUI app module", () => {
		for (const file of [
			"app-android/app/src/main/java/com/tanah/daily929/dev/MainActivity.kt",
			".github/workflows/ci-app-android.yml",
		]) {
			assert.equal(isAppAndroidCiChange([file]), true, file);
			for (const [key, flags] of Object.entries(detectChanges([file])))
				assert.deepEqual(
					flags,
					{ module_changed: false, ci_changed: false },
					`${file} must not select ${key}`,
				);
		}
		for (const file of [
			".github/workflows/ci.yml",
			"devops/github/ci/determine-changes.ts",
			"app/devops/verify_android_dex_metadata.py",
		])
			assert.equal(isAppAndroidCiChange([file]), true, file);
		for (const file of [
			".github/actions/setup-js/action.yml",
			"docs/app/android-rewrite.md",
			"app/BibleOnSite/MainPage.xaml",
			"app-androidx/build.gradle.kts",
		])
			assert.equal(isAppAndroidCiChange([file]), false, file);
	});

	test("native SQLite contract fixtures select scaffold validation", () => {
		for (const file of [
			"data/sqlite/tanah_structure.sql",
			"data/sqlite/perushim_catalog_structure.sql",
			"app/BibleOnSite/Resources/Raw/sefaria-dump-5784-sivan-4.tanah_view.sqlite",
			"app/BibleOnSite/Resources/Raw/sefaria-dump-5784-sivan-4.perushim_catalog.sqlite",
		])
			assert.equal(isAppAndroidCiChange([file]), true, file);
		assert.equal(
			isAppAndroidCiChange(["data/sqlite/perushim_notes_structure.sql"]),
			false,
		);
	});

	describe("documentation preserves every migration routing decision", () => {
		for (const migrations of [
			["data/mysql/tanah_daily_bulletin_upgrade.sql"],
			["data/mysql/tanah_daily_bulletin_whatsapp_upgrade.sql"],
			[
				"data/mysql/tanah_daily_bulletin_upgrade.sql",
				"data/mysql/tanah_daily_bulletin_whatsapp_upgrade.sql",
			],
		]) {
			test(migrations.join(" + "), () => {
				const files = ["data/annotations/GOLDEN.md", ...migrations];
				assert.deepEqual(detectChanges(files).data, {
					module_changed: true,
					ci_changed: true,
				});
				assert.equal(
					isSchemaOnlyDataChange(files),
					isSchemaOnlyDataChange(migrations),
				);
				assert.equal(isDataDeployChange(files), false);
			});
		}
	});
	test("the annotation evaluation guide selects data checks without delivery", () => {
		const files = ["data/annotations/GOLDEN.md"];
		const changes = detectChanges(files);
		assert.deepEqual(changes.data, { module_changed: false, ci_changed: true });
		for (const [key, flags] of Object.entries(changes)) {
			if (key !== "data")
				assert.deepEqual(
					flags,
					{ module_changed: false, ci_changed: false },
					key,
				);
		}
		assert.equal(isDataDeployChange(files), false);
		assert.equal(isSchemaOnlyDataChange(files), false);
	});

	test("the guide exception preserves real annotation inputs and exact path boundaries", () => {
		for (const file of [
			"data/annotations/publish.py",
			"data/annotations/golden/metrics-baseline.json",
			"data/annotations/GOLDEN.md.bak",
			"data/annotations/nested/GOLDEN.md",
		]) {
			assert.deepEqual(
				detectChanges([file]).data,
				{ module_changed: true, ci_changed: false },
				file,
			);
			assert.deepEqual(
				detectChanges(["data/annotations/GOLDEN.md", file]).data,
				{ module_changed: true, ci_changed: true },
				file,
			);
		}
	});

	test("the guide does not turn a manual migration into a full data deployment", () => {
		const files = [
			"data/annotations/GOLDEN.md",
			"data/mysql/tanahpedia_alter_mention_decoration.sql",
		];
		assert.deepEqual(detectChanges(files).data, {
			module_changed: true,
			ci_changed: true,
		});
		assert.equal(isSchemaOnlyDataChange(files), true);
		assert.equal(
			isSchemaOnlyDataChange([
				...files,
				"data/mysql/tanah_sefarim_and_perakim_data.sql",
			]),
			false,
		);
	});

	test("native image validation changes select all three services without a release", () => {
		for (const file of [
			".github/workflows/architecture-validation.yml",
			"devops/github/ci/verify-native-image.mjs",
			"devops/github/ci/verify-native-image.test.mjs",
			"devops/github/ci/native-api-fixture.mjs",
			"devops/github/ci/native-api-fixture.test.mjs",
			"devops/github/ci/native-api-fixture.sql",
			"devops/github/ci/native-api-fixture-rows.sql",
			"devops/github/ci/native-admin-fixture.mjs",
			"devops/github/ci/native-admin-fixture.test.mjs",
			"devops/github/ci/native-admin-fixture.sql",
			"devops/github/ci/verify-api-native.mjs",
			"devops/github/ci/verify-api-native.test.mjs",
			"devops/github/ci/verify-website-native.mjs",
		]) {
			const changes = detectChanges([file]);
			for (const [key, flags] of Object.entries(changes)) {
				assert.deepEqual(
					flags,
					{
						module_changed: false,
						ci_changed: ["website", "api", "admin"].includes(key),
					},
					`${file} -> ${key}`,
				);
			}
		}
	});

	test("API publication contracts and dependency changes gate recovery without data delivery", () => {
		for (const file of [
			"devops/github/ci/release-coverage.mjs",
			"devops/github/release/api-image-assets.mjs",
			"devops/github/release/api-image-assets.test.mjs",
			"devops/github/release/check-deployment.mjs",
			"devops/github/release/check-deployment.test.mjs",
			"devops/github/release/release-provenance.mjs",
			"devops/package.json",
			"devops/bun.lock",
		]) {
			const changes = detectChanges([file]);
			assert.deepEqual(
				changes.data,
				{ module_changed: false, ci_changed: true },
				file,
			);
			assert.equal(isDataDeployChange([file]), false, file);
			assert.equal(changes.api.module_changed, false, file);
		}
	});

	test("playback derivatives release both website and native book packages", () => {
		assert.deepEqual(
			changed(
				["web/bible-on-site/src/data/recitation/opus-playback.json"],
				"website",
				"app",
			),
			[
				{ module_changed: true, ci_changed: false },
				{ module_changed: true, ci_changed: false },
			],
		);
	});
	test("benchmark comparison changes check the website without releasing a module", () => {
		const changes = detectChanges(["devops/github/ci/bencher-comparison.mjs"]);
		assert.deepEqual(changes.website, {
			module_changed: false,
			ci_changed: true,
		});
		for (const [key, flags] of Object.entries(changes)) {
			if (key !== "website")
				assert.deepEqual(flags, { module_changed: false, ci_changed: false });
		}
	});

	test("an action-only change checks composite-action consumers without releasing them", () => {
		// Composite actions under .github/actions are consumed by jobs across
		// the release modules — an lcov-image-only PR must still run their
		// consumers. The scaffold lane has no local composite-action dependency,
		// so it must not consume the scarce macOS runner for that unrelated edit.
		const changes = detectChanges([".github/actions/lcov-image/action.yml"]);
		for (const [key, flags] of Object.entries(changes)) {
			assert.deepEqual(
				flags,
				{ module_changed: false, ci_changed: key !== "app_ios_swift" },
				key,
			);
		}
	});

	for (const file of [
		"devops/github/ci/audit-android-aab-size.mjs",
		"devops/github/ci/audit-android-aab-size.test.mjs",
		"devops/github/ci/dotnet-toolchain.mjs",
		"devops/github/ci/dotnet-toolchain.test.mjs",
	]) {
		test(`${file} selects app validation without a release`, () => {
			for (const [key, flags] of Object.entries(detectChanges([file]))) {
				assert.deepEqual(
					flags,
					{ module_changed: false, ci_changed: key === "app" },
					key,
				);
			}
		});
	}

	for (const path of [
		"devops/github/ci/ubuntu-apt-mirrors.mjs",
		"devops/github/ci/ubuntu-apt-mirrors.test.mjs",
	]) {
		test(`${path} selects the package mirror consumers without a release`, () => {
			const consumers = new Set(["website", "app", "admin"]);
			for (const [module, flags] of Object.entries(detectChanges([path]))) {
				assert.deepEqual(
					flags,
					{
						module_changed: false,
						ci_changed: consumers.has(module),
					},
					module,
				);
			}
		});
	}

	test("mobile matrix workflow changes require app checks without a release", () => {
		const changes = detectChanges([".github/workflows/app-mobile-e2e.yml"]);
		assert.deepEqual(changes.app, { module_changed: false, ci_changed: true });
		assert.equal(changes.website.ci_changed, false);
	});

	test("device runner workflow changes require app checks without a release", () => {
		// #2373: the runner owns emulator/install logic and the Release startup
		// smoke leg — a runner-only edit must not skip the checks it hosts.
		const changes = detectChanges([
			".github/workflows/app-mobile-e2e-runner.yml",
		]);
		assert.deepEqual(changes.app, { module_changed: false, ci_changed: true });
		assert.equal(changes.website.ci_changed, false);
	});

	test("deployment workflow changes require website checks without a release", () => {
		// cd-aws.yml owns the verifier's NODE_PATH contract (#2372).
		const changes = detectChanges([".github/workflows/cd-aws.yml"]);
		assert.deepEqual(changes.website, {
			module_changed: false,
			ci_changed: true,
		});
	});

	test("calendar-PDF publish workflow changes require website checks without a release", () => {
		// The publisher defines the generation/publish contract verified by the
		// calendar_pdf_artifacts job (#2608) — CI-only, never a website release.
		const changes = detectChanges([
			".github/workflows/calendar-pdf-publish.yml",
		]);
		assert.deepEqual(changes.website, {
			module_changed: false,
			ci_changed: true,
		});
	});

	test("nginx redirects select the deploy verifier guard without a website release", () => {
		const changes = detectChanges([
			"docs/aws/cloudformation/ec2-nginx/router/router.conf",
		]);
		assert.deepEqual(changes.website, {
			module_changed: false,
			ci_changed: true,
		});
	});

	test("devops manifest changes select the deploy verifier guard", () => {
		for (const file of ["devops/package.json", "devops/bun.lock"]) {
			assert.equal(detectChanges([file]).admin.ci_changed, true, file);
		}
	});

	test("packaging workflow changes require app signing checks without a release", () => {
		const changes = detectChanges([".github/workflows/app-package.yml"]);
		assert.deepEqual(changes.app, { module_changed: false, ci_changed: true });
		for (const [key, flags] of Object.entries(changes)) {
			if (key !== "app")
				assert.deepEqual(flags, { module_changed: false, ci_changed: false });
		}
	});

	test("downloader sources and signing declarations require native packaging", () => {
		for (const file of [
			"app/extensions/AssetPackDownloader/AssetPackDownloader/DownloaderExtension.swift",
			"app/extensions/AssetPackDownloader/AssetPackDownloader/Info.plist",
			"app/extensions/AssetPackDownloader/AssetPackDownloader/AssetPackDownloader.entitlements",
			"app/BibleOnSite/Platforms/iOS/Entitlements.App.plist",
			"app/devops/verify_ios_signing.py",
		]) {
			assert.deepEqual(
				detectChanges([file]).app,
				{ module_changed: true, ci_changed: false },
				file,
			);
		}
	});

	test("e2e-impact selector changes check every served suite without a release", () => {
		// The devops selector drives Appium too; web/shared/tests-util feeds
		// only the Playwright suites, so it does not mark the app.
		for (const [file, marksApp] of [
			["devops/github/ci/e2e-impact/select.ts", true],
			["devops/github/ci/e2e-impact/e2e-impact.test.ts", true],
			["web/shared/tests-util/e2e-impact.ts", false],
		] as const) {
			const changes = detectChanges([file]);
			for (const key of ["website", "api", "admin"] as const) {
				assert.deepEqual(
					changes[key],
					{ module_changed: false, ci_changed: true },
					`${file} -> ${key}`,
				);
			}
			assert.deepEqual(
				changes.app,
				{ module_changed: false, ci_changed: marksApp },
				`${file} -> app`,
			);
		}
		for (const file of [
			"devops/e2e-coverage-trees/extract.ts",
			"devops/e2e-coverage-trees/to-selector-tree.ts",
		]) {
			const changes = detectChanges([file]);
			assert.deepEqual(
				changes.app,
				{ module_changed: false, ci_changed: true },
				file,
			);
			assert.equal(changes.website.ci_changed, false, file);
		}
	});

	test("shared runtime contract edits release their importer apps", () => {
		// #3710: web/shared sources are compiled into the release artifacts —
		// a contract-only fix must package website+admin, not just run checks.
		for (const file of [
			"web/shared/revalidate/index.ts",
			"web/shared/bulletin-join/index.ts",
			"web/shared/tanahpedia/index.ts",
			"web/shared/tanahpedia/geojson.ts",
			// Directory-level entries: every runtime file under these contracts counts.
			"web/shared/mysql/loopback-auth.ts",
			"web/shared/mysql/rds-ca.ts",
			"web/shared/reading-metrics/text.ts",
			"web/shared/reading-metrics/policy.ts",
		]) {
			const changes = detectChanges([file]);
			for (const key of ["website", "admin"] as const) {
				assert.deepEqual(
					changes[key],
					{ module_changed: true, ci_changed: true },
					`${file} -> ${key}`,
				);
			}
			// The API does not import these contracts; the shared CI umbrella
			// still runs its checks.
			assert.deepEqual(
				changes.api,
				{ module_changed: false, ci_changed: true },
				`${file} -> api`,
			);
			assert.deepEqual(
				changes.app,
				{
					module_changed: false,
					ci_changed: file.startsWith("web/shared/reading-metrics/"),
				},
				`${file} -> app`,
			);
		}
		// The article-relationship DTOs bind admin and the Rust API only.
		const pediaDto = detectChanges([
			"web/shared/article-relationships/index.ts",
		]);
		for (const key of ["admin", "api"] as const) {
			assert.deepEqual(
				pediaDto[key],
				{ module_changed: true, ci_changed: true },
				`article-relationships -> ${key}`,
			);
		}
		assert.deepEqual(
			pediaDto.website,
			{ module_changed: false, ci_changed: true },
			"article-relationships -> website",
		);
	});

	test("shared test-only fixtures run checks without a release", () => {
		// A test beside the GeoJSON parser must stay out of both releases,
		// just like the revalidation examples and Playwright helpers.
		for (const file of [
			"web/shared/tanahpedia/geojson.test.ts",
			"web/shared/revalidate/examples.ts",
			"web/shared/tests-util/e2e-impact.ts",
		]) {
			const changes = detectChanges([file]);
			for (const key of ["website", "admin", "api"] as const) {
				assert.deepEqual(
					changes[key],
					{ module_changed: false, ci_changed: true },
					`${file} -> ${key}`,
				);
			}
			assert.deepEqual(
				changes.app,
				{ module_changed: false, ci_changed: false },
				`${file} -> app`,
			);
		}
	});

	test("release-notes extra_module_paths mirror extraModulePaths", () => {
		// shared-release.yml feeds `extra_module_paths` to release-notes.mjs;
		// a released commit touching only an extra path must land in the notes,
		// so the ci.yml literals must mirror extraModulePaths exactly.
		const ciYml = readFileSync(
			join(dirname(fileURLToPath(import.meta.url)), "../../../.github/workflows/ci.yml"),
			"utf8",
		);
		const released = new Map<string, string[]>();
		for (const block of ciYml
			.split("uses: ./.github/workflows/shared-release.yml")
			.slice(1)) {
			const name = block.match(/module_name:\s*(\w+)/)?.[1];
			assert.ok(name, "shared-release job without module_name");
			const extras = block.match(/extra_module_paths:\s*'([^']*)'/)?.[1];
			released.set(name, extras ? JSON.parse(extras) : []);
		}
		for (const [module, rule] of Object.entries(MODULES)) {
			// perushim_pipeline and data ship through release_data, which produces
			// no shared-release notes and takes no extras input. app_ios_swift is
			// still a CI-only scaffold and intentionally has no shared-release caller.
			if (
				module === "perushim_pipeline" ||
				module === "data" ||
				module === "app_ios_swift"
			)
				continue;
			assert.deepEqual(
				[...(released.get(module) ?? [])].sort(),
				[...("extraModulePaths" in rule ? rule.extraModulePaths : [])].sort(),
				`release notes extras for ${module}`,
			);
		}
	});

	for (const path of [
		"web/bible-on-site/package.json",
		"web/bible-on-site/bun.lock",
		"web/bible-on-site/src/lib/recitation-audio.ts",
	]) {
		test(`${path} no longer selects native checks`, () => {
			// The decoder manifest is app-owned (#2391): website manifests and the
			// browser player must not fan out to the Android/iOS matrix.
			assert.deepEqual(changed([path], "app"), [
				{ module_changed: false, ci_changed: false },
			]);
		});
	}

	test("a website-only version bump runs no app check", () => {
		const changes = detectChanges([
			"web/bible-on-site/package.json",
			"web/bible-on-site/bun.lock",
		]);
		assert.deepEqual(changes.app, {
			module_changed: false,
			ci_changed: false,
		});
	});

	for (const path of [
		"app/devops/recitation-decoder/package.json",
		"app/devops/recitation-decoder/bun.lock",
		"app/devops/recitation-decoder/build-native-recitation-decoder.mjs",
		"app/devops/recitation-decoder/disabled-opus-ml.mjs",
		"app/devops/recitation-decoder/check-decoder-pins.mjs",
	]) {
		test(`${path} releases the app with its regenerated decoder`, () => {
			assert.deepEqual(changed([path], "app"), [
				{ module_changed: true, ci_changed: false },
			]);
		});
	}

	test("approved timings release both website and native app without a version-file change", () => {
		assert.deepEqual(
			changed(["data/recitation/recitation.sqlite"], "website", "app", "data"),
			[
				{ module_changed: true, ci_changed: false },
				{ module_changed: true, ci_changed: false },
				{ module_changed: true, ci_changed: false },
			],
		);
	});

	test("held diagnostics and sibling names cannot release the native app", () => {
		for (const file of [
			"data/recitation/recitation.sqlite.bak",
			"data/recitation/.outputs/held.json",
		]) {
			assert.equal(detectChanges([file]).app.module_changed, false, file);
		}
	});

	test("native release notes include every external packaged input", () => {
		const ci = readFileSync(
			new URL("../../../.github/workflows/ci.yml", import.meta.url),
			"utf8",
		).replace(/\r/g, "");
		const release = ci
			.split("  release_app:\n")[1]
			.split("\n  release_bulletin:")[0];
		const match = release.match(/^ {6}extra_module_paths: '([^']+)'$/m);
		assert.ok(match, "Native packaged inputs must be passed to release notes");
		assert.deepEqual(JSON.parse(match[1]), [
			"data/recitation/recitation.sqlite",
			"web/bible-on-site/src/data/recitation/opus-playback.json",
			"web/shared/branding",
			taamimMapping,
			niqqudReading,
		]);
	});

	test("a packaged decoder change releases the app", () => {
		assert.deepEqual(
			changed(["app/BibleOnSite/Resources/Raw/recitation-mpeg.min.js"], "app"),
			[{ module_changed: true, ci_changed: false }],
		);
	});

	test("native audio bridge changes release both dependent modules", () => {
		const path = "app/BibleOnSite/Resources/Raw/recitation-audio.html";
		assert.deepEqual(changed([path], "app", "website"), [
			{ module_changed: true, ci_changed: false },
			{ module_changed: true, ci_changed: false },
		]);
	});

	test("unrelated website UI does not run app checks", () => {
		assert.deepEqual(changed(["web/bible-on-site/src/app/page.tsx"], "app"), [
			{ module_changed: false, ci_changed: false },
		]);
	});

	test("the shared taamim mapping releases only the website and app and validates Android", () => {
		const releases = (file: string) =>
			Object.entries(detectChanges([file]))
				.filter(([, flags]) => flags.module_changed)
				.map(([key]) => key);
		assert.deepEqual(releases(taamimMapping), ["website", "app"]);
		assert.equal(isAppAndroidCiChange([taamimMapping]), true);
		assert.deepEqual(releases(niqqudReading), ["website", "app"]);
		assert.equal(isAppAndroidCiChange([niqqudReading]), true);
		assert.equal(detectChanges([niqqudReading]).app_ios_swift.ci_changed, true);
		for (const path of [`${taamimMapping}.bak`, "web/shared/taamim/fixture.json"]) {
			assert.deepEqual(releases(path), [], path);
			assert.equal(isAppAndroidCiChange([path]), false, path);
		}
	});

	test("shared brand files release every consumer (#3708)", () => {
		for (const path of [
			"web/shared/branding/fonts/AlHeperekUI-Regular.ttf",
			"web/shared/branding/fonts/AlHeperekUI-Bold.woff2",
			"web/shared/branding/logos/header-logo.svg",
			"web/shared/branding/derived/logo_header.jpg",
			"web/shared/branding/derived/favicon.ico",
		]) {
			assert.deepEqual(
				changed([path], "website", "admin", "app", "bulletin"),
				[
					{ module_changed: true, ci_changed: true },
					{ module_changed: true, ci_changed: true },
					{ module_changed: true, ci_changed: false },
					{ module_changed: true, ci_changed: false },
				],
				path,
			);
		}
		// Unrelated shared files stay check-only for the web consumers.
		assert.deepEqual(
			changed(["web/shared/tests-util/e2e-impact.ts"], "website", "app", "bulletin"),
			[
				{ module_changed: false, ci_changed: true },
				{ module_changed: false, ci_changed: false },
				{ module_changed: false, ci_changed: false },
			],
		);
		// Directory boundaries: a sibling path must not release consumers —
		// it still matches the generic web/shared check selector for website.
		assert.deepEqual(
			changed(["web/shared/branding-x/font.ttf"], "website", "app"),
			[
				{ module_changed: false, ci_changed: true },
				{ module_changed: false, ci_changed: false },
			],
		);
	});

	test("the pinned corpus releases the bulletin and admin through the version stem", () => {
		for (const corpus of [
			"web/bible-on-site/src/data/db/sefaria-dump-5784-sivan-4.tanah_view.json",
			// A bumped dump keeps selecting the bulletin even though the exact
			// release-notes pin still names the previous file.
			"web/bible-on-site/src/data/db/sefaria-dump-5785-tishrei-1.tanah_view.json",
		]) {
			assert.deepEqual(changed([corpus], "website", "bulletin", "admin"), [
				{ module_changed: true, ci_changed: false },
				{ module_changed: true, ci_changed: false },
				{ module_changed: true, ci_changed: false },
			]);
		}
	});

	test("a native-only corpus rename runs the bulletin parity check without releasing it (#3709)", () => {
		for (const sqlite of [
			"app/BibleOnSite/Resources/Raw/sefaria-dump-5784-sivan-4.tanah_view.sqlite",
			// The stem floats with the dump — detection must not pin it.
			"app/BibleOnSite/Resources/Raw/sefaria-dump-5785-tishrei-1.tanah_view.sqlite",
		]) {
			assert.deepEqual(
				changed([sqlite], "bulletin"),
				[{ module_changed: false, ci_changed: true }],
				sqlite,
			);
		}
	});

	for (const path of [
		"app/BibleOnSite.Tests/Services/ArticleSearchServiceTests.cs",
		"app/BibleOnSite.Tests.E2E/Navigation/ArticlesNavigationTests.cs",
		"app/BibleOnSite.Tests.MobileE2E/PerekPilotTests.cs",
		// The in-process XHarness test app is test-only too (#3349).
		"app/BibleOnSite.DeviceTests/Tests/DeviceTests.cs",
		"app/mobile-e2e/run.mjs",
	]) {
		test(`${path} runs app checks without a store release`, () => {
			assert.deepEqual(changed([path], "app"), [
				{ module_changed: false, ci_changed: true },
			]);
		});
	}

	test("packaged app changes still release alongside test changes", () => {
		assert.deepEqual(
			changed(
				[
					"app/BibleOnSite/Pages/PerekPage.xaml",
					"app/BibleOnSite.Tests/Services/PerekServiceTests.cs",
				],
				"app",
			),
			[{ module_changed: true, ci_changed: true }],
		);
	});

	test("app build tooling changes still release the app", () => {
		assert.deepEqual(changed(["app/devops/Build.Package.cs"], "app"), [
			{ module_changed: true, ci_changed: false },
		]);
	});

	test("native iOS scaffold changes run checks without a store release", () => {
		const files = [
			"app-ios/.gitignore",
			"app-ios/Packages/TanahFoundation/Sources/TanahFoundation/ApiRequestSigner.swift",
			"app-ios/Packages/TanahFoundation/Sources/TanahFoundation/SQLiteDatabase.swift",
			"app-ios/TanahDaily929Tests/ApiRequestSignerTests.swift",
			"app-ios/TanahDaily929Tests/BundledSQLiteDatabaseTests.swift",
			"app-ios/TanahDaily929.xcodeproj/project.pbxproj",
		];
		const changes = detectChanges(files);
		for (const [key, flags] of Object.entries(changes)) {
			assert.deepEqual(
				flags,
				{ module_changed: false, ci_changed: key === "app_ios_swift" },
				key,
			);
		}
	});

	test("root SwiftLint contract selects only native iOS scaffold validation", () => {
		const changes = detectChanges([".swiftlint.yml"]);
		for (const [key, flags] of Object.entries(changes)) {
			assert.deepEqual(
				flags,
				{ module_changed: false, ci_changed: key === "app_ios_swift" },
				key,
			);
		}
	});

	test("iOS simulator bootstrap inputs validate the native Swift scaffold", () => {
		const files = [
			"app/mobile-e2e/package.json",
			"app/mobile-e2e/boot-ios.mjs",
			"app/mobile-e2e/simulator.mjs",
			"app/mobile-e2e/ios-boot-observation.mjs",
			"app/mobile-e2e/native-logs.mjs",
			"app/mobile-e2e/ios_simulator_wallpaper.py",
		];
		for (const file of files) {
			assert.deepEqual(detectChanges([file]).app_ios_swift, {
				module_changed: false,
				ci_changed: true,
			}, file);
		}
		assert.deepEqual(detectChanges(["app/mobile-e2e/android-install.mjs"]).app_ios_swift, {
			module_changed: false,
			ci_changed: false,
		});
	});

	test("shared bundled SQLite snapshots validate the native iOS scaffold without releasing it", () => {
		const files = [
			"app/BibleOnSite/Resources/Raw/sefaria-dump-5784-sivan-4.tanah_view.sqlite",
			"app/BibleOnSite/Resources/Raw/sefaria-dump-5784-sivan-4.perushim_catalog.sqlite",
			"data/recitation/recitation.sqlite",
		];
		for (const file of files) {
			assert.deepEqual(detectChanges([file]).app_ios_swift, {
				module_changed: false,
				ci_changed: true,
			});
		}
	});

	test("native iOS scaffold detection matches path segments, not prefixes", () => {
		const changes = detectChanges([
			"app-iosx/TanahDaily929/ApiRequestSigner.swift",
		]);
		assert.deepEqual(changes.app_ios_swift, {
			module_changed: false,
			ci_changed: false,
		});
		assert.deepEqual(changes.app, {
			module_changed: false,
			ci_changed: false,
		});
	});

	test("native iOS scaffold keeps the development identity without production signing", () => {
		const project = readFileSync(
			new URL(
				"../../../app-ios/TanahDaily929.xcodeproj/project.pbxproj",
				import.meta.url,
			),
			"utf8",
		);
		assert.match(
			project,
			/PRODUCT_BUNDLE_IDENTIFIER = "?com\.tanah\.daily929\.dev"?;/,
		);
		assert.doesNotMatch(
			project,
			/PRODUCT_BUNDLE_IDENTIFIER = "?com\.tanah\.daily929"?;/,
			"the pre-cutover scaffold must not claim the production bundle ID",
		);
		assert.doesNotMatch(
			project,
			/PROVISIONING_PROFILE|DEVELOPMENT_TEAM\s*=\s*(?!"")\S/,
			"the scaffold must not select a signing team or provisioning profile",
		);
		const entitlementSettings = project.match(/^.*CODE_SIGN_ENTITLEMENTS.*$/gm) ?? [];
		assert.deepEqual(
			entitlementSettings.map((setting) => setting.trim()),
			Array(2).fill(
				'"CODE_SIGN_ENTITLEMENTS[sdk=iphoneos*]" = TanahDaily929/TanahDaily929.entitlements;',
			),
			"only device builds may use the associated-domains entitlement",
		);
	});

	for (const path of [
		// The tests/ tree, including its coverage fixtures.
		"web/bible-on-site/tests/unit/components/TopNav.test.tsx",
		"web/bible-on-site/tests/e2e/search.test.ts",
		"web/bible-on-site/tests/integration/lib/bulletin-client.test.ts",
		"web/bible-on-site/tests/perf/build-size.test.ts",
		"web/bible-on-site/tests/util/coverage/merge-coverage.mts",
		// Colocated *.test.* / *.spec.* files anywhere in the module.
		"web/bible-on-site/scripts/start-server-drain.test.mjs",
		"web/bible-on-site/scripts/start-server-remote.test.mjs",
		"web/bible-on-site/scripts/start-server-signals.test.mjs",
		"web/bible-on-site/scripts/start-server-lifecycle.test.mjs",
		"web/bible-on-site/scripts/start-server-probe.test.mjs",
		"web/bible-on-site/scripts/verify-public-content.test.mjs",
		"web/bible-on-site/src/lib/search/service.spec.ts",
		// The jest harness.
		"web/bible-on-site/jest.config.js",
		"web/bible-on-site/jest.setup.js",
		"web/bible-on-site/jest-dom.setup.js",
		"web/bible-on-site/jest.coverage-setup.js",
		// The playwright harness and the e2e-only helpers it imports.
		"web/bible-on-site/playwright.base.config.ts",
		"web/bible-on-site/playwright.e2e.config.ts",
		"web/bible-on-site/playwright.perf.config.ts",
		"web/bible-on-site/playwright.recitation.config.ts",
		"web/bible-on-site/playwright-global-setup.js",
		"web/bible-on-site/playwright-global-teardown-coverage.js",
		"web/bible-on-site/launch-e2e-server.mts",
		// Test env and coverage fixtures.
		"web/bible-on-site/.test.env",
		"web/bible-on-site/.covignore.mjs",
		"web/bible-on-site/shared/typing/coverage.d.ts",
		// Standalone report inspection never ships in the website.
		"web/bible-on-site/scripts/coverage-gaps.mjs",
		// Shared fixture module for the node:test launcher suites.
		"web/bible-on-site/scripts/start-server-test-kit.mjs",
	]) {
		test(`${path} runs website checks without a release`, () => {
			assert.deepEqual(changed([path], "website"), [
				{ module_changed: false, ci_changed: true },
			]);
		});
	}

	for (const path of [
		"web/bible-on-site/package.json",
		"web/bible-on-site/bun.lock",
		"web/bible-on-site/next.config.mjs",
		"web/bible-on-site/tsconfig.json",
		"web/bible-on-site/biome.json",
		"web/bible-on-site/.dev.env",
		"web/bible-on-site/.npmrc",
		"web/bible-on-site/Dockerfile",
		"web/bible-on-site/src/app/page.tsx",
		"web/bible-on-site/src/lib/recitation-audio.ts",
		"web/bible-on-site/src/util/latest.ts",
		"web/bible-on-site/public/icons/search.svg",
		"web/bible-on-site/scripts/start-server.mjs",
		"web/bible-on-site/scripts/generate-client-catalog.mjs",
		"web/bible-on-site/shared/typing/other.d.ts",
		"web/bible-on-site/tests2/util/helper.ts",
	]) {
		test(`${path} still releases the website`, () => {
			assert.deepEqual(changed([path], "website"), [
				{ module_changed: true, ci_changed: false },
			]);
		});
	}

	test("QA service changes run website checks without releasing the website", () => {
		assert.deepEqual(changed(["web/qa-service/src/main.rs"], "website"), [
			{ module_changed: false, ci_changed: true },
		]);
	});

	test("packaged website changes still release alongside test changes", () => {
		assert.deepEqual(
			changed(
				[
					"web/bible-on-site/src/app/page.tsx",
					"web/bible-on-site/tests/unit/components/TopNav.test.tsx",
				],
				"website",
			),
			[{ module_changed: true, ci_changed: true }],
		);
	});

	test("CI workflow and detection changes validate every module without releasing it", () => {
		for (const path of SHARED_FILES) {
			for (const flags of Object.values(detectChanges([path]))) {
				assert.deepEqual(flags, { module_changed: false, ci_changed: true });
			}
		}
	});

	test("release workflow changes validate only released modules", () => {
		const changes = detectChanges([".github/workflows/shared-release.yml"]);
		for (const key of ["website", "api", "app", "bulletin", "admin"] as const) {
			assert.equal(changes[key].ci_changed, true, key);
		}
		for (const key of ["data", "perushim_pipeline", "app_ios_swift"] as const) {
			assert.equal(changes[key].ci_changed, false, key);
		}
	});

	test("release Docker build inputs validate the affected images without releasing", () => {
		for (const [file, keys] of [
			["web/.dockerignore", ["website", "api", "bulletin", "admin"]],
			[".github/workflows/shared-dockerize.yml", ["api"]],
			["web/api/entities/src/lib.rs", ["bulletin"]],
		] as const) {
			const changes = detectChanges([file]);
			for (const key of keys) {
				assert.deepEqual(
					changes[key],
					{ module_changed: false, ci_changed: true },
					`${file} -> ${key}`,
				);
			}
		}
		for (const key of ["api", "bulletin", "admin"] as const) {
			const dockerfile = `web/${key}/Dockerfile`;
			assert.equal(
				detectChanges([dockerfile])[key].module_changed,
				true,
				dockerfile,
			);
		}
	});

	test("directory CI paths match nested files only", () => {
		assert.equal(
			detectChanges(["devops/rustfs/policy.json"]).admin.ci_changed,
			true,
		);
		assert.equal(
			detectChanges(["devops/deploy/data-deploy/index.mts"]).data.ci_changed,
			true,
		);
		assert.equal(
			detectChanges(["devops/deploy/data-deploy-old.mts"]).data.ci_changed,
			false,
		);
	});

	test("ECR deployer changes run recovery checks without data delivery or a release", () => {
		for (const file of [
			"devops/deploy/ecr-deploy/ecr-client.mts",
			"devops/deploy/ecr-deploy/ecr-client.test.mts",
			"devops/deploy/ecr-deploy/resume-image.mts",
			"devops/deploy/ecr-deploy/resume-image.test.mts",
			"devops/deploy/ecr-deploy/admin-repository-policy.mts",
			"devops/deploy/ecr-deploy/admin-repository-policy.test.mts",
		]) {
			const changes = detectChanges([file]);
			for (const [key, flags] of Object.entries(changes)) {
				assert.deepEqual(
					flags,
					{ module_changed: false, ci_changed: key === "data" },
					`${file} -> ${key}`,
				);
			}
			assert.equal(isDataDeployChange([file]), false, file);
		}
		assert.equal(
			detectChanges(["devops/deploy/ecr-deploy-old.mts"]).data.ci_changed,
			false,
		);
	});

	test("pending API release tooling selects API checks without unrelated delivery", () => {
		for (const file of [
			"devops/github/ci/pending-api-release.mjs",
			"devops/github/ci/pending-api-release.test.mjs",
		]) {
			const changes = detectChanges([file]);
			for (const [key, flags] of Object.entries(changes)) {
				assert.deepEqual(
					flags,
					{ module_changed: false, ci_changed: key === "api" },
					`${file} -> ${key}`,
				);
			}
			assert.equal(isDataDeployChange([file]), false, file);
		}
	});
	test("module directories match path segments, not prefixes", () => {
		const changes = detectChanges(["web/api-docs/readme.md", "appendix.md"]);
		assert.equal(changes.api.module_changed, false);
		assert.equal(changes.app.module_changed, false);
	});

	test("bundled scripture changes regenerate the delivered search index", () => {
		const changes = detectChanges([
			"app/BibleOnSite/Resources/Raw/sefaria-dump-5784-sivan-4.tanah_view.sqlite",
		]);
		assert.equal(changes.perushim_pipeline.module_changed, true);
		assert.equal(changes.app.module_changed, true);
	});

	test("shared Rust reading-metrics changes regenerate perushim data artifacts", () => {
		for (const file of [
			"web/shared/reading-metrics-rs/src/lib.rs",
			"web/shared/reading-metrics-rs/Cargo.toml",
		]) {
			const changes = detectChanges([file]);
			assert.equal(changes.perushim_pipeline.module_changed, true, file);
			assert.equal(changes.api.module_changed, true, file);
			assert.equal(
				changes.website.module_changed,
				false,
				`${file} is not part of the TypeScript website contract`,
			);
			assert.equal(
				changes.admin.module_changed,
				false,
				`${file} is not compiled into the admin`,
			);
			assert.equal(
				changes.data.module_changed,
				false,
				`${file} is shared input, not data-owned payload`,
			);
			assert.equal(changes.data.ci_changed, true, file);
			assert.equal(
				changes.app.ci_changed,
				true,
				`${file} revalidates the native scanner port without releasing the app`,
			);
			assert.equal(changes.app.module_changed, false, file);
		}
		// A selective migration must never swallow a perushim input: the
		// regenerated artifacts would otherwise have no production delivery.
		for (const input of [
			"web/shared/reading-metrics-rs/src/lib.rs",
			"data/sefaria/pipelines/tanah-view/src/commands/sqlite.rs",
			"web/bible-on-site/src/data/parasha/parasha-division.json",
			"web/bible-on-site/src/data/parasha/torah-scroll-layout.json",
		]) {
			assert.equal(
				isSchemaOnlyDataChange([
					"data/mysql/tanahpedia_alter_mention_decoration.sql",
					input,
				]),
				false,
				input,
			);
		}
	});

	test("the reading-metrics directory entry matches nested sources as a prefix", () => {
		// extraModulePaths entries share the `directory` matching contract —
		// exact path or path prefix — so every contract source nested under
		// web/shared/reading-metrics-rs selects the pipeline, at any depth. Exact-match
		// lookup would silently drop all of them because git diffs never list
		// the directory itself.
		for (const file of [
			"web/shared/reading-metrics-rs/src/count.rs",
			"web/shared/reading-metrics-rs/src/nested/deep/word_split.rs",
			"web/shared/reading-metrics-rs/tests/integration.rs",
		]) {
			const changes = detectChanges([file]);
			assert.equal(changes.perushim_pipeline.module_changed, true, file);
			assert.equal(
				isSchemaOnlyDataChange([
					"data/mysql/tanahpedia_alter_mention_decoration.sql",
					file,
				]),
				false,
				file,
			);
		}
		// Sibling names share only a string prefix, not a path segment: they
		// must not select the pipeline.
		for (const file of [
			"web/shared/reading-metrics-rs-extra/src/lib.rs",
			"web/shared/reading-metrics-rs2/Cargo.toml",
		]) {
			assert.equal(
				detectChanges([file]).perushim_pipeline.module_changed,
				false,
				file,
			);
		}
	});

	test("bundled scripture input changes verify and regenerate the offline pack", () => {
		for (const file of [
			"data/sefaria/pipelines/tanah-view/src/main.rs",
			"data/sefaria/pipelines/tanah-view/src/commands/sqlite.rs",
			"data/sefaria/pipelines/tanah-view/src/models.rs",
			"data/sefaria/pipelines/tanah-view/src/reading_units.rs",
			"data/sefaria/pipelines/tanah-view/Cargo.toml",
			"data/sqlite/tanah_structure.sql",
			"web/bible-on-site/src/data/db/sefaria-dump-5784-sivan-4.tanah_view.json",
			"web/bible-on-site/src/data/parasha/parasha-division.json",
			"web/bible-on-site/src/data/parasha/parasha-aliyot.json",
			"web/bible-on-site/src/data/parasha/torah-scroll-layout.json",
		]) {
			assert.equal(
				detectChanges([file]).perushim_pipeline.module_changed,
				true,
				file,
			);
		}
		// The pack is generated `--from-json`, so only the sources that build
		// executes can drift it. MongoDB aggregation, the recitation merge and
		// the other output commands already had their effect baked into the
		// checked-in corpus; their edits must not pay the perushim pipeline cost.
		for (const file of [
			"data/sefaria/pipelines/tanah-view/src/commands/mysql.rs",
			"data/sefaria/pipelines/tanah-view/src/commands/json.rs",
			"data/sefaria/pipelines/tanah-view/src/commands/compass_stages.rs",
			"data/sefaria/pipelines/tanah-view/src/commands/sedarim_report.rs",
			"data/sefaria/pipelines/tanah-view/src/aggregation.rs",
			"data/sefaria/pipelines/tanah-view/src/recitation.rs",
			"data/sefaria/pipelines/tanah-view/src/masora_sedarim.rs",
			"data/sefaria/pipelines/tanah-view/src/stages/stage_project.rs",
			"data/sefaria/pipelines/tanah-view/src/data/cycle_dates.rs",
			"data/sefaria/pipelines/tanah-view/src/data/headers.rs",
		]) {
			assert.equal(
				detectChanges([file]).perushim_pipeline.module_changed,
				false,
				file,
			);
		}
	});

	test("MongoDB fixture changes run Data CI without production data delivery", () => {
		for (const file of [
			"data/sefaria/mongodb-docker/Dockerfile",
			"data/sefaria/mongodb-docker/restore.sh",
			"data/sefaria/mongodb-docker/entrypoint.sh",
			"data/sefaria/mongodb-docker/README.md",
		]) {
			const changes = detectChanges([file]);
			assert.deepEqual(changes.data, {
				module_changed: false,
				ci_changed: true,
			});
			assert.equal(changes.perushim_pipeline.module_changed, false);
			assert.equal(isDataDeployChange([file]), false);
		}
	});

	test("the MongoDB fixture exception preserves adjacent production inputs", () => {
		for (const file of [
			"data/sefaria/mongodb-docker.sql",
			"data/sefaria/mongodb-docker-backup/Dockerfile",
			"data/sefaria/pipelines/perushim-view/src/main.rs",
		]) {
			assert.equal(detectChanges([file]).data.module_changed, true, file);
		}
		assert.equal(
			detectChanges([
				"data/sefaria/mongodb-docker/restore.sh",
				"data/mysql/tanah_test_data.sql",
			]).data.module_changed,
			true,
		);
		const migration = ["data/mysql/tanahpedia_alter_mention_decoration.sql"];
		assert.equal(
			isSchemaOnlyDataChange([
				...migration,
				"data/sefaria/mongodb-docker/restore.sh",
			]),
			isSchemaOnlyDataChange(migration),
		);
	});

	test("the perushim pipeline is also part of the data module", () => {
		const changes = detectChanges([
			"data/sefaria/pipelines/perushim-view/src/main.rs",
		]);
		assert.equal(changes.perushim_pipeline.module_changed, true);
		assert.equal(changes.data.module_changed, true);
	});
});

const SHARED_FILES = [
	".github/workflows/ci.yml",
	"devops/github/ci/determine-changes.ts",
];

describe("isSchemaOnlyDataChange", () => {
	test("the MySQL 9.7 preparation keeps the fingerprint change manual", () => {
		const migration =
			"devops/deploy/data-deploy/manual/mysql-97-article-fingerprint.sql";
		const bootstrap = "data/mysql/tanah_article_content_hash_upgrade.sql";
		const files = [
			migration,
			bootstrap,
			"data/Cargo.lock",
			"data/mysql/db-populator/Cargo.toml",
			"data/mysql/db-populator/src/main.rs",
			"data/mysql/tanah_dynamic_structure.sql",
			"data/mysql/tanah_mention_test_data.sql",
			"data/sefaria/pipelines/perushim-view/README.md",
			"devops/deploy/data-deploy/mysql-fingerprint-regression.mjs",
			"devops/deploy/data-deploy/lambda_mysql_package_test.py",
			"web/admin/src/server/article-relationships.ts",
		];
		assert.equal(isSchemaOnlyDataChange(files), true);
		assert.equal(isDataDeployChange(files), false);
		assert.equal(isDataDeployCiChange(files), true);
		assert.equal(detectChanges(files).data.module_changed, true);
		assert.equal(detectChanges(files).perushim_pipeline.module_changed, true);

		assert.equal(
			isSchemaOnlyDataChange([...files, "data/mysql/private_archive_upgrade.sql"]),
			true,
		);
		assert.equal(
			isSchemaOnlyDataChange(files.filter((file) => file !== migration)),
			false,
		);
		assert.equal(
			isSchemaOnlyDataChange(files.filter((file) => file !== bootstrap)),
			false,
		);
		for (const delivery of [
			"data/mysql/tanah_sefarim_and_perakim_data.sql",
			"data/sefaria/pipelines/perushim-view/src/main.rs",
			"app/BibleOnSite/Resources/Raw/sefaria-dump-5784-sivan-4.tanah_view.sqlite",
			"devops/deploy/data-deploy/sql-files.json",
		]) {
			assert.equal(
				isSchemaOnlyDataChange([...files, delivery]),
				false,
				delivery,
			);
		}
		assert.equal(
			isSchemaOnlyDataChange([
				...files,
				"data/mysql/private_archive_upgrade.sql",
				"devops/deploy/data-deploy/sql-files.json",
			]),
			false,
		);
	});

	test("the contribution upgrade retains checks without full data delivery", () => {
		const migration = "data/mysql/tanahpedia_contribution_upgrade.sql";
		for (const files of [
			[migration],
			[
				migration,
				"web/admin/src/server/contributions.server.ts",
				"docs/tanahpedia/contribution-workflow.md",
			],
		]) {
			assert.equal(isSchemaOnlyDataChange(files), true);
			assert.deepEqual(detectChanges(files).data, {
				module_changed: true,
				ci_changed: false,
			});
			assert.equal(isDataDeployChange(files), false);
		}
		for (const content of [
			"data/mysql/tanah_static_structure.sql",
			"data/mysql/tanah_sefarim_and_perakim_data.sql",
			"data/mysql/db-populator/src/main.rs",
			"data/sefaria/pipelines/perushim-view/src/main.rs",
			"app/BibleOnSite/Resources/Raw/sefaria-dump-5784-sivan-4.tanah_view.sqlite",
		]) {
			assert.equal(
				isSchemaOnlyDataChange([migration, content]),
				false,
				content,
			);
			assert.equal(
				detectChanges([migration, content]).data.module_changed,
				true,
			);
		}
		for (const otherPath of [
			"data/mysql/nested/tanahpedia_contribution_upgrade.sql",
			"data/mysql/tanahpedia_contribution_upgrade.sql.bak",
			"data/mysql/tanahpedia_unrelated_upgrade.sql",
		])
			assert.equal(isSchemaOnlyDataChange([otherPath]), false, otherPath);
	});

	test("the calendar converter repair requires data checks and a guarded manual deployment", () => {
		const files = [
			"data/sefaria/pipelines/tanah-view/src/commands/mysql.rs",
			"devops/study-calendar-repair.mjs",
		];
		assert.equal(isSchemaOnlyDataChange(files), true);
		assert.equal(detectChanges(files).data.module_changed, true);
		assert.equal(detectChanges(files).perushim_pipeline.module_changed, false);
		assert.equal(isDataDeployChange(files), false);
		assert.equal(
			isSchemaOnlyDataChange([
				...files,
				"app/BibleOnSite/Resources/Raw/sefaria-dump-5784-sivan-4.tanah_view.sqlite",
			]),
			false,
		);
		assert.equal(
			isSchemaOnlyDataChange([
				...files,
				"data/mysql/tanah_sefarim_and_perakim_data.sql",
			]),
			true,
		);
		assert.equal(
			isSchemaOnlyDataChange([...files, "data/mysql/tanah_test_data.sql"]),
			false,
		);
		assert.equal(
			isSchemaOnlyDataChange([
				...files,
				"data/sefaria/pipelines/perushim-view/src/main.rs",
			]),
			false,
		);
	});

	for (const [name, files, expected] of [
		["no data changes", [], false],
		[
			"tooling-only changes retain normal deployment behavior",
			[
				"devops/deploy/data-deploy/sql-files.json",
				"docs/aws/cloudformation/data-deploy/data-deploy-lambda.py",
				"devops/deploy/README.md",
			],
			false,
		],
		[
			"schema recovery with associated tooling and documentation",
			[
				"data/mysql/tanahpedia_alter_mention_decoration.sql",
				"devops/deploy/data-deploy/sql-files.json",
				"devops/deploy/data-deploy/index.mts",
				"devops/deploy/data-deploy/test_lambda_parser.py",
				"docs/aws/cloudformation/data-deploy/data-deploy-lambda.py",
				"devops/deploy/README.md",
				".github/workflows/ci.yml",
			],
			true,
		],
		[
			"private archive upgrade stays manual",
			["data/mysql/private_archive_upgrade.sql"],
			true,
		],
		[
			"private archive upgrade with its admin and AWS implementation stays manual",
			[
				"data/mysql/private_archive_upgrade.sql",
				"web/admin/src/server/archive/store.ts",
				"devops/private-archive-db.mts",
				"devops/aws/private-archive.yaml",
			],
			true,
		],
		[
			"private archive upgrade cannot hide production content changes",
			[
				"data/mysql/private_archive_upgrade.sql",
				"data/mysql/tanah_static_structure.sql",
			],
			false,
		],
		[
			"private archive upgrade cannot hide data dependency changes",
			["data/mysql/private_archive_upgrade.sql", "data/Cargo.lock"],
			false,
		],
		[
			"private archive upgrade cannot exempt bootstrap changes",
			[
				"data/mysql/private_archive_upgrade.sql",
				"data/mysql/db-populator/src/main.rs",
			],
			false,
		],
		[
			"private archive migration requires its exact path",
			["data/mysql/nested/private_archive_upgrade.sql"],
			false,
		],
		[
			"multiple schema migrations",
			[
				"data/mysql/tanahpedia_alter_mention_decoration.sql",
				"data/mysql/tanahpedia_alter_source_citation.sql",
			],
			true,
		],
		[
			"bulletin upgrade with bootstrap preservation tests stays manual",
			[
				"data/mysql/tanah_daily_bulletin_upgrade.sql",
				"data/mysql/db-populator/src/main.rs",
				"web/admin/src/server/ses-delivery.server.ts",
			],
			true,
		],
		[
			"bulletin upgrade alone stays manual",
			["data/mysql/tanah_daily_bulletin_upgrade.sql"],
			true,
		],
		[
			"WhatsApp upgrade and bootstrap preservation stay manual",
			[
				"data/mysql/tanah_daily_bulletin_whatsapp_upgrade.sql",
				"data/mysql/db-populator/src/main.rs",
				"devops/deploy/data-deploy/sql-files.json",
				"web/admin/src/server/whatsapp-delivery.server.ts",
			],
			true,
		],
		[
			"WhatsApp upgrade alone stays manual",
			["data/mysql/tanah_daily_bulletin_whatsapp_upgrade.sql"],
			true,
		],
		[
			"WhatsApp upgrade cannot hide content changes",
			[
				"data/mysql/tanah_daily_bulletin_whatsapp_upgrade.sql",
				"data/mysql/db-populator/src/main.rs",
				"data/mysql/tanah_dedication_data.sql",
			],
			false,
		],
		[
			"Telegram upgrade alone stays manual",
			["data/mysql/tanah_daily_bulletin_telegram_upgrade.sql"],
			true,
		],
		[
			"Telegram upgrade with preservation fixture stays manual",
			[
				"data/mysql/tanah_daily_bulletin_telegram_upgrade.sql",
				"data/mysql/db-populator/src/main.rs",
				"web/admin/src/server/telegram-delivery.server.ts",
			],
			true,
		],
		[
			"all bulletin migrations with preservation fixture stay manual",
			[
				"data/mysql/tanah_daily_bulletin_upgrade.sql",
				"data/mysql/tanah_daily_bulletin_telegram_upgrade.sql",
				"data/mysql/tanah_daily_bulletin_whatsapp_upgrade.sql",
				"data/mysql/db-populator/src/main.rs",
			],
			true,
		],
		[
			"Telegram upgrade cannot hide a full content rebuild",
			[
				"data/mysql/tanah_daily_bulletin_telegram_upgrade.sql",
				"data/mysql/db-populator/src/main.rs",
				"data/mysql/tanah_static_structure.sql",
			],
			false,
		],
		[
			"bootstrap changes alone retain normal deployment behavior",
			["data/mysql/db-populator/src/main.rs"],
			false,
		],
		[
			"bulletin upgrade cannot hide production content changes",
			[
				"data/mysql/tanah_daily_bulletin_upgrade.sql",
				"data/mysql/db-populator/src/main.rs",
				"data/mysql/tanah_sefarim_and_perakim_data.sql",
			],
			false,
		],
		[
			"schema plus static SQL requires full deployment",
			[
				"data/mysql/tanahpedia_alter_mention_decoration.sql",
				"data/mysql/tanah_static_structure.sql",
			],
			false,
		],
		[
			"schema plus pipeline changes requires full deployment",
			[
				"data/mysql/tanahpedia_alter_mention_decoration.sql",
				"data/sefaria/pipelines/perushim-view/src/main.rs",
			],
			false,
		],
		[
			"schema plus external pipeline scripture requires full deployment",
			[
				"data/mysql/tanahpedia_alter_mention_decoration.sql",
				...MODULES.perushim_pipeline.extraModulePaths,
			],
			false,
		],
		[
			"scripture data requires full deployment",
			["data/mysql/tanah_sefarim_and_perakim_data.sql"],
			false,
		],
		[
			"recitation data retains normal deployment behavior",
			["data/recitation/recitation.sqlite"],
			false,
		],
		[
			"nested migration names do not qualify",
			["data/mysql/nested/tanahpedia_alter_mention_decoration.sql"],
			false,
		],
		[
			"non-SQL migration names do not qualify",
			["data/mysql/tanahpedia_alter_mention_decoration.sql.bak"],
			false,
		],
		[
			"an empty migration name does not qualify",
			["data/mysql/tanahpedia_alter_.sql"],
			false,
		],
		["data path itself does not qualify", ["data"], false],
	] as const) {
		test(name, () => {
			assert.equal(isSchemaOnlyDataChange([...files]), expected);
		});
	}

	test("the workflow skips the entire release job only for an explicit full-data decision", () => {
		const ci = readFileSync(
			new URL("../../../.github/workflows/ci.yml", import.meta.url),
			"utf8",
		).replace(/\r/g, "");
		assert.match(
			ci,
			/^ {6}data_schema_only_changed: \$\{\{ steps\.determine\.outputs\.data_schema_only_changed \}\}$/m,
		);
		const release = ci
			.split("  release_data:\n")[1]
			.split("\n  bump_versions:")[0];
		const condition = release.match(/^ {4}if: (.+)$/m)?.[1];
		assert.ok(condition, "Data release requires a job-level condition");
		assert.ok(
			condition.includes(
				"needs.determine_changes.outputs.data_schema_only_changed == 'false'",
			),
		);
	});
});

test("bulletin infrastructure changes select data checks without releasing content", () => {
	for (const file of [
		"docs/aws/cloudformation/daily-bulletin-ses.yaml",
		"docs/aws/cloudformation/daily-bulletin-whatsapp.yaml",
		"docs/aws/cloudformation/daily-bulletin-telegram.yaml",
		"devops/daily-bulletin-infra.test.mjs",
		"web/bulletin/assets/email/manifest.json",
		"web/bulletin/scripts/prepare-email-assets.mjs",
		"web/shared/branding/derived/logo_header.jpg",
		"web/bible-on-site/public/icons/envelope.svg",
		"web/bible-on-site/public/icons/phone.svg",
		"web/bible-on-site/public/icons/whatsapp.svg",
		"web/bible-on-site/public/icons/telegram.svg",
	]) {
		const changes = detectChanges([file]);
		assert.equal(changes.data.ci_changed, true);
		assert.equal(changes.data.module_changed, false);
		assert.equal(isDataDeployChange([file]), false);
	}
});

describe("isDataDeployChange", () => {
	test("data-deploy tooling changes signal delivery intent", () => {
		for (const file of [
			"index.mts",
			"deploy-payload.mts",
			"lambda-invocation.mts",
			"sql-files.json",
			"validate_lambda_parser.py",
		])
			assert.equal(
				isDataDeployChange([`devops/deploy/data-deploy/${file}`]),
				true,
				file,
			);
	});

	test("manual migrations and their validation run data checks without requesting delivery", () => {
		const migration =
			"devops/deploy/data-deploy/manual/mysql-97-article-fingerprint.sql";
		const tests = [
			"deploy-payload.test.mts",
			"lambda_mysql_package_test.py",
			"mysql-fingerprint-regression.mjs",
			"mysql_import_regression.py",
			"test_lambda_credentials.py",
			"test_lambda_parser.py",
		].map((file) => `devops/deploy/data-deploy/${file}`);
		for (const file of [migration, ...tests]) {
			assert.deepEqual(detectChanges([file]).data, {
				module_changed: false,
				ci_changed: true,
			});
			assert.equal(isDataDeployChange([file]), false, file);
			assert.equal(isDataDeployCiChange([file]), true, file);
		}
		assert.equal(isDataDeployChange([migration, ...tests]), false);
		assert.equal(
			isDataDeployChange([
				migration,
				...tests,
				"devops/deploy/data-deploy/sql-files.json",
			]),
			true,
		);
	});

	test("shared CI plumbing and data content are not delivery intent", () => {
		// #2730: a shared-CI-only push (ci.yml, composite actions, the detector
		// itself) skips the perushim producer and must not enter Release Data.
		for (const files of [
			SHARED_FILES,
			["data/mysql/tanah_static_structure.sql"],
			["devops/deploy/deployer-base.mts"],
			["devops/deploy/data-deploy-old.mts"],
			[],
		])
			assert.equal(isDataDeployChange(files), false, JSON.stringify(files));
	});
});

test("deployment rehearsal inputs request CI without expressing release intent", () => {
	for (const file of [
		".github/workflows/ci-data-deploy.yml",
		".github/workflows/ci.yml",
		"devops/package.json",
		"docs/aws/cloudformation/data-deploy/data-deploy-lambda.py",
		"docs/aws/cloudformation/data-deploy/requirements.txt",
	]) {
		assert.equal(isDataDeployCiChange([file]), true, file);
		assert.equal(isDataDeployChange([file]), false, file);
	}
	for (const file of [
		"docs/guide.md",
		"web/bible-on-site/src/page.tsx",
		"devops/deploy/data-deploy-old.mts",
		"docs/aws/cloudformation/data-deploy/requirements-dev.txt",
	])
		assert.equal(isDataDeployCiChange([file]), false, file);
});

describe("baseRevision", () => {
	test("uses the tested PR merge parent even when the event base is stale", () => {
		assert.deepEqual(
			baseRevision("pull_request", { pull_request: { base: { sha: "a1" } } }),
			{ kind: "merge-parent" },
		);
	});

	test("uses the commit before a push", () => {
		assert.deepEqual(baseRevision("push", { before: "b2" }), {
			kind: "sha",
			sha: "b2",
		});
	});

	test("uses HEAD's parent when the pushed ref was created", () => {
		assert.deepEqual(baseRevision("push", { before: "0".repeat(40) }), {
			kind: "parent",
		});
	});

	test("uses live master for a merge queue's combined candidate", () => {
		assert.deepEqual(
			baseRevision("merge_group", { merge_group: { base_sha: "c3" } }),
			{ kind: "branch", branch: "master" },
		);
	});

	test("uses master for manual runs", () => {
		assert.deepEqual(baseRevision("workflow_dispatch", {}), {
			kind: "branch",
			branch: "master",
		});
	});

	test("does not depend on the merge-queue payload base", () => {
		assert.deepEqual(baseRevision("merge_group", {}), {
			kind: "branch",
			branch: "master",
		});
	});
});

describe("main", () => {
	const git = (cwd: string, ...args: string[]) =>
		execFileSync("git", args, { cwd, encoding: "utf8" }).trim();

	function commit(cwd: string, path: string) {
		mkdirSync(dirname(join(cwd, path)), { recursive: true });
		// A later commit may rewrite the same path (e.g. a README edit):
		// unique content keeps every commit a real change.
		writeFileSync(join(cwd, path), `${path} ${process.hrtime.bigint()}\n`);
		git(cwd, "add", ".");
		git(cwd, "commit", "--quiet", "-m", path);
		return git(cwd, "rev-parse", "HEAD");
	}

	/**
	 * Builds origin history `base -> (api change) -> (website change)` on master,
	 * then runs `main` in a depth-1 clone of HEAD, like actions/checkout. PRs
	 * use a synthetic merge whose first parent has newer release-only bumps.
	 * Queue runs keep master at root and put both entries on the queue branch.
	 */
	function run(
		eventName: string,
		event: (shas: {
			root: string;
			replaced: string;
			base: string;
			head: string;
		}) => object,
		changedPath = "web/bible-on-site/src/page.tsx",
		changeKind: "write" | "delete" | "rename" = "write",
		ancestorPath = "web/api/src/main.rs",
		options: { extraPaths?: string[]; renameFrom?: string } = {},
	) {
		const directory = mkdtempSync(join(tmpdir(), "determine-changes-"));
		try {
			const work = join(directory, "work");
			const origin = join(directory, "origin.git");
			const clone = join(directory, "clone");
			mkdirSync(work);
			git(work, "init", "--quiet", "--initial-branch=master");
			git(work, "config", "user.name", "CI fixture");
			git(work, "config", "user.email", "ci-fixture@example.invalid");
			git(work, "config", "core.autocrlf", "false");
			const root = commit(
				work,
				changeKind === "delete" ? changedPath : "README.md",
			);
			git(work, "checkout", "--quiet", "-b", "replaced");
			const replaced = commit(work, "web/admin/src/main.tsx");
			git(work, "checkout", "--quiet", "master");
			if (eventName === "merge_group") {
				git(work, "checkout", "--quiet", "-b", "gh-readonly-queue/master/tail");
			}
			// For renames the measured base creates the source path itself, so
			// the tested diff stays a pure rename.
			const base = commit(work, options.renameFrom ?? ancestorPath);
			if (eventName === "pull_request") {
				git(work, "checkout", "--quiet", "-b", "feature");
				for (const path of [changedPath, ...(options.extraPaths ?? [])])
					commit(work, path);
				git(work, "checkout", "--quiet", "master");
				commit(work, "web/admin/package.json");
				commit(work, "web/bulletin/Cargo.toml");
				git(
					work,
					"merge",
					"--no-ff",
					"--quiet",
					"feature",
					"-m",
					"Tested PR merge",
				);
			} else if (changeKind === "delete") {
				rmSync(join(work, changedPath));
				git(work, "add", ".");
				git(work, "commit", "--quiet", "-m", "Remove migration");
			} else if (changeKind === "rename") {
				mkdirSync(dirname(join(work, changedPath)), { recursive: true });
				git(work, "mv", options.renameFrom ?? "", changedPath);
				git(work, "commit", "--quiet", "-m", "Rename");
			} else {
				for (const path of [changedPath, ...(options.extraPaths ?? [])])
					commit(work, path);
			}
			const head = git(work, "rev-parse", "HEAD");
			if (eventName === "merge_group" && !options.extraPaths?.length) {
				assert.equal(git(work, "rev-parse", "master"), root);
				assert.equal(git(work, "rev-parse", "HEAD^"), base);
				assert.equal(git(work, "diff", "--name-only", base, head), changedPath);
				assert.deepEqual(
					git(work, "diff", "--name-only", root, head).split("\n"),
					[ancestorPath, changedPath].sort(),
				);
			}
			// Use the Git transport so background maintenance cannot race a loose-object copy.
			git(directory, "clone", "--quiet", "--no-local", "--bare", work, origin);
			// A force push leaves the replaced commit unreachable from any ref.
			git(origin, "branch", "--quiet", "-D", "replaced");
			// GitHub serves fetches of commits by SHA.
			git(origin, "config", "uploadpack.allowAnySHA1InWant", "true");
			git(
				directory,
				"clone",
				"--quiet",
				"--depth=1",
				`file://${origin.replace(/\\/g, "/")}`,
				clone,
			);
			// Exercise the same non-ASCII pathname quoting CI sees by default;
			// the router must read the NUL-delimited diff form rather than
			// depending on this configurable display mode.
			git(clone, "config", "core.quotepath", "true");
			const eventPath = join(directory, "event.json");
			const outputPath = join(directory, "output.txt");
			writeFileSync(
				eventPath,
				JSON.stringify(event({ root, replaced, base, head })),
			);
			const changes = main(
				{
					GITHUB_EVENT_NAME: eventName,
					GITHUB_EVENT_PATH: eventPath,
					GITHUB_OUTPUT: outputPath,
					GITHUB_REF: "refs/heads/master",
					GITHUB_SHA: git(clone, "rev-parse", "HEAD"),
				},
				clone,
			);
			const output = readFileSync(outputPath, "utf8");
			assert.equal(
				output.trim().split("\n").length,
				Object.keys(MODULES).length * 2 + 9 + Object.keys(detectFlowChanges([])).length,
			);
			return { changes, output };
		} finally {
			rmSync(directory, { recursive: true, force: true });
		}
	}

	const websiteOnly = (changes: ReturnType<typeof detectChanges>) =>
		assert.deepEqual(
			Object.entries(changes)
				.filter(([, flags]) => flags.module_changed)
				.map(([key]) => key),
			["website"],
		);
	const apiAndWebsite = (changes: ReturnType<typeof detectChanges>) =>
		assert.deepEqual(
			Object.entries(changes)
				.filter(([, flags]) => flags.module_changed)
				.map(([key]) => key),
			["website", "api"],
		);

	test("native scaffold changes emit validation output without module flags", () => {
		const { changes, output } = run(
			"push",
			({ base }) => ({ before: base }),
			"app-android/app/build.gradle.kts",
		);
		for (const [key, flags] of Object.entries(changes))
			assert.deepEqual(
				flags,
				{ module_changed: false, ci_changed: false },
				`app-android must not select ${key}`,
			);
		assert.match(output, /^app_android_ci_changed=true$/m);
		assert.match(output, /^app_android_e2e_ci_changed=false$/m);
		assert.match(output, /^app_ios_e2e_ci_changed=false$/m);
	});

	test("API changes revalidate the native client contract lane", () => {
		// #4623: the lane executes the Android client's GraphQL documents against
		// a live API; schema or signing-gate drift originates in the API crate.
		const { output } = run(
			"push",
			({ base }) => ({ before: base }),
			"web/api/src/main.rs",
		);
		assert.match(output, /^app_android_ci_changed=true$/m);
		assert.match(output, /^api_module_changed=true$/m);
	});

	test("a Windows-only push emits packaging without mobile validation", () => {
		const { output } = run(
			"push",
			({ base }) => ({ before: base }),
			"app/BibleOnSite/Platforms/Windows/App.xaml.cs",
		);
		assert.match(output, /^app_windows_package_ci_changed=true$/m);
		assert.match(output, /^app_ios_e2e_ci_changed=false$/m);
		assert.match(output, /^app_android_e2e_ci_changed=false$/m);
	});

	test("native scaffold routing reads Git-quoted non-ASCII paths", () => {
		const { changes, output } = run(
			"push",
			({ base }) => ({ before: base }),
			"app-android/app/src/test/resources/בראשית.json",
		);
		for (const [key, flags] of Object.entries(changes))
			assert.deepEqual(
				flags,
				{ module_changed: false, ci_changed: false },
				`non-ASCII app-android path must not select ${key}`,
			);
		assert.match(output, /^app_android_ci_changed=true$/m);
	});

	test("pull_request excludes newer master-only version bumps in a shallow tested merge", () => {
		const { changes, output } = run("pull_request", ({ base }) => ({
			pull_request: { base: { sha: base } },
		}));
		websiteOnly(changes);
		assert.match(output, /^website_module_changed=true$/m);
		assert.match(output, /^api_module_changed=false$/m);
		assert.match(output, /^website_ci_changed=false$/m);
		assert.match(output, /^data_schema_only_changed=false$/m);
		assert.match(output, /^admin_module_changed=false$/m);
		assert.match(output, /^bulletin_module_changed=false$/m);
	});

	for (const changeKind of ["write", "delete"] as const) {
		test(
			"an annotation guide " + changeKind + " emits CI-only data outputs",
			() => {
				const { changes, output } = run(
					"push",
					({ base }) => ({ before: base }),
					"data/annotations/GOLDEN.md",
					changeKind,
				);
				assert.deepEqual(changes.data, {
					module_changed: false,
					ci_changed: true,
				});
				assert.match(output, /^data_module_changed=false$/m);
				assert.match(output, /^data_ci_changed=true$/m);
				assert.match(output, /^data_deploy_changed=false$/m);
				assert.match(output, /^data_schema_only_changed=false$/m);
			},
		);
	}

	test("an iOS scaffold push emits CI-only outputs", () => {
		const { changes, output } = run(
			"push",
			({ base }) => ({ before: base }),
			"app-ios/TanahDaily929/ApiRequestSigner.swift",
		);
		assert.deepEqual(changes.app_ios_swift, {
			module_changed: false,
			ci_changed: true,
		});
		assert.deepEqual(changes.app, {
			module_changed: false,
			ci_changed: false,
		});
		assert.match(output, /^app_ios_swift_module_changed=false$/m);
		assert.match(output, /^app_ios_swift_ci_changed=true$/m);
		assert.match(output, /^app_module_changed=false$/m);
		assert.match(output, /^app_ci_changed=false$/m);
	});

	test("a timing-only master push schedules native packaging with unchanged app version", () => {
		const { changes, output } = run(
			"push",
			({ base }) => ({ before: base }),
			"data/recitation/recitation.sqlite",
		);
		assert.deepEqual(
			Object.entries(changes)
				.filter(([, flags]) => flags.module_changed)
				.map(([key]) => key),
			["website", "app", "data"],
		);
		assert.match(output, /^app_module_changed=true$/m);
		assert.match(output, /^website_module_changed=true$/m);
	});

	test("a schema-only push stays selected for data checks and emits the manual deployment decision", () => {
		const { changes, output } = run(
			"push",
			({ base }) => ({ before: base }),
			"data/mysql/tanahpedia_alter_mention_decoration.sql",
		);
		assert.deepEqual(changes.data, { module_changed: true, ci_changed: false });
		assert.match(output, /^data_schema_only_changed=true$/m);
	});

	test("a private archive push emits manual deployment while retaining data checks", () => {
		const { changes, output } = run(
			"push",
			({ base }) => ({ before: base }),
			"data/mysql/private_archive_upgrade.sql",
		);
		assert.deepEqual(changes.data, { module_changed: true, ci_changed: false });
		assert.match(output, /^data_schema_only_changed=true$/m);
		assert.match(output, /^data_deploy_changed=false$/m);
	});

	test("browser reminder schema and website changes release the website only", () => {
		const { changes, output } = run(
			"push",
			({ base }) => ({ before: base }),
			"data/mysql/tanah_web_push_upgrade.sql",
			"write",
			undefined,
			{
				extraPaths: [
					"web/bible-on-site/src/lib/web-push/service.ts",
					"devops/deploy/data-deploy/test_lambda_parser.py",
				],
			},
		);
		assert.equal(changes.website.module_changed, true);
		assert.equal(changes.data.module_changed, true);
		assert.match(output, /^data_schema_only_changed=true$/m);
		assert.match(output, /^data_deploy_changed=false$/m);
		assert.match(output, /^data_deploy_ci_changed=true$/m);
	});

	test("a contribution migration push cannot publish the full data payload", () => {
		const { changes, output } = run(
			"push",
			({ base }) => ({ before: base }),
			"data/mysql/tanahpedia_contribution_upgrade.sql",
		);
		assert.deepEqual(changes.data, { module_changed: true, ci_changed: false });
		assert.match(output, /^data_schema_only_changed=true$/m);
		assert.match(output, /^data_deploy_changed=false$/m);
	});

	test("a deleted schema migration stays manual without asserting the SQL still exists", () => {
		const { changes, output } = run(
			"push",
			({ base }) => ({ before: base }),
			"data/mysql/tanahpedia_alter_mention_decoration.sql",
			"delete",
		);
		assert.deepEqual(changes.data, { module_changed: true, ci_changed: false });
		assert.match(output, /^data_schema_only_changed=true$/m);
	});

	test("push compares with the commit before the push", () => {
		apiAndWebsite(run("push", ({ root }) => ({ before: root })).changes);
	});

	test("a force push compares with the replaced commit", () => {
		const { changes } = run("push", ({ replaced }) => ({ before: replaced }));
		assert.deepEqual(
			Object.entries(changes)
				.filter(([, flags]) => flags.module_changed)
				.map(([key]) => key),
			["website", "api", "admin"],
		);
	});

	test("push of a new ref compares with HEAD's parent", () => {
		websiteOnly(run("push", () => ({ before: "0".repeat(40) })).changes);
	});

	test("HEADGREEN tail validates the app entry ahead of a breadcrumb-only entry", () => {
		// #2797 -> #2804: payload base d56ae2f already contained the app entry,
		// while head 45b8990 added only the breadcrumb fix. That delta cannot
		// authorize skipping app checks for the combined tail HEADGREEN validates.
		const { changes, output } = run(
			"merge_group",
			({ base, head }) => ({
				action: "checks_requested",
				merge_group: {
					base_sha: base,
					head_sha: head,
					base_ref: "refs/heads/master",
					head_ref: "refs/heads/gh-readonly-queue/master/tail",
				},
			}),
			"web/bible-on-site/src/app/components/BreadcrumbDropdown.tsx",
			"write",
			"app/BibleOnSite/AppShell.xaml.cs",
		);
		for (const [key, flags] of Object.entries(changes)) {
			assert.deepEqual(
				flags,
				{
					module_changed: false,
					ci_changed: key === "website" || key === "app",
				},
				key,
			);
		}
		assert.match(output, /^data_schema_only_changed=false$/m);
		assert.match(output, /^data_deploy_changed=false$/m);
		assert.match(output, /^data_deploy_ci_changed=false$/m);
	});

	test("a merge-group tail rehearses data deployment inputs in an earlier entry", () => {
		const { output } = run(
			"merge_group",
			({ base }) => ({ merge_group: { base_sha: base } }),
			"docs/guide.md",
			"write",
			"docs/aws/cloudformation/data-deploy/requirements.txt",
		);
		assert.match(output, /^docs_only=false$/m);
		assert.match(output, /^data_deploy_changed=false$/m);
		assert.match(output, /^data_deploy_ci_changed=true$/m);
	});

	for (const path of [
		"data/mysql/tanahpedia_alter_mention_decoration.sql",
		"devops/deploy/data-deploy/index.mts",
	]) {
		test(`merge_group validates without delivery intent for ${path}`, () => {
			const { changes, output } = run(
				"merge_group",
				({ base }) => ({ merge_group: { base_sha: base } }),
				path,
				"write",
				"docs/existing.md",
			);
			for (const [key, flags] of Object.entries(changes)) {
				assert.deepEqual(
					flags,
					{ module_changed: false, ci_changed: key === "data" },
					key,
				);
			}
			assert.match(output, /^data_schema_only_changed=false$/m);
			assert.match(output, /^data_deploy_changed=false$/m);
		});
	}

	test("workflow_dispatch compares with master", () => {
		const { changes, output } = run("workflow_dispatch", () => ({}));
		for (const flags of Object.values(changes)) {
			assert.deepEqual(flags, { module_changed: false, ci_changed: false });
		}
		assert.match(output, /^admin_release_recovery=false$/m);
		assert.match(output, /^bulletin_release_recovery=false$/m);
	});
	test("explicit master recovery rebuilds only the selected unchanged services", () => {
		const { changes, output } = run("workflow_dispatch", () => ({
			inputs: { release_recovery: "admin-and-bulletin" },
		}));
		for (const [key, flags] of Object.entries(changes))
			assert.deepEqual(flags, {
				module_changed: key === "admin" || key === "bulletin",
				ci_changed: key === "admin" || key === "bulletin",
			});
		assert.match(output, /^admin_release_recovery=true$/m);
		assert.match(output, /^bulletin_release_recovery=true$/m);
	});

	describe("docs-only classification (#3621)", () => {
		const noChecks = (changes: ReturnType<typeof detectChanges>) => {
			for (const flags of Object.values(changes))
				assert.deepEqual(flags, {
					module_changed: false,
					ci_changed: false,
				});
		};

		for (const path of [
			// Prose at the boundary's top level and in nested trees.
			"docs/guide.md",
			"docs/github/workflows/ci/ci.md",
			// Nested non-prose assets still count as documentation.
			"docs/website/bookshelf-first-render.evidence.json",
			"docs/devops/metrics.csv",
			"docs/architecture/service-map.puml",
			"docs/website/images/screenshot.png",
		]) {
			test(`push of ${path} reports docs_only`, () => {
				const { changes, output } = run(
					"push",
					({ base }) => ({ before: base }),
					path,
				);
				noChecks(changes);
				assert.match(output, /^docs_only=true$/m);
			});
		}

		test("a deleted documentation file stays docs_only", () => {
			const { changes, output } = run(
				"push",
				({ base }) => ({ before: base }),
				"docs/guide.md",
				"delete",
			);
			noChecks(changes);
			assert.match(output, /^docs_only=true$/m);
		});

		test("an evidence screenshot deletion stays docs_only on master", () => {
			const { changes, output } = run(
				"push",
				({ base }) => ({ before: base }),
				"data/recitation/docs/complete-concern-before.png",
				"delete",
			);
			noChecks(changes);
			assert.match(output, /^docs_only=true$/m);
			assert.match(output, /^data_deploy_changed=false$/m);
		});

		test("audited module evidence and its review notes stay docs_only", () => {
			const { changes, output } = run(
				"pull_request",
				({ base }) => ({ pull_request: { base: { sha: base } } }),
				"app/docs/evidence/issue-1/before.png",
				"write",
				undefined,
				{
					extraPaths: [
						"web/admin/docs/evidence/issue-1/README.md",
						"web/bible-on-site/docs/evidence/issue-1/after.jpg",
						"web/bulletin/docs/daily-bulletin.md",
						"web/bulletin/docs/daily-bulletin-before-after.png",
						"web/bulletin/docs/daily-bulletin-typography-before-after.png",
						"web/bulletin/docs/daily-bulletin-typography-page2.png",
						"data/recitation/README.md",
						"data/recitation/benchmarks/accumulated-listening-ui/before.png",
						"data/recitation/benchmarks/listening-ui/README.md",
						"data/recitation/benchmarks/review-version-handoff/after.jpg",
					],
				},
			);
			noChecks(changes);
			assert.match(output, /^docs_only=true$/m);
		});

		test("module evidence leaves release input paths routed to their modules", () => {
			for (const [module, path] of [
				["app", "app/BibleOnSite/Resources/Images/after.png"],
				["admin", "web/admin/docs/evidence/harness.ts"],
				["website", "web/bible-on-site/public/images/before.jpg"],
				["bulletin", "web/bulletin/assets/email/footer.png"],
				["data", "data/recitation/benchmarks/listening-ui/fixture.json"],
			] as const) {
				const changes = detectChanges([
					"web/admin/docs/evidence/issue-1/before.png",
					path,
				]);
				assert.equal(changes[module].module_changed, true, path);
			}
		});

		test("recitation evidence alongside a migration preserves schema-only routing", () => {
			const { changes, output } = run(
				"push",
				({ base }) => ({ before: base }),
				"data/mysql/tanahpedia_alter_example.sql",
				"write",
				undefined,
				{ extraPaths: ["data/recitation/docs/cut-editor-after.png"] },
			);
			assert.equal(changes.data.module_changed, true);
			assert.match(output, /^data_schema_only_changed=true$/m);
			assert.match(output, /^docs_only=false$/m);
		});

		test("a multi-commit docs-only push stays docs_only", () => {
			const { changes, output } = run(
				"push",
				({ base }) => ({ before: base }),
				"docs/guide.md",
				"write",
				undefined,
				{ extraPaths: ["docs/devops/e2e-test-selection.md"] },
			);
			noChecks(changes);
			assert.match(output, /^docs_only=true$/m);
		});

		test("a docs-only pull request reports docs_only", () => {
			const { changes, output } = run(
				"pull_request",
				({ base }) => ({ pull_request: { base: { sha: base } } }),
				"docs/guide.md",
			);
			noChecks(changes);
			assert.match(output, /^docs_only=true$/m);
		});

		test("a docs-only merge group does not force module checks", () => {
			const { changes, output } = run(
				"merge_group",
				({ base }) => ({ merge_group: { base_sha: base } }),
				"docs/guide.md",
				"write",
				"docs/existing.md",
			);
			// Without the docs-only bypass the queue forces every ci_changed on;
			// the docs delta must keep them all off so heavy jobs stay skipped.
			noChecks(changes);
			assert.match(output, /^docs_only=true$/m);
		});

		test("an evidence-only merge group skips heavy module checks", () => {
			const { changes, output } = run(
				"merge_group",
				({ base }) => ({ merge_group: { base_sha: base } }),
				"web/admin/docs/evidence/issue-1/after.webp",
				"write",
				"docs/existing.md",
			);
			noChecks(changes);
			assert.match(output, /^docs_only=true$/m);
		});

		test("a merge group mixing docs with source still validates the combined candidate", () => {
			const { changes, output } = run(
				"merge_group",
				({ base }) => ({ merge_group: { base_sha: base } }),
				"docs/guide.md",
				"write",
				undefined,
				{ extraPaths: ["web/bible-on-site/src/page.tsx"] },
			);
			for (const [key, flags] of Object.entries(changes))
				assert.deepEqual(
					flags,
					{
						module_changed: false,
						ci_changed: key === "website" || key === "api",
					},
					key,
				);
			assert.match(output, /^docs_only=false$/m);
		});

		test("a mixed docs plus source pull request is not docs_only", () => {
			const { output } = run(
				"pull_request",
				({ base }) => ({ pull_request: { base: { sha: base } } }),
				"docs/guide.md",
				"write",
				undefined,
				{ extraPaths: ["web/bible-on-site/src/page.tsx"] },
			);
			assert.match(output, /^docs_only=false$/m);
		});

		test("docs plus a workflow, manifest or shared action keeps validation", () => {
			for (const extra of [
				".github/workflows/ci.yml",
				"web/bible-on-site/package.json",
				".github/actions/setup-js/action.yml",
				"devops/github/ci/determine-changes.ts",
			]) {
				const { output } = run(
					"push",
					({ base }) => ({ before: base }),
					"docs/guide.md",
					"write",
					undefined,
					{ extraPaths: [extra] },
				);
				assert.match(output, /^docs_only=false$/m, extra);
			}
		});

		for (const path of [
			// The operational AWS source tree is never documentation (#3621):
			// CloudFormation, Lambda and nginx inputs keep their routed checks.
			"docs/aws/cloudformation/daily-bulletin-ses.yaml",
			"docs/aws/cloudformation/data-deploy/data-deploy-lambda.py",
			"docs/aws/cloudformation/ec2-nginx/router/router.conf",
			// Even prose or media under the operational tree stays validated.
			"docs/aws/README.md",
			"docs/aws/architecture/architecture.drawio",
			// Source and manifest formats under docs/ are not documentation.
			"docs/tests/app/device-tests-poc/MauiProgram.cs",
			"docs/tests/app/device-tests-poc/DeviceTestApp.csproj",
			"docs/tests/app/device-tests-poc/NuGet.config",
			// An unknown extension fails safe toward validation.
			"docs/tooling/helper.sh",
			// A module-local docs directory is outside the boundary.
			"web/bible-on-site/docs/guide.md",
			// The repository-root README policy is a separate concern.
			"README.md",
		]) {
			test(`push of ${path} is not docs_only`, () => {
				const { output } = run("push", ({ base }) => ({ before: base }), path);
				assert.match(output, /^docs_only=false$/m);
			});
		}

		test("a rename inside docs/ stays docs_only", () => {
			const { changes, output } = run(
				"push",
				({ base }) => ({ before: base }),
				"docs/renamed-guide.md",
				"rename",
				undefined,
				{ renameFrom: "docs/guide.md" },
			);
			noChecks(changes);
			assert.match(output, /^docs_only=true$/m);
		});

		test("a rename into docs/ keeps the leaving source path's checks", () => {
			const { output } = run(
				"push",
				({ base }) => ({ before: base }),
				"docs/moved-page.md",
				"rename",
				undefined,
				{ renameFrom: "web/bible-on-site/src/page.tsx" },
			);
			assert.match(output, /^docs_only=false$/m);
		});

		test("a rename out of docs/ keeps the destination's checks", () => {
			const { output } = run(
				"push",
				({ base }) => ({ before: base }),
				"web/bible-on-site/src/page.tsx",
				"rename",
				undefined,
				{ renameFrom: "docs/page.md" },
			);
			assert.match(output, /^docs_only=false$/m);
		});
	});

	describe("Renovate-config-only classification (#3795)", () => {
		const noChecks = (changes: ReturnType<typeof detectChanges>) => {
			for (const flags of Object.values(changes))
				assert.deepEqual(flags, {
					module_changed: false,
					ci_changed: false,
				});
		};

		for (const path of [
			"renovate.json",
			"renovate.json5",
			".renovaterc",
			".renovaterc.json",
			".github/renovate.json",
		]) {
			test(`push of ${path} reports renovate_config_only`, () => {
				const { changes, output } = run(
					"push",
					({ base }) => ({ before: base }),
					path,
				);
				noChecks(changes);
				assert.match(output, /^renovate_config_only=true$/m);
				assert.match(output, /^docs_only=false$/m);
			});
		}

		test("a Renovate-config-only pull request reports renovate_config_only", () => {
			const { changes, output } = run(
				"pull_request",
				({ base }) => ({ pull_request: { base: { sha: base } } }),
				"renovate.json",
			);
			noChecks(changes);
			assert.match(output, /^renovate_config_only=true$/m);
		});

		test("a Renovate-config-only merge group does not force module checks", () => {
			const { changes, output } = run(
				"merge_group",
				({ base }) => ({ merge_group: { base_sha: base } }),
				"renovate.json",
				"write",
				"renovate.json5",
			);
			// Like docs_only, the queue must not inflate a config-only delta into
			// the combined-candidate rehearsal (#3795).
			noChecks(changes);
			assert.match(output, /^renovate_config_only=true$/m);
		});

		for (const extra of [
			// A real dependency update routes to its module — never config-only.
			"web/bible-on-site/package.json",
			"web/bible-on-site/bun.lock",
			"app/BibleOnSite/BibleOnSite.csproj",
			// Any non-config file alongside, docs included, is not config-only.
			"docs/guide.md",
			// Module-local Renovate settings are not repo-level config.
			"web/admin/renovate.json",
		]) {
			test(`renovate.json plus ${extra} is not renovate_config_only`, () => {
				const { output } = run(
					"push",
					({ base }) => ({ before: base }),
					"renovate.json",
					"write",
					undefined,
					{ extraPaths: [extra] },
				);
				assert.match(output, /^renovate_config_only=false$/m, extra);
			});
		}
	});

	describe("CodeQL language scoping (#3795)", () => {
		for (const [files, expected] of [
			[["renovate.json"], ["actions"]],
			[["docs/guide.md"], ["actions"]],
			[["web/api/src/main.rs"], ["rust"]],
			[["data/sefaria/Cargo.lock"], ["rust"]],
			[[".github/workflows/ci.yml"], ["actions"]],
			[["app/BibleOnSite/AppShell.xaml.cs"], ["csharp"]],
			[["web/admin/src/page.tsx"], ["javascript-typescript"]],
			[["web/bible-on-site/bun.lock"], ["javascript-typescript"]],
			[["devops/deploy/data-deploy/index.mts"], ["javascript-typescript"]],
			[["devops/backups/backup.py"], ["python"]],
			[
				[".github/workflows/codeql.yml", "devops/transcription/run.py"],
				["actions", "python"],
			],
		] as const) {
			test(`codeqlLanguages(${JSON.stringify(files)}) scopes to ${JSON.stringify(expected)}`, () => {
				assert.deepEqual(codeqlLanguages([...files]), [...expected]);
			});
		}
	});
});

describe("merge-group workflow contract", () => {
	const ci = readFileSync(
		new URL("../../../.github/workflows/ci.yml", import.meta.url),
		"utf8",
	).replace(/\r/g, "");
	const job = (name: string) => {
		const section = ci.split(`\n  ${name}:\n`)[1];
		assert.ok(section, `Missing job ${name}`);
		return section.split(/\n {2}[a-z][a-z0-9_]*:\n/)[0];
	};
	const condition = (name: string) => {
		const value = job(name).match(/^ {4}if: (?:>-\n((?: {6}[^\n]+\n?)+)|(.+)$)/m);
		assert.ok(value, `Missing condition for ${name}`);
		return value[1]?.trim().replace(/\s+/g, " ") ?? value[2];
	};

	test("routing regressions run before selection on every event without package dependencies", () => {
		const steps = job("determine_changes");
		const setup = steps.indexOf("uses: actions/setup-node@");
		const regression = steps.indexOf(
			"run: node --test devops/github/ci/determine-changes.test.ts",
		);
		const selection = steps.indexOf(
			"run: node devops/github/ci/determine-changes.ts",
		);
		assert.ok(setup >= 0 && regression > setup && selection > regression);
		const nextStep = steps.indexOf("\n      - ", selection);
		const routingSteps = steps.slice(0, nextStep < 0 ? steps.length : nextStep);
		assert.doesNotMatch(routingSteps, /^ {4}if:|^ {8}if:/m);
	});

	test("the root evidence scan runs before installation and routing code", () => {
		const steps = job("determine_changes");
		const scan = steps.indexOf("name: Reject tracked repository-root evidence");
		const install = steps.indexOf("uses: ./.github/actions/setup-js");
		const routing = steps.indexOf(
			"run: node --test devops/github/ci/determine-changes.test.ts",
		);
		const setup = steps.indexOf("uses: actions/setup-node@");
		assert.ok(scan > setup, "the scan needs Node but nothing installed");
		assert.ok(scan >= 0 && install > scan, "setup-js must never precede the index scan");
		assert.ok(routing > scan, "in-repo routing code must never precede the index scan");
		// The scan is only input-pure because it needs no packages: pin the
		// stdlib-only implementation so adding a dependency forces a redesign
		// rather than silently reordering it behind setup-js again.
		const guardSource = readFileSync(
			new URL("./root-evidence-guard.mjs", import.meta.url),
			"utf8",
		);
		const imports = [...guardSource.matchAll(/^import .* from "([^"]+)";$/gm)].map(
			(match) => match[1],
		);
		assert.ok(
			imports.every((specifier) => specifier.startsWith("node:")),
			`root-evidence-guard.mjs must stay dependency-free to scan before install: ${imports}`,
		);
	});

	test("the consolidated control plane keeps the pull-request history union", () => {
		const steps = job("determine_changes");
		assert.ok(
			steps.includes("fetch-depth: ${{ github.event_name == 'pull_request' && '0' || '1' }}"),
			"check-pr-drift.mjs needs full history on pull requests",
		);
		assert.ok(
			steps.includes("filter: blob:none"),
			"the full-history checkout must stay blob-filtered",
		);
	});

	test("native Android validation is reusable, selected, and gated independently", () => {
		assert.ok(
			job("determine_changes").includes(
				"app_android_ci_changed: ${{ steps.determine.outputs.app_android_ci_changed }}",
			),
		);
		assert.ok(
			condition("native_android_ci").includes(
				"needs.determine_changes.outputs.app_android_ci_changed == 'true'",
			),
		);
		assert.ok(
			job("native_android_ci").includes(
				"uses: ./.github/workflows/ci-app-android.yml",
			),
		);
		const gate = job("cross_module_ci");
		assert.ok(gate.includes("native_android_ci,"));
		assert.ok(
			gate.includes(
				"needs.determine_changes.outputs.app_android_ci_changed",
			),
		);
		assert.ok(gate.includes("needs.native_android_ci.result"));
		const androidWorkflow = readFileSync(
			new URL(
				"../../../.github/workflows/ci-app-android.yml",
				import.meta.url,
			),
			"utf8",
		).replace(/\r/g, "");
		assert.match(androidWorkflow, /^on:\n {2}workflow_call:\n/m);
		assert.doesNotMatch(androidWorkflow, /^ {2}(push|pull_request):/m);
	});

	test("combined queue heads force full Playwright and mobile suites", () => {
		assert.ok(
			ci.includes(
				`FORCE_FULL_SUITE: \${{ github.event_name == 'merge_group' && 'true' || inputs.force_full_suite || vars.E2E_FORCE_FULL_SUITE || '' }}`,
			),
		);
		assert.match(
			job("app_mobile_e2e"),
			/force_full_suite: >-\s+\$\{\{ github\.event_name == 'merge_group' \|\|/,
		);
	});

	test("perushim artifact generation verifies the bundled scripture input first", () => {
		const producer = job("perushim_data");
		const install = producer.indexOf("tool: cargo-make@");
		const verification = producer.indexOf(
			"run: cargo make verify-tanah-view-sqlite-from-json",
		);
		const generation = producer.indexOf("name: Generate Perushim MySQL Data");
		assert.ok(install >= 0, "verification needs the pinned cargo-make CLI");
		assert.ok(
			verification > install && generation > verification,
			"the checked-in sqlite input must validate before dependent artifacts are produced",
		);
	});

	test("a missing queue Mongo image is exported and loaded by both consumers without registry publication", () => {
		assert.ok(
			job("setup_env").includes(
				`can_publish_sefaria_mongo: \${{ github.event_name != 'merge_group' && (github.event_name != 'pull_request' || github.event.pull_request.head.repo.full_name == github.repository) }}`,
			),
		);
		const producer = job("build_sefaria_mongo_docker");
		assert.ok(
			producer.includes(
				"needs.determine_changes.outputs.data_ci_changed == 'true'",
			),
		);
		assert.ok(
			producer.includes(
				"can_publish_sefaria_mongo == 'true' && 'type=registry,compression=zstd,force-compression=true,oci-mediatypes=true' || 'type=docker,dest=/tmp/sefaria-mongo-image.tar'",
			),
		);
		assert.ok(producer.includes("can_publish_sefaria_mongo != 'true'"));
		assert.ok(
			producer.includes(`name: \${{ env.SEFARIA_MONGO_IMAGE_ARTIFACT_NAME }}`),
		);
		for (const name of ["data_ci", "perushim_data"]) {
			const consumer = job(name);
			assert.ok(consumer.includes("build_sefaria_mongo_docker"), name);
			assert.ok(
				consumer.includes(
					"IS_SEFARIA_MONGO_AVAILABLE: ${{ needs.setup_env.outputs.is_sefaria_mongo_available }}",
				),
				name,
			);
			assert.ok(
				consumer.includes(
					"CAN_PUBLISH_SEFARIA_MONGO: ${{ needs.setup_env.outputs.can_publish_sefaria_mongo }}",
				),
				name,
			);
			assert.ok(
				consumer.includes(
					'run: node "$GITHUB_WORKSPACE/devops/github/ci/pull-sefaria-mongo-image.mjs"',
				),
				name,
			);
		}
	});

	test("iOS scaffold routing cannot select MAUI packaging or release jobs", () => {
		for (const name of [
			"package_app",
			"package_ios_pr",
			"package_windows_pr",
			"release_app",
		]) {
			assert.doesNotMatch(
				condition(name),
				/app_ios_swift_(?:module|ci)_changed/,
				`${name} must stay bound only to the MAUI app module`,
			);
		}
		assert.ok(
			!ci.includes("module_name: app_ios_swift"),
			"the CI-only scaffold must not have a shared-release caller",
		);
		const scaffold = condition("app_ios_swift_ci");
		assert.equal(condition("app_ios_swift_linux_ci"), scaffold);
		assert.ok(
			scaffold.includes("outputs.app_ios_swift_module_changed == 'true'"),
		);
		assert.ok(
			scaffold.includes("outputs.app_ios_swift_ci_changed == 'true'"),
		);
		assert.ok(!scaffold.includes("outputs.app_module_changed"));
		assert.ok(!scaffold.includes("outputs.app_ci_changed"));
	});

	test("iOS package CI gates Linux formatting and tests; scaffold CI gates pinned strict lint before build", () => {
		const linux = job("app_ios_swift_linux_ci");
		for (const fragment of [
			"runs-on: ubuntu-26.04",
			"- name: Validate Swift formatting",
			"swift-format lint --strict --recursive --parallel",
			"--configuration .swift-format",
			"TanahDaily929 TanahDaily929Tests TanahDaily929UITests Packages",
			"working-directory: app-ios/Packages/TanahFoundation",
			"run: swift test",
		]) {
			assert.ok(linux.includes(fragment), fragment);
		}
		assert.match(
			linux,
			/container: swift:\d+\.\d+\.\d+-resolute@sha256:[a-f0-9]{64}/,
			"the Ubuntu 26.04 Swift toolchain must come from a digest-pinned official resolute image",
		);
		assert.ok(
			!linux.includes("swift-actions/setup-swift"),
			"setup-swift v2 rejects Ubuntu 26.04 and the v3 beta installs a Swiftly version without Ubuntu 26.04 support",
		);
		const scaffold = job("app_ios_swift_ci");
		assert.ok(!scaffold.includes("- name: Validate Swift formatting"));
		for (const fragment of [
			"- name: Start iPhone simulator boot",
			"bun run --cwd \"$GITHUB_WORKSPACE/app/mobile-e2e\" ios:boot:start",
			"- name: Install pinned SwiftLint",
			"SwiftLint/releases/download/",
			"shasum -a 256 -c -",
			"- name: Lint Swift source",
			"--strict --no-cache",
			"--config \"$GITHUB_WORKSPACE/.swiftlint.yml\"",
			"- name: Finish iPhone simulator setup",
			"xcrun simctl bootstatus",
			"- name: Test Swift unit contracts",
			"-only-testing:TanahDaily929Tests",
			"- name: Test Swift UI automation",
			"-only-testing:TanahDaily929UITests",
			"-parallel-testing-enabled NO",
		]) {
			assert.ok(scaffold.includes(fragment), fragment);
		}
		assert.match(
			scaffold,
			/SwiftLint\/releases\/download\/[0-9]+\.[0-9]+\.[0-9]+\/portable_swiftlint\.zip/,
			"the archive URL must pin a semantic SwiftLint release without pinning the test to that release",
		);
		assert.match(
			scaffold,
			/expected_hash="[a-f0-9]{64}"/,
			"the archive must carry a pinned SHA-256 without pinning the test to that digest",
		);
		const bootStart = scaffold.indexOf("- name: Start iPhone simulator boot");
		const install = scaffold.indexOf("- name: Install pinned SwiftLint");
		const checksum = scaffold.indexOf("shasum -a 256 -c -");
		const extract = scaffold.indexOf("unzip -q -o");
		const lint = scaffold.indexOf("- name: Lint Swift source");
		const build = scaffold.indexOf("- name: Build the Swift scaffold for testing");
		const bootFinish = scaffold.indexOf("- name: Finish iPhone simulator setup");
		const unitRun = scaffold.indexOf("- name: Test Swift unit contracts");
		const uiRun = scaffold.indexOf("- name: Test Swift UI automation");
		assert.ok(
			bootStart >= 0 &&
				install > bootStart &&
				checksum > install &&
				extract > checksum &&
				lint > extract &&
				build > lint &&
				bootFinish > build &&
				unitRun > bootFinish &&
				uiRun > unitRun,
		);
		for (const fragment of ["xcodebuild build-for-testing", "xcodebuild test-without-building"]) {
			assert.ok(scaffold.includes(fragment), fragment);
		}
	});

	test("queue perushim and native audio producers have matching required gates", () => {
		assert.ok(
			job("perushim_data").includes(
				"(github.event_name == 'merge_group' && needs.determine_changes.outputs.perushim_pipeline_ci_changed == 'true')",
			),
		);
		for (const name of ["app_ios_ci", "app_ios_swift_ci", "app_ios_swift_linux_ci"]) {
			assert.ok(
				condition(name).includes(
					"(github.event_name == 'pull_request' || github.event_name == 'merge_group')",
				),
				name,
			);
		}
		const prerequisites = job("cross_module_ci")
			.split("        run: |\n")[1]
			.split("\n      - name: Checkout")[0]
			.split("\n")
			.map((line) => line.slice(10))
			.join("\n");
		const bash =
			process.platform === "win32"
				? join(
						process.env.ProgramFiles ?? "C:\\Program Files",
						"Git",
						"bin",
						"bash.exe",
					)
				: "bash";
		const scenarios: { label: string; succeeds: boolean; script: string }[] =
			[];
		const evaluate = (
			event: string,
			failedJob?: string,
			ciChanged = true,
			baselineAvailable = true,
			succeeds = false,
			apiVersion = "0.1.96",
			prerequisiteSource = prerequisites,
			expiredMobileBaseline?: "android" | "ios",
			pr = { headRepo: "test/repo", authorLogin: "maintainer" },
		) => {
			const script = prerequisiteSource.replace(
				/\$\{\{ ([^}]+) \}\}/g,
				(_match, expression: string) => {
					if (expression === "github.event_name") return event;
					if (expression === "github.repository") return "test/repo";
					if (expression === "github.event.pull_request.head.repo.full_name")
						return pr.headRepo;
					if (expression.endsWith(".result")) {
						return expression === `needs.${failedJob}.result`
							? "skipped"
							: "success";
					}
					if (expression === "needs.package_api.outputs.module_version")
						return apiVersion;
					if (expression === "needs.package_admin.outputs.module_version")
						return "0.1.96";
					if (expression.includes("_ci_changed")) return String(ciChanged);
					if (expression.includes("_module_changed")) return "false";
					if (expression.includes(".outputs.is_"))
						return String(baselineAvailable);
					// These scenarios exercise code/queue changes; docs_only and
					// renovate_config_only stay false so the docs-gated suite
					// checks still evaluate (#3621, #3795).
					if (
						expression === "needs.determine_changes.outputs.docs_only" ||
						expression ===
							"needs.determine_changes.outputs.renovate_config_only"
					)
						return "false";
					throw new Error(`Unexpected prerequisite expression: ${expression}`);
				},
			);
			scenarios.push({
				label: `${event}/${failedJob ?? "all"}`,
				succeeds,
				script: [
					`GITHUB_REF=${event === "push" || event === "workflow_dispatch" ? "refs/heads/master" : "refs/pull/123/merge"}`,
					"GITHUB_REPOSITORY=test/repo",
					`PR_HEAD_REPO=${pr.headRepo}`,
					`PR_AUTHOR_LOGIN='${pr.authorLogin}'`,
					`RELEASE_WEBSITE_PACKAGE_RESULT=${failedJob === "package_website" ? "skipped" : "success"}`,
					`PREVIEW_WEBSITE_PACKAGE_RESULT=${failedJob === "package_website_preview" ? "skipped" : "success"}`,
					"RELEASE_WEBSITE_PACKAGE_VERSION=0.2.600",
					"PREVIEW_WEBSITE_PACKAGE_VERSION=0.2.600",
					`RUN_APP_ANDROID_E2E=${ciChanged || !baselineAvailable || expiredMobileBaseline === "android"}`,
					`RUN_APP_IOS_E2E=${ciChanged || !baselineAvailable || expiredMobileBaseline === "ios"}`,
					script,
				].join("\n"),
			});
		};
		evaluate("merge_group", undefined, true, true, true);
		evaluate("merge_group", undefined, true, true, false, "");
		assert.throws(
			() =>
				evaluate(
					"merge_group",
					undefined,
					true,
					true,
					false,
					undefined,
					`${prerequisites}\n\${{ needs.unknown.outputs.module_version }}`,
				),
			/Unexpected prerequisite expression/,
		);
		for (const name of [
			"website_performance",
			"website_e2e",
			"api_e2e",
			"app_ci",
			"admin_ci",
			"bulletin_ci",
			"data_ci",
			"app_mobile_e2e",
			"app_ios_ci",
			"app_ios_swift_ci",
			"app_ios_swift_linux_ci",
			"perushim_data",
			"package_windows_pr",
			"package_api",
			"package_website_preview",
			"package_bulletin",
			"package_admin",
			"validate_website_architectures",
			"validate_api_architectures",
			"validate_admin_architectures",
			"recitation_ci",
			"database_backups",
			"transcription_ci",
			"native_android_ci",
			"deploy_verifier",
			"calendar_pdf_artifacts",
		]) {
			evaluate("merge_group", name);
		}
		// The signed iOS distribution gates the pull request, not the queue.
		evaluate("merge_group", "package_ios_pr", true, true, true);
		evaluate("pull_request", "package_ios_pr");
		evaluate("pull_request", "package_windows_pr");
		for (const pr of [
			{ headRepo: "fork/repo", authorLogin: "contributor" },
			{ headRepo: "test/repo", authorLogin: "dependabot[bot]" },
		]) {
			evaluate(
				"pull_request", "package_ios_pr", true, true, true,
				undefined, undefined, undefined, pr,
			);
			evaluate(
				"pull_request", "package_windows_pr", true, true, false,
				undefined, undefined, undefined, pr,
			);
		}
		for (const name of [
			"package_ios_pr",
			"package_windows_pr",
			"app_mobile_e2e",
			"database_backups",
			"transcription_ci",
		]) {
			evaluate("pull_request", name, false, true, true);
		}
		evaluate("pull_request", "app_mobile_e2e", false, false);
		for (const platform of ["android", "ios"] as const) {
			evaluate("pull_request", "app_mobile_e2e", false, true, false, undefined, undefined, platform);
		}
		// Baseline recovery alone never selects the PR native-audio producer.
		evaluate("pull_request", "app_ios_ci", false, false, true);
		evaluate("pull_request", "app_ios_swift_ci");
		evaluate("pull_request", "app_ios_swift_linux_ci");
		evaluate("pull_request", "app_ios_swift_linux_ci", false, true, true);
		for (const event of ["push", "workflow_dispatch"]) {
			for (const name of ["app_ios_ci", "app_ios_swift_ci", "app_ios_swift_linux_ci", "perushim_data"]) {
				evaluate(event, name, true, true, true);
			}
		}
		// Run the real shell gates in isolated subshells without paying native Bash
		// startup once for each scenario, which exceeded the unchanged 5s deadline.
		const result = spawnSync(bash, ["--noprofile", "--norc", "-s"], {
			input: scenarios
				.map(
					({ script }, index) =>
						`( set -e\n${script}\n)\nprintf 'GATE_RESULT_${index}=%s\\n' "$?"`,
				)
				.join("\n"),
			encoding: "utf8",
		});
		assert.ifError(result.error);
		assert.equal(result.status, 0, result.stdout + result.stderr);
		const outcomes = [...result.stdout.matchAll(/^GATE_RESULT_(\d+)=(\d+)$/gm)];
		assert.equal(
			outcomes.length,
			scenarios.length,
			result.stdout + result.stderr,
		);
		for (const [index, scenario] of scenarios.entries()) {
			assert.equal(Number(outcomes[index][1]), index);
			assert.equal(
				Number(outcomes[index][2]) === 0,
				scenario.succeeds,
				`${scenario.label}: ${result.stdout}${result.stderr}`,
			);
		}
	});

	test("queue validation cannot run production website packaging or release jobs", () => {
		const releasePackage = condition("package_website");
		assert.match(releasePackage, /github\.ref == 'refs\/heads\/master'/);
		assert.match(releasePackage, /github\.event_name == 'push'/);
		assert.doesNotMatch(releasePackage, /pull_request|merge_group/);
		assert.match(condition("package_website_preview"), /github\.event_name == 'merge_group'/);
		for (const name of [
			"release_website",
			"release_api",
			"release_app",
			"release_admin",
			"release_bulletin",
			"release_data",
		]) {
			assert.ok(condition(name).includes("github.event_name == 'push'"), name);
			assert.ok(
				condition(name).includes(
					"needs.setup_env.outputs.is_master_branch == 'true'",
				),
				name,
			);
		}
		assert.ok(
			ci.includes(
				`IS_MASTER_BRANCH: \${{ github.ref == format('refs/heads/{0}', github.event.repository.default_branch) }}`,
			),
		);
	});
});

const livePublisherSource = readFileSync(
	new URL("../../../data/annotations/publish.py", import.meta.url),
	"utf8",
);
// Frozen historical input from 4c99f0eff051eb050db713e989c2ea3107c58d9a.
// The production proof deliberately pins this exact body. New publisher
// implementations must fail closed until independently audited; building
// positive fixtures from today's live source would contradict that contract.
const publisherSource = readFileSync(
	new URL("./fixtures/publish-audited-body.py.fixture", import.meta.url),
	"utf8",
).replace(
	"node devops/export-tanahpedia-articles.mts",
	"node --import tsx devops/export-tanahpedia-articles.mts",
);
const correctedPublisher = publisherSource.replace(
	"node --import tsx devops/export-tanahpedia-articles.mts",
	"node devops/export-tanahpedia-articles.mts",
);
const publisherDocEnd = publisherSource.indexOf('\n"""') + 4;
assert.ok(publisherDocEnd > 3);
const publisherBody = publisherSource.slice(publisherDocEnd);

function astDocProof(before: string, after: string): boolean {
	const result = execFileSync(
		DOCSTRING_PYTHON,
		[
			"-I",
			"-S",
			fileURLToPath(new URL("./publish-docstring-proof.py", import.meta.url)),
		],
		{
			input: JSON.stringify({
				base: Buffer.from(before).toString("base64"),
				head: Buffer.from(after).toString("base64"),
			}),
			encoding: "utf8",
		},
	);
	return result.trim() === "true";
}

describe("publisher docstring AST proof", () => {
	test("historical fixture retains the exact independently audited body", () => {
		assert.equal(
			createHash("sha256").update("\0").update(publisherBody).digest("hex"),
			"5501f7b400931ef2ddd959a0ce4e49184e66c90e60c80604ec230266aca9b107",
		);
	});

	test("actual publisher help documents commands from the repository root", () => {
		const root = fileURLToPath(new URL("../../../", import.meta.url));
		const help = execFileSync(
			DOCSTRING_PYTHON,
			[
				fileURLToPath(
					new URL("../../../data/annotations/publish.py", import.meta.url),
				),
				"--help",
			],
			{ cwd: root, encoding: "utf8" },
		);
		assert.match(help, /Gated production run from the repository root/);
		assert.match(help, /node devops\/export-tanahpedia-articles\.mts/);
		assert.match(help, /python data\/annotations\/publish\.py --pasuk-out/);
		assert.doesNotMatch(help, /--import tsx|python publish\.py/);
	});

	test("requires the real standard-library interpreter used by CI", () => {
		assert.match(
			execFileSync(DOCSTRING_PYTHON, ["-I", "-S", "--version"], {
				encoding: "utf8",
			}),
			/Python 3\./,
		);
	});
	for (const [label, doc] of [
		[
			"native Node command",
			correctedPublisher.slice(0, correctedPublisher.indexOf('\n"""') + 4),
		],
		["UTF8 columns", '"""תיעוד יצוא ללא שינוי בקוד"""'],
		[
			"CRLF docstring",
			publisherSource.slice(0, publisherDocEnd).split("\n").join("\r\n"),
		],
		[
			"escaped delimiter",
			String.raw`"""Text with an escaped delimiter \""" remains documentation.
"""`,
		],
		["implicit literal concatenation", '"""First part""" """second part"""'],
	]) {
		test("accepts only the leading documentation change: " + label, () => {
			assert.equal(astDocProof(publisherSource, doc + publisherBody), true);
		});
	}
	for (const [label, source] of [
		["missing docstring", publisherBody],
		["unterminated docstring", '"""not closed'],
		["computed expression", '"""one""" + """two"""' + publisherBody],
		["f-string expression", 'f"""not a module docstring"""' + publisherBody],
		["bytes expression", 'b"""not text"""' + publisherBody],
		["invalid Python", correctedPublisher + "\nif (\n"],
		[
			"body code",
			correctedPublisher +
				"\nraise RuntimeError('must never execute source')\n",
		],
		[
			"body comment",
			correctedPublisher +
				"\n# Source outside the module docstring stays delivery-affecting.\n",
		],
	]) {
		test("retains delivery for " + label, () =>
			assert.equal(astDocProof(publisherSource, source), false),
		);
	}
	test("requires the audited body even when both revisions share a new __doc__ consumer", () => {
		const consumption = "\nPAYLOAD = __doc__\n";
		assert.equal(
			astDocProof(
				publisherSource + consumption,
				correctedPublisher + consumption,
			),
			false,
		);
	});
	test("preserves all source bytes outside the docstring, including line endings", () => {
		assert.equal(
			astDocProof(publisherSource, correctedPublisher.split("\n").join("\r\n")),
			false,
		);
	});
});

function publisherFixture(
	t: TestContext,
	{
		before = publisherSource,
		after = correctedPublisher,
		extra = [],
		modeChange = false,
		shallow = true,
	}: {
		before?: string | null;
		after?: string | null;
		extra?: string[];
		modeChange?: boolean;
		shallow?: boolean;
	} = {},
) {
	const root = mkdtempSync(join(tmpdir(), "publisher-routing-"));
	t.after(() => {
		assert.equal(dirname(root), tmpdir());
		rmSync(root, { recursive: true, force: true });
	});
	const work = join(root, "work"),
		origin = join(root, "origin.git"),
		clone = join(root, "clone");
	const git = (cwd: string, ...args: string[]) =>
		execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
	const write = (path: string, body: string) => {
		mkdirSync(dirname(join(work, path)), { recursive: true });
		writeFileSync(join(work, path), body);
	};
	mkdirSync(work);
	git(work, "init", "--quiet", "--initial-branch=master");
	git(work, "config", "user.name", "CI fixture");
	git(work, "config", "user.email", "ci-fixture@example.invalid");
	git(work, "config", "core.autocrlf", "false");
	write("README.md", "initial history\n");
	git(work, "add", ".");
	git(work, "commit", "--quiet", "-m", "Root history");
	write("README.md", "source-proof fixture\n");
	if (before !== null) write(PUBLISH_SOURCE_PATH, before);
	git(work, "add", ".");
	git(work, "commit", "--quiet", "-m", "Base source");
	const baseSha = git(work, "rev-parse", "HEAD");
	if (after === null) rmSync(join(work, PUBLISH_SOURCE_PATH));
	else write(PUBLISH_SOURCE_PATH, after);
	for (const path of extra) write(path, "changed input\n");
	git(work, "add", ".");
	if (modeChange) git(work, "update-index", "--chmod=+x", PUBLISH_SOURCE_PATH);
	git(work, "commit", "--quiet", "--allow-empty", "-m", "Head source");
	const headSha = git(work, "rev-parse", "HEAD");
	git(root, "clone", "--quiet", "--no-local", "--bare", work, origin);
	git(origin, "config", "uploadpack.allowAnySHA1InWant", "true");
	git(
		root,
		"clone",
		"--quiet",
		...(shallow ? ["--depth=1"] : []),
		`file://${origin.split("\\").join("/")}`,
		clone,
	);
	return {
		root,
		clone,
		baseSha,
		headSha,
		git: (...args: string[]) => git(clone, ...args),
		run: () => {
			const eventPath = join(root, "event.json"),
				outputPath = join(root, "output.txt");
			writeFileSync(eventPath, JSON.stringify({ before: baseSha }));
			const changes = main(
				{
					GITHUB_EVENT_NAME: "push",
					GITHUB_EVENT_PATH: eventPath,
					GITHUB_OUTPUT: outputPath,
				},
				clone,
			);
			return { changes, output: readFileSync(outputPath, "utf8") };
		},
	};
}

describe("publisher docstring release routing", () => {
	test("keeps normal delivery for a doc edit on the live unaudited publisher body", (t) => {
		const liveDocEnd = livePublisherSource.indexOf('\n"""') + 4;
		assert.ok(liveDocEnd > 3);
		const fixture = publisherFixture(t, {
			before: livePublisherSource,
			after:
				'"""Updated documentation for the current publisher."""' +
				livePublisherSource.slice(liveDocEnd),
		});
		assert.equal(
			isPublishDocstringOnlyChange({ ...fixture, cwd: fixture.clone }),
			false,
		);
		assert.deepEqual(fixture.run().changes.data, {
			module_changed: true,
			ci_changed: false,
		});
	});

	test("uses immutable base/head blobs in a shallow checkout and selects checks only", (t) => {
		const fixture = publisherFixture(t);
		assert.equal(fixture.git("rev-parse", "--is-shallow-repository"), "true");
		// Uncommitted code is deliberately unrelated: proof must use the tested Git blobs.
		writeFileSync(
			join(fixture.clone, PUBLISH_SOURCE_PATH),
			"raise RuntimeError('working tree is not the source')\n",
		);
		const { changes, output } = fixture.run();
		assert.deepEqual(changes.data, { module_changed: false, ci_changed: true });
		assert.match(output, /^data_module_changed=false$/m);
		assert.match(output, /^data_ci_changed=true$/m);
		assert.match(output, /^data_deploy_changed=false$/m);
		assert.match(output, /^data_schema_only_changed=false$/m);
		assert.equal(fixture.git("rev-parse", "--is-shallow-repository"), "true");
	});
	for (const [label, options] of [
		["deleted source", { after: null }],
		["new source", { before: null }],
		["file mode change", { modeChange: true }],
		["changed implementation", { after: correctedPublisher + "\nVALUE = 1\n" }],
		[
			"ambiguous expression",
			{ after: '"""one""" + """two"""' + publisherBody },
		],
	] as const) {
		test("keeps normal delivery for " + label, (t) => {
			const fixture = publisherFixture(t, options);
			assert.equal(
				isPublishDocstringOnlyChange({ ...fixture, cwd: fixture.clone }),
				false,
			);
			assert.deepEqual(fixture.run().changes.data, {
				module_changed: true,
				ci_changed: false,
			});
		});
	}
	test("missing interpreter or unreadable immutable blob cannot prove a safe exclusion", (t) => {
		const fixture = publisherFixture(t);
		assert.equal(
			isPublishDocstringOnlyChange({
				...fixture,
				cwd: fixture.clone,
				python: join(fixture.root, "missing-python"),
			}),
			false,
		);
		assert.equal(
			isPublishDocstringOnlyChange({
				...fixture,
				cwd: fixture.clone,
				baseSha: "0".repeat(40),
			}),
			false,
		);
	});
	for (const [label, extra, schemaOnly, pipeline] of [
		[
			"manual migration",
			"data/mysql/tanahpedia_alter_mention_decoration.sql",
			true,
			false,
		],
		[
			"real SQL payload",
			"data/mysql/tanah_sefarim_and_perakim_data.sql",
			false,
			false,
		],
		[
			"real pipeline source",
			"data/sefaria/pipelines/perushim-view/src/main.rs",
			false,
			true,
		],
	] as const) {
		test("preserves " + label + " alongside a proven docstring change", (t) => {
			const fixture = publisherFixture(t, { extra: [extra] });
			const { changes, output } = fixture.run();
			assert.deepEqual(changes.data, {
				module_changed: true,
				ci_changed: true,
			});
			assert.equal(changes.perushim_pipeline.module_changed, pipeline);
			assert.ok(
				output
					.split(/\r?\n/)
					.includes(`data_schema_only_changed=${schemaOnly}`),
			);
		});
	}
	test("helper and regression edits select the required data checks without delivery", () => {
		for (const file of [
			"devops/github/ci/publish-docstring.mts",
			"devops/github/ci/publish-docstring-proof.py",
			"devops/github/ci/determine-changes.test.ts",
		]) {
			assert.deepEqual(
				detectChanges([file]).data,
				{ module_changed: false, ci_changed: true },
				file,
			);
			assert.equal(isDataDeployChange([file]), false);
		}
	});
});

describe("existing full Git history", () => {
	for (const kind of ["sha", "parent", "branch"] as const) {
		test("stays full when resolving " + kind + " event bases", (t) => {
			const fixture = publisherFixture(t, { shallow: false });
			const count = fixture.git("rev-list", "--count", "HEAD");
			assert.equal(
				fixture.git("rev-parse", "--is-shallow-repository"),
				"false",
			);
			const base =
				kind === "sha"
					? { kind, sha: fixture.baseSha }
					: kind === "branch"
						? { kind, branch: "master" }
						: { kind };
			listChangedFiles(base, fixture.clone);
			assert.equal(
				fixture.git("rev-parse", "--is-shallow-repository"),
				"false",
			);
			assert.equal(fixture.git("rev-list", "--count", "HEAD"), count);
		});
	}
});
