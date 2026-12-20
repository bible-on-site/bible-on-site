import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { createServer } from "node:http";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import type { Locator, Page, TestInfo } from "@playwright/test";
import mysql, { type RowDataPacket } from "mysql2/promise";
import { allowLoopbackMysqlPublicKeyRetrieval } from "../../../shared/mysql/loopback-auth";
import { canonicalJson } from "../../src/lib/canonical-json";
import { CONTRIBUTION_API_VERSION } from "../../src/lib/tanahpedia/contribution-api";
import { CONTRIBUTION_RECORDS } from "../../src/lib/tanahpedia/contribution-records";
import {
	FAMILY_PARENT_CHILD_RELATIONSHIP_TYPES,
	FAMILY_UNION_TYPES,
} from "../../src/server/tanahpedia/family-api-spec";
import { contributionReviewerDatabase } from "../util/contribution-reviewer-fixture";
import { expect, test } from "../util/test-fixture";

async function capture(
	page: Page,
	info: TestInfo,
	name: string,
	focus?: Locator,
) {
	const path = info.outputPath(`${name}.png`);
	const style = ".TanStackRouterDevtools { display: none !important; }";
	if (focus) {
		await focus.screenshot({ path, style });
	} else {
		await page.evaluate(() => window.scrollTo(0, 0));
		await page.screenshot({ path, fullPage: true, style });
	}
	await info.attach(name, { path, contentType: "image/png" });
}

/** Reads the created contribution id from either legacy queue URLs or the
 * canonical numbered detail routes, resolving the number through the store. */
async function createdContributionId(page: Page): Promise<string> {
	const url = new URL(page.url());
	const direct = url.searchParams.get("id");
	if (direct) return direct;
	const match = url.pathname.match(/^\/(issue|pr)\/(\d+)/);
	if (!match) throw new Error("Created contribution URL missing");
	const database = new URL(process.env.DB_URL ?? "");
	database.searchParams.delete("ssl-mode");
	const connection = await mysql.createConnection({
		uri: database.toString(),
		...allowLoopbackMysqlPublicKeyRetrieval(database.hostname),
	});
	try {
		const [rows] = await connection.execute<RowDataPacket[]>(
			"SELECT id FROM tanahpedia_contribution WHERE number = ?",
			[Number(match[2])],
		);
		const id = rows[0]?.id as string | undefined;
		if (!id) throw new Error("Created contribution row missing");
		return id;
	} finally {
		await connection.end();
	}
}

