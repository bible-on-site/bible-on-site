import { expect, test } from "../util/playwright/test-fixture";
import { turnContentIsVisible } from "../util/turn-probe";
import {
	collectTurnVisibilityProbeEvidence,
	installTurnVisibilityProbe,
} from "../util/turn-visibility-diagnostics";

test.describe("turn visibility diagnostics", () => {
	test("collects passive browser evidence without changing the visibility predicate", async ({
		page,
	}) => {
		await page.setContent(`
<div class="he-book">
	<div class="page current-page" data-page-index="1"><div class="flipbook-page-content">אלה תולדות השמים</div></div>
	<div class="page current-page" data-page-index="2"><div class="flipbook-page-content">ובריאת האדם</div></div>
</div>`);
		await page.evaluate(installTurnVisibilityProbe);
		await page.evaluate(
			() =>
				new Promise<void>((resolve) => {
					requestAnimationFrame(() => resolve());
				}),
		);

		expect(await page.evaluate(turnContentIsVisible, {})).toBe(true);
		const evidence = await page.evaluate(
			collectTurnVisibilityProbeEvidence,
			true,
		);

		expect(evidence.probePresent).toBe(true);
		expect(evidence.probe?.rafCallbackCount).toBeGreaterThan(0);
		expect(evidence.probe?.predicateCount).toBe(1);
		expect(evidence.probe?.predicateLastResult).toBe(true);
		expect(evidence.probe?.lastPredicateSnapshot?.contentVisible).toBe(true);
		expect(evidence.finalSnapshot?.contentVisible).toBe(true);
		expect(evidence.finalSnapshot?.pages).toHaveLength(2);
		expect(
			await page.evaluate(() => window.__seferTurnVisibilityProbe),
		).toBeUndefined();
	});
});
