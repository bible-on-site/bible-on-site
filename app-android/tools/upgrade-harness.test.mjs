import assert from "node:assert/strict";
import { test } from "node:test";
import { expectedAdoptedPreferences, validateAdoptedPreferences, validateReport } from "./upgrade-harness.mjs";

const applicationId = "com.tanah.daily929.dev.upgrade";
const report = {
	schemaVersion: 1,
	probe: "legacy-migration",
	applicationId,
	status: "success",
	preferencesFile: "shared_prefs/com.tanah.daily929_preferences.xml",
	bookmarkNamesFile: "files/bookmarked-perek-names.json",
	preferencesFilePresent: true,
	bookmarkNamesFilePresent: false,
};
const offlineState = {
	perekToLoad: 1,
	lastLearntPerek: 154,
	bookmarkedPerakim: [2, 154],
	bookmarkedPerekNames: { 2: "קיים", 154: "סימניה ללא רשת" },
	bookmarkNamesRequireFileMigration: true,
};
const scenario = { bookmarkNamesFixture: null, expectedState: offlineState };
const scenarioName = "offline-local-state";

test("accepts a complete offline donor state in the expected sandbox", () => {
	validateReport(
		scenarioName,
		scenario,
		{ ...report, state: { ...offlineState } },
		applicationId,
	);
});

test("rejects a successful-looking report after dropping offline bookmark edits", () => {
	assert.throws(
		() =>
			validateReport(
				scenarioName,
				scenario,
				{
					...report,
					state: {
						...offlineState,
						bookmarkedPerakim: [2],
						bookmarkedPerekNames: { 2: "קיים" },
					},
				},
				applicationId,
			),
		/offline-local-state migrated state/,
	);
});

test("rejects a report from a fresh sandbox instead of the upgraded donor", () => {
	assert.throws(
		() =>
			validateReport(
				scenarioName,
				scenario,
				{
					...report,
					applicationId: "com.tanah.daily929.dev",
					state: offlineState,
				},
				applicationId,
			),
		/report application id/,
	);
});

test("rejects a report with no donor preference file even if the state matches", () => {
	assert.throws(
		() =>
			validateReport(
				scenarioName,
				scenario,
				{ ...report, preferencesFilePresent: false, state: offlineState },
				applicationId,
			),
		/staged preferences presence/,
	);
});

test("accepts the adopted durable-state dimensions off the live store", () => {
	validateAdoptedPreferences({ adoptedPreferences: { ...expectedAdoptedPreferences } });
});

test("rejects adoption when the upgrade loses a donor font size", () => {
	assert.throws(
		() =>
			validateAdoptedPreferences({
				adoptedPreferences: { ...expectedAdoptedPreferences, fontFactor: 1.0 },
			}),
		/typed preference surface/,
	);
});

test("rejects adoption when masking customs reset to defaults", () => {
	assert.throws(
		() =>
			validateAdoptedPreferences({
				adoptedPreferences: { ...expectedAdoptedPreferences, divineNameMaskingEnabled: true },
			}),
		/typed preference surface/,
	);
});

test("rejects adoption when audio settings reset to defaults", () => {
	assert.throws(
		() =>
			validateAdoptedPreferences({
				adoptedPreferences: { ...expectedAdoptedPreferences, recitationSpeed: 1.0 },
			}),
		/typed preference surface/,
	);
});