test.describe("Issues and typed pull requests", () => {
	test("registers and configures a versioned agent on an existing runtime", async ({
		page,
	}, testInfo) => {
		const name = `סוכן בדיקה ${randomUUID()}`;
		await page.goto("/contribution-agents");
		await expect(
			page.getByRole("article", { name: "Local LLM", exact: true }),
		).toBeVisible();
		const install = page.getByRole("form", {
			name: "התקנת הגדרת סוכן",
			exact: true,
		});
		await install.getByLabel("שם הסוכן", { exact: true }).fill(name);
		await install.getByLabel("מודל", { exact: true }).fill("test-local");
		await install
			.getByRole("button", { name: "התקנת הגדרה", exact: true })
			.click();
		const agent = page.getByRole("article", { name, exact: true });
		await expect(agent).toBeVisible();
		await expect(
			agent.getByText("ההוראות והכלים מעודכנים", { exact: true }),
		).toBeVisible();
		await agent.getByLabel("סוכן פעיל", { exact: true }).uncheck();
		await agent
			.getByRole("button", { name: "שמירת הגדרות הסוכן", exact: true })
			.click();
		await expect(
			agent.getByText("הגדרת הסוכן עודכנה", { exact: true }),
		).toBeVisible();
		await page.reload();
		await expect(agent.getByLabel("מודל", { exact: true })).toHaveValue(
			"test-local",
		);
		await expect(
			agent.getByLabel("סוכן פעיל", { exact: true }),
		).not.toBeChecked();
		await capture(page, testInfo, "versioned-agent-configuration");
		await page.setViewportSize({ width: 390, height: 844 });
		await capture(page, testInfo, "versioned-agent-configuration-mobile");
		expect(
			await page.evaluate(
				() => document.documentElement.scrollWidth <= innerWidth,
			),
		).toBe(true);
	});
	const categoryKind = (page: Page) =>
		page.getByRole("combobox", { name: "סוג שינוי", exact: true });

	async function startCategoryDraft(
		page: Page,
		category: string,
		citation: string,
	) {
		const title = `${category} - ${randomUUID().slice(0, 8)}`;
		await page.goto("/pull-requests?id=new");
		await page.getByLabel("כותרת", { exact: true }).fill(title);
		await page
			.getByLabel("תיאור", { exact: true })
			.fill("נתוני בדיקה לסקירה בלבד. אין למזג תוכן זה.");
		await page
			.getByRole("button", { name: "+ הוספת מקור", exact: true })
			.click();
		await page.getByLabel("הפניה למקור", { exact: true }).fill(citation);
		return title;
	}

	async function selectFirstCategoryOption(page: Page, label: string) {
		const select = page.getByRole("combobox", { name: label, exact: true });
		const id = await select
			.locator('option[value]:not([value=""])')
			.first()
			.getAttribute("value");
		if (!id) throw new Error(`Missing fixture for ${label}`);
		await select.selectOption(id);
		return id;
	}

	async function fillCategoryAlias(page: Page, alias: string) {
		await page.getByLabel("כינוי", { exact: true }).fill(alias);
		await page
			.getByRole("button", { name: "הוספת יעד לכינוי", exact: true })
			.click();
		await selectFirstCategoryOption(page, "ערך יעד 1");
	}

	async function reviewCategoryDraft(page: Page, title: string, count: number) {
		await page.getByRole("button", { name: "פתיחת PR", exact: true }).click();
		await expect(page.getByRole("heading", { level: 1 })).toContainText(title);
		await page
			.getByRole("tab", { name: `שינויים ${count}`, exact: true })
			.click();
		await expect(page.locator(".contribution-diff")).toHaveCount(count);
		await expect(
			page.getByRole("button", { name: "מיזוג PR", exact: true }),
		).toBeDisabled();
	}

	test("reviews typed dates and names for one person and rejects unrelated objects", async ({
		page,
	}, testInfo) => {
		const title = await startCategoryDraft(page, "תאריך ושם", "בראשית יא כו");
		for (const key of Object.keys(CONTRIBUTION_RECORDS))
			await expect(
				categoryKind(page).first().locator(`option[value="${key}"]`),
			).toHaveCount(1);
		await categoryKind(page).first().selectOption("person_birth_date");
		const person = await selectFirstCategoryOption(page, "איש");
		await page.getByLabel("שנה - תאריך לידה", { exact: true }).fill("1948");
		await page
			.getByLabel("חודש - תאריך לידה", { exact: true })
			.selectOption("1");
		await page.getByLabel("יום - תאריך לידה", { exact: true }).fill("2");
		await capture(
			page,
			testInfo,
			"category-hebrew-date-form",
			page.locator(".contribution-change-fields").first(),
		);
		const addChange = page.getByRole("button", {
			name: "+ הוספת שינוי",
			exact: true,
		});
		await addChange.click();
		await categoryKind(page).nth(1).selectOption("person_name");
		await page
			.getByRole("combobox", { name: "איש", exact: true })
			.nth(1)
			.selectOption(person);
		await page.getByLabel("שם", { exact: true }).fill("כינוי בדיקה");

		await addChange.click();
		await categoryKind(page).nth(2).selectOption("alias_mapping");
		await fillCategoryAlias(page, `כינוי-בדיקה-${randomUUID().slice(0, 8)}`);
		await page.getByRole("button", { name: "פתיחת PR", exact: true }).click();
		await expect(page.getByRole("alert")).toHaveText(
			"כל PR חדש יכול לשנות מושא אחד בלבד",
		);
		await page
			.getByRole("button", { name: "הסרת שינוי", exact: true })
			.last()
			.click();

		await reviewCategoryDraft(page, title, 2);
		await expect(page.locator(".contribution-diffs")).toContainText(
			"2 תשרי 1948",
		);
		await expect(page.locator(".contribution-diffs")).toContainText(
			"כינוי בדיקה",
		);
		await capture(page, testInfo, "category-person-diff");
		await page
			.getByRole("button", { name: "סגירה ללא מיזוג", exact: true })
			.click();
	});

	test("reviews a typed source reference in its own proposal", async ({
		page,
	}, testInfo) => {
		const title = await startCategoryDraft(page, "מקור מובנה", "בראשית א א");
		await categoryKind(page).selectOption("source_reference");
		await selectFirstCategoryOption(page, "הטענה או היישות");
		await page
			.getByRole("searchbox", { name: "פרק - חיפוש", exact: true })
			.fill("בראשית א");
		const chapter = page.getByRole("combobox", { name: "פרק", exact: true });
		await expect(chapter.locator('option[value="1"]')).toHaveCount(1);
		await chapter.selectOption("1");
		await page.getByLabel("פסוק", { exact: true }).fill("1");
		await reviewCategoryDraft(page, title, 1);
		await expect(page.locator(".contribution-diffs")).toContainText("בראשית א");
		await capture(page, testInfo, "category-source-diff");
		await page
			.getByRole("button", { name: "סגירה ללא מיזוג", exact: true })
			.click();
	});

	test("reviews typed alias routing in its own proposal", async ({
		page,
	}, testInfo) => {
		const title = await startCategoryDraft(
			page,
			"הפניית כינוי",
			"בראשית יא כו",
		);
		const alias = `כינוי-בדיקה-${randomUUID().slice(0, 8)}`;
		await categoryKind(page).selectOption("alias_mapping");
		await fillCategoryAlias(page, alias);
		await reviewCategoryDraft(page, title, 1);
		await expect(page.locator(".contribution-diffs")).toContainText(alias);
		await capture(page, testInfo, "category-alias-diff");
		await page
			.getByRole("button", { name: "סגירה ללא מיזוג", exact: true })
			.click();
	});

	async function setPlaceReviewFixtureAuthor(
		reviewerDatabase: URL,
		page: Page,
		title: string,
	) {
		const id = await createdContributionId(page);
		const agent = JSON.stringify({
			id: "e2e-place-agent",
			name: "Local LLM",
			kind: "local_llm",
			isDoradsoft: false,
		});
		reviewerDatabase.searchParams.delete("ssl-mode");
		const connection = await mysql.createConnection({
			uri: reviewerDatabase.toString(),
			...allowLoopbackMysqlPublicKeyRetrieval(reviewerDatabase.hostname),
		});
		try {
			// Treat the fixture as a proposal from an agent so reviewer approval is required.
			const [result] = await connection.execute<mysql.ResultSetHeader>(
				"UPDATE tanahpedia_contribution SET data=JSON_SET(data,'$.author',CAST(? AS JSON),'$.revisionAuthor',CAST(? AS JSON)),version=version+1 WHERE id=? AND title=? AND kind='pr' AND state='open'",
				[agent, agent, id, title],
			);
			expect(result.affectedRows).toBe(1);
		} finally {
			await connection.end();
		}
		await page.reload();
	}

	async function createRamesesProposal(
		page: Page,
		title: string,
		includeSecondOccurrence = false,
	) {
		await page.goto("/?tab=prs&id=new");
		await page.getByLabel("כותרת", { exact: true }).fill(title);
		await page
			.getByLabel("תיאור", { exact: true })
			.fill("ערך בדיקה עם קישורי מילים במקרא.");
		await page
			.getByRole("button", { name: "+ הוספת מקור", exact: true })
			.click();
		await page.getByLabel("הפניה למקור", { exact: true }).fill("שמות א יא");
		await page
			.getByRole("combobox", { name: "סוג שינוי", exact: true })
			.selectOption("place_profile");
		await page.getByLabel("כותרת הערך", { exact: true }).fill("רעמסס");
		await page
			.getByLabel("כתובת הערך", { exact: true })
			.fill(`test-rameses-${randomUUID()}`);
		await page.getByLabel("שם המקום", { exact: true }).fill("רעמסס");
		const occurrences = [["51", "11", "14", "רַעַמְסֵֽס׃"]];
		if (includeSecondOccurrence) occurrences.push(["62", "37", "3", "מֵרַעְמְסֵ֖ס"]);
		for (const [chapter, verse, index, word] of occurrences) {
			await page
				.getByRole("button", { name: "+ הוספת מופע", exact: true })
				.click();
			const span = page
				.getByRole("group", { name: /^מופעים במקרא/ })
				.locator("details")
				.last();
			for (const [label, value] of [
				["מזהה פרק", chapter],
				["מספר פסוק", verse],
				["קטע ראשון", index],
				["קטע אחרון", index],
				["מילה או צירוף מהמקרא", word],
			]) {
				await span.getByLabel(label, { exact: true }).fill(value);
			}
		}
		await page.getByRole("button", { name: "פתיחת PR", exact: true }).click();
		await expect(page.getByRole("heading", { level: 1 })).toContainText(title);
	}

	test("reviews canonical word contexts and dismisses only a selected place occurrence", async ({
		page,
	}, testInfo) => {
		const reviewer = process.env.TANAHPEDIA_DEV_ACTOR?.trim() === "doradsoft";
		const reviewerDatabase = reviewer ? contributionReviewerDatabase() : null;
		const title = `רעמסס - בדיקת הקשר ${randomUUID().slice(0, 8)}`;
		await createRamesesProposal(page, title, true);
		if (reviewerDatabase)
			await setPlaceReviewFixtureAuthor(reviewerDatabase, page, title);
		await page.getByRole("tab", { name: "שינויים 1", exact: true }).click();
		const first = page.getByRole("row", { name: /שמות א יא/ });
		const second = page.getByRole("row", { name: /שמות יב לז/ });
		const secondContext = "בְנֵֽי־יִשְׂרָאֵ֛ל מֵרַעְמְסֵ֖ס סֻכֹּ֑תָה";
		await expect(first).toContainText("לְפַרְעֹ֔ה אֶת־פִּתֹ֖ם וְאֶת־רַעַמְסֵֽס׃");
		await expect(first.locator("mark")).toHaveText("רַעַמְסֵֽס׃");
		await expect(second).toContainText(secondContext);
		await expect(second.locator("mark")).toHaveText("מֵרַעְמְסֵ֖ס");
		const place = page.getByRole("region", { name: "ערך חדש", exact: true });
		await expect(
			place.getByRole("heading", { name: "ערך מקום חדש" }),
		).toBeVisible();
		await expect(
			place.locator("ins").filter({ hasText: /^מקום$/ }),
		).toBeVisible();
		await expect(
			first.getByRole("link", { name: "שמות א יא" }),
		).toHaveAttribute("href", /\/929\/51#pasuk-11$/);
		await expect(
			second.getByRole("link", { name: "שמות יב לז" }),
		).toHaveAttribute("href", /\/929\/62#pasuk-37$/);
		await capture(page, testInfo, "place-word-in-context");
		await page.setViewportSize({ width: 390, height: 844 });
		await capture(page, testInfo, "place-word-in-context-mobile");
		expect(
			await page.evaluate(
				() => document.documentElement.scrollWidth <= innerWidth,
			),
		).toBe(true);
		const choose = page.getByRole("button", {
			name: "בחירת שינויים להסרה",
			exact: true,
		});
		const merge = page.getByRole("button", { name: "מיזוג PR", exact: true });
		if (reviewerDatabase) {
			const approve = page.getByRole("button", {
				name: "אישור השינויים",
				exact: true,
			});
			await expect(approve).toBeEnabled();
			await choose.click();
			await expect(approve).toBeDisabled();
			await page
				.getByRole("button", { name: "ביטול הבחירה", exact: true })
				.click();
			await expect(approve).toBeEnabled();
			await approve.click();
			await expect(merge).toBeEnabled();
			await choose.click();
			await expect(merge).toBeDisabled();
			await first.getByRole("checkbox").check();
			await expect(second.getByRole("checkbox")).not.toBeChecked();
			await capture(page, testInfo, "place-word-dismissal-selection");
			await page.getByRole("button", { name: /הסרת השינויים שנבחרו/ }).click();
			await expect(first).toHaveCount(0);
			await expect(second.locator("mark")).toHaveText("מֵרַעְמְסֵ֖ס");
			await expect(second).toContainText(secondContext);
			await page.reload();
			await expect(second.locator("mark")).toHaveText("מֵרַעְמְסֵ֖ס");
			await expect(second).toContainText(secondContext);
			await expect(first).toHaveCount(0);
			await capture(page, testInfo, "place-word-dismissal-saved");
			await choose.click();
			const titleProperty = place.getByRole("checkbox", {
				name: "הסרת כותרת הערך",
				exact: true,
			});
			await titleProperty.check();
			await capture(page, testInfo, "place-property-dismissal-selection");
			await page.getByRole("button", { name: /הסרת השינויים שנבחרו/ }).click();
			await expect(place.getByText("נדרש ערך חלופי")).toBeVisible();
			await expect(merge).toBeDisabled();
			await page.reload();
			await expect(place.getByText("נדרש ערך חלופי")).toBeVisible();
			await expect(second).toContainText(secondContext);
			await expect(second.locator("mark")).toHaveText("מֵרַעְמְסֵ֖ס");
			await expect(merge).toBeDisabled();
			await capture(page, testInfo, "place-property-dismissal-saved");

			await page.getByRole("button", { name: "עריכה", exact: true }).click();
			const replacementTitle = "רעמסס חלופי";
			const replacementTitleField = page.getByLabel("כותרת הערך", {
				exact: true,
			});
			await expect(
				page.getByText("השדות הבאים דורשים ערך חלופי"),
			).toBeVisible();
			await expect(replacementTitleField).toHaveClass(
				/contribution-replacement-input/,
			);
			await capture(page, testInfo, "place-required-field-editor");
			await replacementTitleField.fill(replacementTitle);
			await page
				.getByRole("button", { name: "שמירת עדכון", exact: true })
				.click();
			await page.getByRole("tab", { name: "שינויים 1", exact: true }).click();
			await expect(
				place.getByText(replacementTitle, { exact: true }),
			).toBeVisible();
			await expect(place.getByText("נדרש ערך חלופי")).toHaveCount(0);
			await expect(first).toHaveCount(0);
			await expect(second).toContainText(secondContext);
			await expect(merge).toBeEnabled();

			// The normal reviewer-authored edit is exempt. Exercise approval
			// on the same repaired fixture under its original agent authorship.
			await setPlaceReviewFixtureAuthor(reviewerDatabase, page, title);
			await expect(approve).toBeEnabled();
			await expect(merge).toBeDisabled();
			await approve.click();
			await expect(merge).toBeEnabled();
			await capture(page, testInfo, "place-property-replacement-approved");
		} else {
			await expect(choose).toHaveCount(0);
			await expect(merge).toBeDisabled();
		}
		await page
			.getByRole("button", { name: "סגירה ללא מיזוג", exact: true })
			.click();
	});
	test("repairs a current API place proposal in the visual editor", async ({
		page,
	}, testInfo) => {
		const database = contributionReviewerDatabase();
		const title = `רעמסס - בדיקת שחזור ${randomUUID().slice(0, 8)}`;
		await createRamesesProposal(page, title);
		const id = await createdContributionId(page);
		database.searchParams.delete("ssl-mode");
		const connection = await mysql.createConnection({
			uri: database.toString(),
			...allowLoopbackMysqlPublicKeyRetrieval(database.hostname),
		});
		try {
			// Exercise a real validator error from a malformed stored before snapshot.
			// Only the owned, loopback proposal changes. The proposed fields stay valid.
			const [result] = await connection.execute<mysql.ResultSetHeader>(
				"UPDATE tanahpedia_contribution SET data=JSON_SET(data,'$.changes[0].before',JSON_OBJECT('invalid',true),'$.apiMigration',CAST(? AS JSON)),version=version+1 WHERE id=? AND title=? AND kind='pr' AND state='open'",
				[
					canonicalJson({
						id: randomUUID(),
						status: "failed",
						from: CONTRIBUTION_API_VERSION,
						to: CONTRIBUTION_API_VERSION,
						at: new Date().toISOString(),
						steps: [],
						error: null,
						sequence: "",
					}),
					id,
					title,
				],
			);
			expect(result.affectedRows).toBe(1);
		} finally {
			await connection.end();
		}

		await page.reload();
		const changes = page.getByRole("tab", { name: "שינויים 1", exact: true });
		await changes.click();
		const notice = page.locator(".contribution-migration-notice");
		await expect(notice).toContainText("בדיקת רצף הפעולות נכשלה");
		await expect(
			notice.getByText(`API v${CONTRIBUTION_API_VERSION}`, { exact: true }),
		).toBeVisible();
		await expect(notice).toContainText(
			"A new place entry must have a null base",
		);
		await expect(
			page.locator(".contribution-raw-sequence").first(),
		).toContainText('"kind": "place_profile"');
		await expect(
			page.getByRole("button", { name: "מיזוג PR", exact: true }),
		).toBeDisabled();
		await capture(page, testInfo, "place-migration-recovery-notice");

		await page
			.getByRole("button", { name: "תיקון בעורך חזותי", exact: true })
			.click();
		const entryTitle = page.getByLabel("כותרת הערך", { exact: true });
		await expect(entryTitle).toHaveValue("רעמסס");
		await expect(page.getByLabel("כתובת הערך", { exact: true })).toHaveValue(
			/^test-rameses-/,
		);
		await expect(page.getByLabel("שם המקום", { exact: true })).toHaveValue(
			"רעמסס",
		);
		await expect(page.getByText(/רַעַמְסֵֽס׃ - שמות א יא/)).toBeVisible();
		await capture(page, testInfo, "place-migration-recovery-editor");

		const updatedTitle = "רעמסס מתוקנת";
		await entryTitle.fill(updatedTitle);
		await page
			.getByRole("button", { name: "שמירת עדכון", exact: true })
			.click();
		await expect(
			page.getByText("גרסה 2", { exact: true }).first(),
		).toBeVisible();
		await expect(notice).toHaveCount(0);
		await changes.click();
		await expect(
			page.getByRole("heading", { name: "ערך מקום חדש" }),
		).toBeVisible();
		await expect(
			page.locator("ins").getByText(updatedTitle, { exact: true }),
		).toBeVisible();
		await expect(
			page
				.getByRole("row", { name: /שמות א יא/ })
				.getByRole("link", { name: "שמות א יא", exact: true }),
		).toHaveAttribute("href", /\/929\/51#pasuk-11$/);
		await capture(page, testInfo, "place-migration-recovery-restored");
		await page
			.getByRole("button", { name: "סגירה ללא מיזוג", exact: true })
			.click();
	});

	test("offers the exact family-tree relationship types under one family category", async ({
		page,
	}, testInfo) => {
		await page.goto("/pull-requests?id=new");
		await expect(
			page.getByRole("combobox", { name: "סוג שינוי", exact: true }),
		).toHaveValue("family");
		const relation = page.getByRole("combobox", {
			name: "סוג קשר משפחתי",
			exact: true,
		});
		await expect(relation.locator("option")).toHaveCount(
			FAMILY_PARENT_CHILD_RELATIONSHIP_TYPES.length + FAMILY_UNION_TYPES.length,
		);
		expect(
			await relation
				.locator("option")
				.evaluateAll((options) =>
					options.map((option) => (option as HTMLOptionElement).value),
				),
		).toEqual([
			...FAMILY_PARENT_CHILD_RELATIONSHIP_TYPES.map(
				(type) => `parent_child:${type}`,
			),
			...FAMILY_UNION_TYPES.map((type) => `union:${type}`),
		]);
		await relation.selectOption("union:PILEGESH");
		await expect(
			page.getByRole("combobox", { name: "איש ראשון", exact: true }),
		).toBeVisible();
		await expect(
			page.getByRole("combobox", { name: "איש שני", exact: true }),
		).toBeVisible();
		await capture(page, testInfo, "defined-family-relationship-types");
		await relation.selectOption("parent_child:FOSTER");
		await expect(
			page.getByRole("combobox", { name: "תפקיד ההורה", exact: true }),
		).toBeVisible();
	});
	test("keeps optional issue targets in versioned history while retaining free-form editing", async ({
		page,
	}, testInfo) => {
		await page.goto("/?tab=issues&id=new");
		const title = `תחום פנייה לבדיקה ${randomUUID().slice(0, 8)}`;
		const description = "הטקסט החופשי נשמר גם כשמגדירים סוג שינוי ויעד לסוכן.";
		await page.getByRole("textbox", { name: "כותרת", exact: true }).fill(title);
		await page
			.getByRole("textbox", { name: "תיאור", exact: true })
			.fill(description);
		await page.getByText("הכוונה לסוכן (רשות)", { exact: true }).click();
		await page
			.getByRole("combobox", { name: "סוג השינוי המבוקש", exact: true })
			.selectOption("article_links");
		await page.getByLabel("מספר מאמר (רשות)", { exact: true }).fill("1");
		await capture(page, testInfo, "optional-issue-scope-composer");
		await page
			.getByRole("button", { name: "פתיחת פנייה", exact: true })
			.click();
		await expect(
			page.getByRole("region", { name: "תחום הפנייה" }),
		).toContainText("מאמר 1");
		await page.getByRole("button", { name: "עריכה", exact: true }).click();
		await expect(
			page.getByRole("textbox", { name: "תיאור", exact: true }),
		).toHaveValue(description);
		await expect(
			page.getByLabel("מספר מאמר (רשות)", { exact: true }),
		).toHaveValue("1");
		await page
			.getByRole("combobox", { name: "סוג השינוי המבוקש", exact: true })
			.selectOption("");
		await page
			.getByRole("button", { name: "שמירת עדכון", exact: true })
			.click();
		await expect(page.getByRole("region", { name: "תחום הפנייה" })).toHaveCount(
			0,
		);
		await expect(
			page.getByText(description, { exact: true }).first(),
		).toBeVisible();
		await page
			.getByText(/^הצגת גרסה /)
			.first()
			.click();
		await expect(
			page.getByRole("region", { name: "תחום הפנייה" }),
		).toContainText("מאמר 1");
		await capture(page, testInfo, "optional-issue-scope-history");
		await page
			.getByRole("button", { name: "סגירה ללא מיזוג", exact: true })
			.click();
		await expect(
			page.getByRole("button", { name: "פתיחה מחדש", exact: true }),
		).toBeVisible();
	});
	test("assignment starts a workstation implementation and human PR comments trigger another reviewed pass", async ({
		page,
	}, testInfo) => {
		const title = `הפקה מקומית ${randomUUID()}`;
		await page.goto("/issues?id=new");
		await page.getByLabel("כותרת", { exact: true }).fill(title);
		await page
			.getByLabel("תיאור", { exact: true })
			.fill("נדרש ערך חדש לאברם עם מטא-נתונים בלבד, בהתבסס על המקור המצורף.");
		await page.getByText("הכוונה לסוכן (רשות)", { exact: true }).click();
		await page
			.getByRole("combobox", { name: "סוג השינוי המבוקש", exact: true })
			.selectOption("entry");
		await page
			.getByRole("combobox", { name: "אחראי", exact: true })
			.selectOption("local_llm");
		await page
			.getByRole("button", { name: "+ הוספת מקור", exact: true })
			.click();
		await page.getByLabel("הפניה למקור", { exact: true }).fill("בראשית יא כו");
		await page
			.getByLabel("ציטוט רלוונטי", { exact: true })
			.fill("ויולד את אברם");
		await page
			.getByRole("button", { name: "פתיחת פנייה", exact: true })
			.click();
		await expect(page.getByRole("heading", { level: 1 })).toContainText(title);
		const issueId = await createdContributionId(page);
		await expect(
			page.getByText("העבודה נמצאת בתור", { exact: true }),
		).toBeVisible();
		let inferenceCalls = 0;
		const generationModels: string[] = [];
		const retentionDurations: unknown[] = [];
		const unloadedModels: string[] = [];
		const ollama = createServer(async (request, response) => {
			const parts: Buffer[] = [];
			for await (const chunk of request) parts.push(Buffer.from(chunk));
			const input = JSON.parse(Buffer.concat(parts).toString("utf8"));
			if (request.url !== "/api/chat" || request.headers.authorization) {
				response.writeHead(400);
				response.end();
				return;
			}
			if (
				Array.isArray(input.messages) &&
				input.messages.length === 0 &&
				input.keep_alive === 0 &&
				!input.format &&
				!input.tools &&
				!input.options
			) {
				unloadedModels.push(input.model);
				response.setHeader("Content-Type", "application/json");
				response.end(
					JSON.stringify({
						model: input.model,
						done: true,
						done_reason: "unload",
					}),
				);
				return;
			}
			if (Boolean(input.format) === Array.isArray(input.tools)) {
				response.writeHead(400);
				response.end();
				return;
			}
			inferenceCalls++;
			generationModels.push(input.model);
			retentionDurations.push(input.keep_alive);
			const { context } = JSON.parse(input.messages[1].content);
			const issue = context.item.kind === "issue";
			const toolMessages = input.messages.filter(
				(message: { role: string }) => message.role === "tool",
			);
			const result = issue
				? {
						outcome: "implemented",
						summary: "נוצרה הצעה לסקירת אדם",
						responses: [],
						pullRequests: [
							{
								title: "ערך לאברם לפי המקור",
								description: "מטא-נתונים עם מקור; ללא טקסט לערך.",
								evidenceIndexes: [0],
								changes: [
									{
										kind: "entry",
										after: {
											title: "אברם",
											uniqueName: `worker-${randomUUID()}`,
											entityType: "PERSON",
											displayName: "אברם",
										},
									},
								],
							},
						],
					}
				: {
						outcome: "revised",
						summary: "תיאור ההצעה עודכן לפי ההערה",
						responses: context.pendingCommentIds.map((commentId: string) => ({
							commentId,
							status: "addressed",
							body: "תיאור ההצעה עודכן; ההערה המקורית נשמרת",
						})),
						draft: {
							description:
								"התיאור תוקן בעקבות תגובת האדם, ונדרשת סקירה מחודשת.",
						},
					};
			if (!issue && toolMessages.length)
				expect(JSON.stringify(toolMessages)).toContain(
					"יש להסביר שההצעה עוסקת במטא-נתונים בלבד",
				);
			const message = Array.isArray(input.tools)
				? !issue && toolMessages.length === 0
					? {
							role: "assistant",
							content: "",
							tool_calls: [
								{
									function: {
										name: "discussion",
										arguments: { source: "item" },
									},
								},
							],
						}
					: { role: "assistant", content: "המידע זמין לניסוח התוצאה." }
				: { role: "assistant", content: JSON.stringify(result) };
			response.setHeader("Content-Type", "application/json");
			response.end(
				JSON.stringify({
					model: "doradsoft",
					done: true,
					done_reason: "stop",
					prompt_eval_count: 100,
					eval_count: 20,
					message,
				}),
			);
		});
		await new Promise<void>((resolve) =>
			ollama.listen(0, "127.0.0.1", resolve),
		);
		try {
			const address = ollama.address();
			if (!address || typeof address === "string")
				throw new Error("Local inference endpoint missing");
			const script = fileURLToPath(
				new URL("../../../../devops/contribution-worker.mjs", import.meta.url),
			);
			const run = async (contributionId: string) =>
				await promisify(execFile)(
					process.execPath,
					[
						script,
						"--once",
						"--dev",
						"--origin",
						"http://localhost:3101",
						"--ollama",
						`http://127.0.0.1:${address.port}`,
						"--model",
						"test-local",
						"--issue",
						contributionId,
					],
					{ timeout: 15000, windowsHide: true },
				);
			const { stdout } = await run(issueId);
			expect(stdout).toContain("completed");
			expect(stdout).not.toContain("ויולד את אברם");
			expect(inferenceCalls).toBe(2);
			expect(unloadedModels).toEqual([generationModels[0]]);
			expect(unloadedModels).not.toContain("doradsoft");
			await expect(
				page.getByText("הסוכן סיים את העבודה", { exact: true }),
			).toBeVisible();
			const generatedProposal = page
				.getByRole("region", { name: "הצעות השינוי של הפנייה" })
				.getByRole("link", { name: /ערך לאברם לפי המקור/ });
			await expect(generatedProposal).toBeVisible();
			await capture(page, testInfo, "workstation-generation-completed");
			await generatedProposal.click();
			await expect(
				page.getByText("Local LLM", { exact: true }).first(),
			).toBeVisible();
			await expect(
				page.getByRole("button", { name: "מיזוג PR", exact: true }),
			).toBeDisabled();
			await expect(
				page.getByRole("tab", { name: "שינויים 1", exact: true }),
			).toHaveAttribute("aria-selected", "true");
			await expect(page.getByRole("table")).toContainText("אברם");
			await capture(page, testInfo, "workstation-model-pr-review-gate");
			const prId = await createdContributionId(page);
			if (!prId) throw new Error("Generated PR ID missing");
			await page.getByLabel("אחראי", { exact: true }).selectOption("local_llm");
			await page
				.getByRole("button", { name: "שמירת שיוך והפעלת סוכן", exact: true })
				.click();
			await page
				.getByRole("region", { name: "פעילות הסוכן" })
				.getByRole("link", { name: "אירוע 1", exact: true })
				.click();
			const eventId = new URL(page.url()).hash.slice(1);
			expect(eventId).toMatch(/^contribution-event-/);
			await expect(page.locator(`[id="${eventId}"]`)).toContainText(
				"שינה שיוך",
			);
			const coldDiscussion = await page.context().newPage();
			try {
				await coldDiscussion.setViewportSize({ width: 390, height: 620 });
				await coldDiscussion.goto(page.url());
				const event = coldDiscussion.locator(`[id="${eventId}"]`);
				await expect(event).toBeInViewport();
				const anchorScroll = await coldDiscussion.evaluate(
					() => window.scrollY,
				);
				const savedScroll = await coldDiscussion.evaluate(async () => {
					const bottom =
						document.documentElement.scrollHeight - window.innerHeight;
					if (bottom > window.scrollY) {
						await new Promise<void>((resolve) => {
							window.addEventListener("scroll", () => resolve(), {
								once: true,
							});
							window.scrollTo(0, bottom);
						});
					}
					return window.scrollY;
				});
				expect(savedScroll).toBeGreaterThan(anchorScroll);
				// Keep the saved scroll while activating the offscreen Changes tab.
				await coldDiscussion
					.getByRole("tab", { name: /^שינויים/ })
					.evaluate((tab) => (tab as HTMLButtonElement).click());
				await expect(
					coldDiscussion.getByRole("tabpanel", { name: /^שינויים/ }),
				).toBeVisible();
				await coldDiscussion.goBack();
				await expect(event).toBeVisible();
				await expect
					.poll(() => coldDiscussion.evaluate(() => window.scrollY))
					.toBe(savedScroll);
			} finally {
				await coldDiscussion.close();
			}
			await page
				.getByLabel("הוספת תגובה", { exact: true })
				.fill("יש להסביר שההצעה עוסקת במטא-נתונים בלבד");
			await page
				.getByRole("button", { name: "שליחת תגובה", exact: true })
				.click();
			await expect(
				page.getByText("יש להסביר שההצעה עוסקת במטא-נתונים בלבד", {
					exact: true,
				}),
			).toBeVisible();
			await expect(
				page.getByRole("button", { name: "הפעלה נוספת", exact: true }),
			).toBeDisabled();
			await expect(
				page.getByRole("heading", {
					name: "ממתין לסיום הטיפול של הסוכן",
					exact: true,
				}),
			).toBeVisible();
			await capture(page, testInfo, "agent-comment-pass-pending");
			const revision = await run(prId);
			expect(revision.stdout).toContain("completed");
			await expect(
				page.getByText("תיאור ההצעה עודכן; ההערה המקורית נשמרת", {
					exact: true,
				}),
			).toBeVisible();
			expect(inferenceCalls).toBe(5);
			expect(unloadedModels).toEqual([
				generationModels[0],
				generationModels[2],
			]);
			expect(unloadedModels).not.toContain("doradsoft");
			for (const duration of retentionDurations) {
				expect(typeof duration).toBe("string");
				expect(String(duration)).toMatch(/^\d+ms$/);
				const remaining = Number.parseInt(String(duration), 10);
				expect(remaining).toBeGreaterThan(0);
				expect(remaining).toBeLessThanOrEqual(120000);
			}
			await expect(
				page.getByText("יש להסביר שההצעה עוסקת במטא-נתונים בלבד", {
					exact: true,
				}),
			).toBeVisible();
			await expect(
				page.getByText("התיאור תוקן בעקבות תגובת האדם, ונדרשת סקירה מחודשת.", {
					exact: true,
				}),
			).toBeVisible();
			await expect(
				page.getByRole("button", { name: "מיזוג PR", exact: true }),
			).toBeDisabled();
			await capture(page, testInfo, "agent-human-comment-resolution");
			await page
				.getByRole("button", { name: "סגירה ללא מיזוג", exact: true })
				.click();
		} finally {
			await new Promise<void>((resolve, reject) =>
				ollama.close((error) => (error ? reject(error) : resolve())),
			);
		}
	});
	test("supports all four issue assignee kinds and durable discussion", async ({
		page,
	}, testInfo) => {
		const title = `בדיקת שיוך ${randomUUID()}`;
		await page.goto("/issues");
		await page.getByRole("link", { name: "+ פנייה חדשה", exact: true }).click();
		await page.getByLabel("כותרת", { exact: true }).fill(title);
		await page
			.getByLabel("תיאור", { exact: true })
			.fill("פניית בדיקה עבור שיוך ודיון, ללא שינוי בתוכן האתר.");
		await expect(page.getByLabel("אחראי", { exact: true })).toHaveValue(
			"unassigned",
		);
		await page
			.getByRole("button", { name: "+ הוספת מקור", exact: true })
			.click();
		await page.getByLabel("הפניה למקור", { exact: true }).fill("בראשית יא כו");
		await page
			.getByLabel("ציטוט רלוונטי", { exact: true })
			.fill("ויולד את אברם את נחור ואת הרן");
		await page
			.getByRole("button", { name: "פתיחת פנייה", exact: true })
			.click();
		await expect(page.getByRole("heading", { level: 1 })).toContainText(title);
		await page.reload();
		await expect(
			page.getByText("ויולד את אברם את נחור ואת הרן", { exact: true }),
		).toBeVisible();
		for (const kind of ["human", "aws_llm", "local_llm", "unassigned"]) {
			await page.getByLabel("אחראי", { exact: true }).selectOption(kind);
			if (kind === "human")
				await page
					.getByLabel("שם משתמש אחראי", { exact: true })
					.fill("doradsoft");
			await page
				.getByRole("button", {
					name:
						kind === "local_llm" || kind === "aws_llm"
							? "שמירת שיוך והפעלת סוכן"
							: "שמירת שיוך",
					exact: true,
				})
				.click();
			await expect(
				page
					.locator(".contribution-event")
					.filter({ hasText: "שינה שיוך" })
					.last(),
			).toBeVisible();
			await page.reload();
			await expect(page.getByLabel("אחראי", { exact: true })).toHaveValue(kind);
		}
		await page
			.getByLabel("הוספת תגובה", { exact: true })
			.fill("הערת בדיקה נשמרת בהיסטוריה");
		await page
			.getByRole("button", { name: "שליחת תגובה", exact: true })
			.click();
		await expect(
			page.getByText("הערת בדיקה נשמרת בהיסטוריה", { exact: true }),
		).toBeVisible();
		await capture(page, testInfo, "issue-assignment-and-discussion");
		await page
			.getByRole("button", { name: "סגירה ללא מיזוג", exact: true })
			.click();
		await expect(
			page.getByRole("button", { name: "פתיחה מחדש", exact: true }),
		).toBeVisible();
	});

	test("uses ordinary PRs for manual and deterministic article-link changes", async ({
		page,
	}, testInfo) => {
		const address = new URL(process.env.DB_URL ?? "");
		if (
			!["localhost", "127.0.0.1", "[::1]"].includes(address.hostname) ||
			!/^\/tanah_(?:test|e2e_[a-f0-9]{4,16})$/.test(address.pathname)
		)
			throw new Error(
				"Article-link E2E requires a disposable loopback Tanah fixture",
			);
		address.searchParams.delete("ssl-mode");
		const connection = await mysql.createConnection({
			uri: address.toString(),
			...allowLoopbackMysqlPublicKeyRetrieval(address.hostname),
		});
		const articleName = `מאמר קישורים לבדיקה ${randomUUID().slice(0, 8)}`;
		const content = "<p>הפניה מפורשת לבראשית א א לצורך בדיקת קישורי המאמר.</p>";
		let articleId: number | undefined, authorId: number | undefined;
		try {
			const [chapters] = await connection.execute<RowDataPacket[]>(
				"SELECT id FROM tanah_perek WHERE pasuk_count > 0 ORDER BY id LIMIT 1",
			);
			if (!chapters.length) throw new Error("Canonical test chapter missing");
			const chapter = Number(chapters[0].id);
			const [author] = await connection.execute<mysql.ResultSetHeader>(
				"INSERT INTO tanah_author (name,details) VALUES (?,?)",
				[articleName, "מחבר לבדיקת ממשק מבודדת"],
			);
			authorId = author.insertId;
			const [article] = await connection.execute<mysql.ResultSetHeader>(
				"INSERT INTO tanah_article (perek_id,author_id,name,abstract,content,priority) VALUES (?,?,?,?,?,0)",
				[chapter, authorId, articleName, "תקציר בדיקה", content],
			);
			articleId = article.insertId;
			await page.goto("/?tab=prs&id=new");
			await page
				.getByLabel("כותרת", { exact: true })
				.fill(`קישור מוצע - ${articleName}`);
			await page
				.getByLabel("תיאור", { exact: true })
				.fill("הוספת כיסוי פסוק מתוך הפניה מפורשת, ללא עריכת גוף המאמר.");
			await page
				.getByRole("button", { name: "+ הוספת מקור", exact: true })
				.click();
			await page
				.getByLabel("הפניה למקור", { exact: true })
				.fill(`מאמר ${articleId}`);
			await page
				.getByLabel("ציטוט רלוונטי", { exact: true })
				.fill("בראשית א א");
			await page
				.getByRole("combobox", { name: "סוג שינוי", exact: true })
				.selectOption("article_links");
			await page
				.getByLabel("מספר מאמר", { exact: true })
				.fill(String(articleId));
			await page
				.getByRole("button", { name: "טעינת המאמר", exact: true })
				.click();
			await expect(
				page.getByRole("region", { name: "המאמר שנבחר" }),
			).toContainText(articleName);
			await page
				.getByRole("button", { name: "+ הוספת קישור מוצע", exact: true })
				.click();
			await page
				.getByLabel("פרק בקישור 1 פסוק 1", { exact: true })
				.fill(String(chapter));
			await page
				.getByLabel("מספר פסוק בקישור 1 פסוק 1", { exact: true })
				.fill("1");
			await capture(page, testInfo, "article-link-ordinary-pr-composer");
			await page.getByRole("button", { name: "פתיחת PR", exact: true }).click();
			await expect(page.getByRole("heading", { level: 1 })).toContainText(
				articleName,
			);
			await expect(
				page.getByRole("button", { name: "מיזוג PR", exact: true }),
			).toBeDisabled();
			await page.getByRole("tab", { name: "שינויים 1", exact: true }).click();
			await expect(
				page.getByRole("region", { name: "השוואת קישורי המאמר" }),
			).toContainText("בראשית א א");
			await expect(page.locator(".contribution-diff tbody")).not.toContainText(
				"contentHash",
			);
			await capture(page, testInfo, "article-link-ordinary-pr-diff");
			await page
				.getByRole("button", { name: "סגירה ללא מיזוג", exact: true })
				.click();

			// Discovery runs inside the same ordinary composer: pick the article
			// by title, then generate. A repeated checkpoint request opens the
			// very same PR — no duplicate suggestions.
			const discover = async () => {
				await page.goto("/?tab=prs&id=new");
				await page
					.getByRole("combobox", { name: "סוג שינוי", exact: true })
					.selectOption("article_links");
				await page
					.getByLabel("חיפוש מאמר לפי שם", { exact: true })
					.fill(articleName);
				const results = page.getByRole("list", {
					name: "תוצאות חיפוש המאמרים",
				});
				await results
					.getByRole("button", { name: articleName })
					.first()
					.waitFor();
				await capture(page, testInfo, "article-link-title-search-picker");
				await results.getByRole("button", { name: articleName }).click();
				await expect(page.getByLabel("מספר מאמר", { exact: true })).toHaveValue(
					String(articleId),
				);
				await expect(
					page.getByRole("region", { name: "המאמר שנבחר" }),
				).toContainText(articleName);
				await capture(page, testInfo, "article-link-composer-with-discovery");
				await page
					.getByRole("button", { name: "איתור קישורים ופתיחת PR", exact: true })
					.click();
				await expect(page).toHaveURL(
					(url) =>
						(url.pathname === "/" &&
							url.searchParams.get("tab") === "prs" &&
							Boolean(url.searchParams.get("id"))) ||
						/^\/pr\/\d+/.test(url.pathname),
				);
				return createdContributionId(page);
			};
			const generatedId = await discover();
			await expect(
				page.getByRole("button", { name: "מיזוג PR", exact: true }),
			).toBeDisabled();
			await expect(
				page.getByText("נדרש אישור מ-doradsoft", { exact: true }).first(),
			).toBeVisible();
			await capture(page, testInfo, "deterministic-article-link-pr-review");
			expect(await discover()).toBe(generatedId);
			await page
				.getByRole("button", { name: "סגירה ללא מיזוג", exact: true })
				.click();
			const [unchanged] = await connection.execute<RowDataPacket[]>(
				"SELECT content,coverage_verified,(SELECT COUNT(*) FROM tanah_article_covering_source WHERE article_id=?) AS links FROM tanah_article WHERE id=?",
				[articleId, articleId],
			);
			expect(unchanged[0]).toMatchObject({
				content,
				coverage_verified: 0,
				links: 0,
			});
		} finally {
			if (articleId !== undefined) {
				await connection.execute(
					"DELETE FROM tanah_article_link_proposal WHERE article_id=?",
					[articleId],
				);
				await connection.execute(
					"DELETE FROM tanah_article_link_checkpoint WHERE article_id=?",
					[articleId],
				);
				await connection.execute("DELETE FROM tanah_article WHERE id=?", [
					articleId,
				]);
			}
			if (authorId !== undefined)
				await connection.execute("DELETE FROM tanah_author WHERE id=?", [
					authorId,
				]);
			await connection.end();
		}
	});

	test("reviews and repairs a Tanahpedia link in an edited article", async ({
		page,
	}, testInfo) => {
		const address = contributionReviewerDatabase();
		address.searchParams.delete("ssl-mode");
		const conn = await mysql.createConnection({
			uri: address.toString(),
			...allowLoopbackMysqlPublicKeyRetrieval(address.hostname),
		});
		const entryId = randomUUID();
		const nonce = entryId.slice(0, 8);
		const entrySlug = `article-reference-${nonce}`;
		const entryTitle = `משה רבנו - ערך בדיקה ${nonce}`;
		const articleTitle = `אזכור בתנכפדיה - מאמר בדיקה ${nonce}`;
		const original =
			'<p data-fixture="original"><em>לפי המסורת</em>, ממשה למד העם.</p>';
		const revised =
			'<p data-fixture="preserve"><em>בגרסה המעודכנת</em>, לבן עמרם הקשיב העם.</p>';
		const reviewer = process.env.TANAHPEDIA_DEV_ACTOR?.trim() === "doradsoft";
		let articleId: number | undefined, authorId: number | undefined;
		try {
			const [chapters] = await conn.execute<RowDataPacket[]>(
				"SELECT id FROM tanah_perek WHERE pasuk_count>0 ORDER BY id LIMIT 1",
			);
			if (!chapters.length) throw new Error("Canonical test chapter missing");
			await conn.execute(
				"INSERT INTO tanahpedia_entry(id,unique_name,title,content) VALUES (?,?,?,?)",
				[entryId, entrySlug, entryTitle, ""],
			);
			const [author] = await conn.execute<mysql.ResultSetHeader>(
				"INSERT INTO tanah_author(name,details) VALUES (?,?)",
				[articleTitle, "מחבר לבדיקת קישור בגוף המאמר"],
			);
			authorId = author.insertId;
			const [article] = await conn.execute<mysql.ResultSetHeader>(
				"INSERT INTO tanah_article (perek_id,author_id,name,abstract,content,priority) VALUES (?,?,?,?,?,0)",
				[chapters[0].id, authorId, articleTitle, "תקציר בדיקה", original],
			);
			const createdArticleId = article.insertId;
			articleId = createdArticleId;
			const title = `קישור מתוך ${articleTitle}`;
			await page.goto("/?tab=prs&id=new");
			await page.getByLabel("כותרת", { exact: true }).fill(title);
			await page
				.getByLabel("תיאור", { exact: true })
				.fill("קישור של שם מתוך גוף המאמר לערך הקיים.");
			await page
				.getByRole("button", { name: "+ הוספת מקור", exact: true })
				.click();
			await page.getByLabel("הפניה למקור", { exact: true }).fill(articleTitle);
			await page
				.getByRole("combobox", { name: "סוג שינוי", exact: true })
				.selectOption("article_mentions");
			await page
				.getByLabel("מספר מאמר", { exact: true })
				.fill(String(articleId));
			await page.getByLabel("ביטוי מדויק מגוף המאמר").fill("משה");
			await page
				.getByRole("button", { name: "חיפוש מופעים", exact: true })
				.click();
			await page.getByRole("radio", { name: "מופע 1 של משה" }).check();
			await page.getByLabel("חפש ערך בתנכפדיה").fill(entryTitle);
			await page
				.getByRole("button")
				.filter({ has: page.getByText(entryTitle, { exact: true }) })
				.click();
			await page.getByRole("button", { name: "הוספת קישור להצעה" }).click();
			await page.getByRole("button", { name: "פתיחת PR", exact: true }).click();
			await expect(page.getByRole("heading", { level: 1 })).toContainText(
				title,
			);
			const prId = await createdContributionId(page);
			expect(prId).toBeTruthy();

			const changes = page.getByRole("tab", { name: "שינויים 1", exact: true });
			const review = page.getByRole("region", {
				name: "השוואת קישורים בגוף המאמר",
			});
			await changes.click();
			await expect(review.locator("mark")).toHaveText("משה");
			await expect(review.locator("mark").locator("..")).toContainText("ממשה");
			const destinationHref = await review
				.getByRole("link", { name: entryTitle })
				.getAttribute("href");
			expect(new URL(destinationHref ?? "about:blank").pathname).toBe(
				`/pedia/${entrySlug}`,
			);
			const sourceHref = await review
				.getByRole("link", { name: articleTitle })
				.getAttribute("href");
			const articleSource = new URL(sourceHref ?? "about:blank");
			expect(articleSource.pathname).toBe(
				`/929/${chapters[0].id}/${articleId}`,
			);
			expect(articleSource.hash).toBe("#article-view");
			await capture(page, testInfo, "article-reference-in-context");
			const readContent = async () => {
				const [rows] = await conn.execute<RowDataPacket[]>(
					"SELECT content FROM tanah_article WHERE id=?",
					[createdArticleId],
				);
				return rows[0].content;
			};
			expect(await readContent()).toBe(original);

			await conn.execute("UPDATE tanah_article SET content=? WHERE id=?", [
				revised,
				articleId,
			]);
			await page.reload();
			await expect(
				page.getByRole("button", { name: "מיזוג PR", exact: true }),
			).toBeDisabled();
			const repair = page.getByRole("button", { name: "בחירה מחדש של מופעים" });
			await expect(repair).toBeVisible();
			await capture(page, testInfo, "article-reference-conflict");
			await repair.click();
			await page
				.getByRole("button", { name: "בחירה מחדש של משה (קישור 1)" })
				.click();
			await expect(page.getByText(/לא נמצא מופע זמין לקישור/)).toBeVisible();
			await page.getByLabel("ביטוי לבחירה מחדש").fill("בן עמרם");
			await page
				.getByRole("button", { name: "חיפוש מופעים", exact: true })
				.click();
			await page.getByRole("radio", { name: "מופע 1 של בן עמרם" }).check();
			await capture(page, testInfo, "article-reference-select-current-text");
			await page.getByRole("button", { name: "עדכון המופע בהצעה" }).click();
			await page
				.getByRole("button", { name: "שמירת עדכון", exact: true })
				.click();
			await expect(page.getByRole("heading", { level: 1 })).toContainText(
				title,
			);
			expect(await createdContributionId(page)).toBe(prId);
			await changes.click();
			await expect(review.locator("mark")).toHaveText("בן עמרם");
			await expect(repair).toHaveCount(0);
			await capture(page, testInfo, "article-reference-repaired");
			expect(await readContent()).toBe(revised);
			if (reviewer) {
				const href = `https://xn--febl3a.co.il/pedia/${entrySlug}`;
				const editorPage = await page.context().newPage();
				await editorPage.goto(`/articles/${articleId}`);
				const editor = editorPage.locator(".tiptap");
				const editableBody = editorPage
					.getByText("תוכן המאמר", { exact: true })
					.locator("..");
				await expect(editor).toContainText("בן עמרם");
				await expect(editor.getByRole("link", { name: "בן עמרם" })).toHaveCount(
					0,
				);
				await capture(
					editorPage,
					testInfo,
					"article-reference-editor-before",
					editableBody,
				);
				await page
					.getByRole("button", { name: "מיזוג PR", exact: true })
					.click();
				await expect(
					page.getByRole("heading", { name: "ההצעה מוזגה בהצלחה" }),
				).toBeVisible();
				const merged = revised.replace(
					"בן עמרם",
					['<a href="', href, '">בן עמרם</a>'].join(""),
				);
				expect(await readContent()).toBe(merged);

				const staleDraft = "טיוטה משלי בעורך שנפתח לפני המיזוג";
				await editor.fill(staleDraft);
				await editorPage
					.getByRole("button", { name: "שמור עכשיו", exact: true })
					.click();
				await expect(
					editorPage.getByRole("link", {
						name: "פתח את הגרסה העדכנית בכרטיסייה חדשה",
					}),
				).toBeVisible();
				await expect(editor).toHaveText(staleDraft);
				expect(await readContent()).toBe(merged);
				await capture(
					editorPage,
					testInfo,
					"article-reference-stale-editor-protected",
				);

				await editorPage.reload();
				await expect(
					editor.getByRole("link", { name: "בן עמרם" }),
				).toHaveAttribute("href", href);
				await capture(
					editorPage,
					testInfo,
					"article-reference-editor-after",
					editableBody,
				);
				await editorPage.close();
			} else {
				await page
					.getByRole("button", { name: "סגירה ללא מיזוג", exact: true })
					.click();
			}
		} finally {
			if (articleId !== undefined)
				await conn.execute("DELETE FROM tanah_article WHERE id=?", [articleId]);
			if (authorId !== undefined)
				await conn.execute("DELETE FROM tanah_author WHERE id=?", [authorId]);
			await conn.execute("DELETE FROM tanahpedia_entry WHERE id=?", [entryId]);
			await conn.end();
		}
	});

	test("filters the PR queue by an unmerged entry address and keeps the filter on return", async ({
		page,
	}, testInfo) => {
		const suffix = randomUUID().slice(0, 8);
		const prefix = `בדיקת סינון ${suffix}`;
		const fixtures = [
			{
				title: `${prefix} הראשון`,
				name: "יעד ראשון",
				address: `pr-filter-${suffix}-one`,
			},
			{
				title: `${prefix} השני`,
				name: "יעד שני",
				address: `pr-filter-${suffix}-two`,
			},
		];
		const proposedIds: string[] = [];
		try {
			for (const { title, name, address } of fixtures) {
				await page.goto("/?tab=prs&id=new");
				await page.getByLabel("כותרת", { exact: true }).fill(title);
				await page
					.getByLabel("תיאור", { exact: true })
					.fill("הצעה עם יעד ייחודי לבדיקת סינון התור.");
				await page
					.getByRole("button", { name: "+ הוספת מקור", exact: true })
					.click();
				await page
					.getByLabel("הפניה למקור", { exact: true })
					.fill("בראשית יא כו");
				await page
					.getByLabel("ציטוט רלוונטי", { exact: true })
					.fill("ויולד את אברם");
				await page
					.getByRole("combobox", { name: "סוג שינוי", exact: true })
					.selectOption("entry");
				await page.getByLabel("כותרת", { exact: true }).nth(1).fill(name);
				await page.getByLabel("שם ייחודי", { exact: true }).fill(address);
				await page.getByLabel("שם תצוגה", { exact: true }).fill(name);
				await page
					.getByRole("button", { name: "פתיחת PR", exact: true })
					.click();
				await expect(page.getByRole("heading", { level: 1 })).toContainText(
					title,
				);
				const id = await createdContributionId(page);
				proposedIds.push(id);
			}

			const queue = new URLSearchParams({ tab: "prs", q: prefix });
			await page.goto(`/?${queue}`);
			const first = page.getByRole("link", { name: fixtures[0].title });
			const second = page.getByRole("link", { name: fixtures[1].title });
			await expect(first).toBeVisible();
			await expect(second).toBeVisible();
			await capture(page, testInfo, "subject-filter-queue-before");

			await page.getByRole("button", { name: "סינון לפי יעד השינוי" }).click();
			const picker = page.getByRole("region", { name: "בחירת יעד השינוי" });
			await picker
				.getByRole("combobox", { name: "סוג יעד השינוי" })
				.selectOption("address");
			await picker
				.getByRole("searchbox", { name: "חיפוש יעד שינוי" })
				.fill(fixtures[0].address);
			const results = picker.getByRole("list", { name: "יעדי שינוי שנמצאו" });
			await expect(results.getByRole("button")).toHaveCount(1);
			await results.getByRole("button").click();
			const key = `address:${fixtures[0].address}`;
			await expect(page).toHaveURL(
				(url) => url.searchParams.get("subject") === key,
			);
			await expect(first).toBeVisible();
			await expect(second).toHaveCount(0);
			await capture(page, testInfo, "subject-filter-queue-after");

			await first.click();
			await expect(page.getByRole("heading", { level: 1 })).toContainText(
				fixtures[0].title,
			);
			await page.getByRole("link", { name: "חזרה לרשימה" }).click();
			await expect(page).toHaveURL(
				(url) => url.searchParams.get("subject") === key,
			);
			await page.reload();
			await expect(first).toBeVisible();
			await expect(second).toHaveCount(0);
			await page
				.getByRole("button", { name: "ניקוי סינון לפי יעד השינוי" })
				.click();
			await expect(page).toHaveURL((url) => !url.searchParams.has("subject"));
			await expect(second).toBeVisible();
		} finally {
			for (const id of proposedIds) {
				await page.goto(`/?tab=prs&id=${id}`);
				await page
					.getByRole("button", { name: "סגירה ללא מיזוג", exact: true })
					.click();
				await expect(
					page.getByRole("button", { name: "פתיחה מחדש", exact: true }),
				).toBeVisible();
			}
		}
	});

	test("creates an evidence-backed metadata-only entry PR with a domain diff", async ({
		page,
	}, testInfo) => {
		const title = `הצעת מטא-נתונים ${randomUUID()}`;
		await page.goto("/pull-requests");
		await page.getByRole("link", { name: "+ PR חדש", exact: true }).click();
		await page.getByLabel("כותרת", { exact: true }).fill(title);
		await page
			.getByLabel("תיאור", { exact: true })
			.fill("הצעת בדיקה מבוססת מקור. הערך לא ייווצר לפני אישור ומיזוג.");
		await page
			.getByRole("button", { name: "+ הוספת מקור", exact: true })
			.click();
		await page.getByLabel("הפניה למקור", { exact: true }).fill("בראשית יא כו");
		await page
			.getByLabel("ציטוט רלוונטי", { exact: true })
			.fill("ויולד את אברם");
		await page
			.getByRole("combobox", { name: "סוג שינוי", exact: true })
			.selectOption("entry");
		await page.getByLabel("כותרת", { exact: true }).nth(1).fill("אברם");
		await page
			.getByLabel("שם ייחודי", { exact: true })
			.fill(`בדיקה-${randomUUID()}`);
		await page.getByLabel("שם תצוגה", { exact: true }).fill("אברם");
		await page.getByRole("button", { name: "פתיחת PR", exact: true }).click();
		await expect(page.getByRole("heading", { level: 1 })).toContainText(title);
		await expect(
			page.getByRole("button", { name: "מיזוג PR", exact: true }),
		).toBeDisabled();
		await expect(
			page.getByText("נדרש אישור מ-doradsoft", { exact: true }).first(),
		).toBeVisible();
		await page.getByRole("tab", { name: "שינויים 1", exact: true }).click();
		await expect(page.getByRole("table")).toBeVisible();
		await expect(
			page.getByText(
				"הערך ייווצר עם מטא-נתונים וגוף ריק. טקסט הערך נכתב בנפרד על ידי עורך.",
			),
		).toBeVisible();
		await expect(page.locator(".contribution-diff tbody")).toContainText(
			"אברם",
		);
		await capture(page, testInfo, "metadata-entry-domain-diff");
		// Fault injection is confined to the staging record this test created in
		// loopback tanah_test. No encyclopedia content or production DB is touched.
		const configured = new URL(process.env.DB_URL ?? "");
		if (
			!["localhost", "127.0.0.1", "[::1]"].includes(configured.hostname) ||
			!/^\/tanah_(?:test|e2e_[a-f0-9]{4,16})$/.test(configured.pathname)
		)
			throw new Error("Migration E2E requires a loopback Tanah test fixture");
		const id = await createdContributionId(page);
		// mysql2 does not accept the Rust populator's URL-only ssl-mode option.
		configured.searchParams.delete("ssl-mode");
		const connection = await mysql.createConnection({
			uri: configured.toString(),
			...allowLoopbackMysqlPublicKeyRetrieval(configured.hostname),
		});
		try {
			const [rows] = await connection.execute<RowDataPacket[]>(
				"SELECT data FROM tanahpedia_contribution WHERE id=? AND title=?",
				[id, title],
			);
			if (rows.length !== 1) throw new Error("Owned staging PR missing");
			const item =
				typeof rows[0].data === "string"
					? JSON.parse(rows[0].data)
					: rows[0].data;
			const migration = {
				id: randomUUID(),
				status: "failed",
				from: 99,
				to: 1,
				at: new Date().toISOString(),
				steps: [],
				error: "Fixture: missing conversion from a retired API",
				sequence: JSON.stringify(item.changes),
			};
			item.apiVersion = 99;
			item.apiMigration = migration;
			item.apiMigrationHistory = [migration];
			await connection.execute(
				"UPDATE tanahpedia_contribution SET data=?, version=version+1 WHERE id=? AND title=?",
				[JSON.stringify(item), id, title],
			);
		} finally {
			await connection.end();
		}
		await page.reload();
		await expect(
			page.getByText("couldn't migrate to latest API", { exact: true }).first(),
		).toBeVisible();
		await page.getByRole("tab", { name: "שינויים 1", exact: true }).click();
		await expect(page.getByRole("table")).toHaveCount(0);
		await expect(
			page.locator(".contribution-raw-sequence").first(),
		).toContainText('"kind": "entry"');
		await expect(
			page.getByRole("button", { name: "מיזוג PR", exact: true }),
		).toBeDisabled();
		await capture(page, testInfo, "api-migration-failed-raw-sequence");
		await page.getByRole("button", { name: "תיקון הרצף", exact: true }).click();
		await page
			.getByRole("button", { name: "שמירת רצף מתוקן", exact: true })
			.click();
		await expect(
			page.getByText("couldn't migrate to latest API", { exact: true }),
		).toHaveCount(0);
		await page.getByRole("tab", { name: "שינויים 1", exact: true }).click();
		await expect(page.getByRole("table")).toBeVisible();
		await page.getByRole("tab", { name: "תיאור ודיון 0", exact: true }).click();
		await page.getByText(/^הצגת גרסה 1 -/).click();
		await expect(
			page.locator(".contribution-raw-sequence").first(),
		).toContainText('"kind": "entry"');
		await capture(page, testInfo, "recovered-pr-retained-history");
		await page
			.getByRole("button", { name: "סגירה ללא מיזוג", exact: true })
			.click();
	});

	test("keeps queue controls usable at a narrow mobile viewport", async ({
		page,
	}, testInfo) => {
		await page.setViewportSize({ width: 390, height: 844 });
		await page.goto("/issues");
		await expect(
			page.getByRole("heading", { name: "פניות", exact: true }),
		).toBeVisible();
		await expect(
			page.getByRole("link", { name: "+ פנייה חדשה", exact: true }),
		).toBeVisible();
		await capture(page, testInfo, "mobile-issues-queue");
		for (const viewport of [390, 812, 1024, 1280]) {
			await page.setViewportSize({ width: viewport, height: 844 });
			const width = await page.evaluate(() => ({
				document: document.documentElement.scrollWidth,
				viewport: innerWidth,
			}));
			expect(width.document).toBeLessThanOrEqual(width.viewport);
			if (viewport === 812)
				await capture(page, testInfo, "medium-width-admin-navigation");
		}
	});
});
