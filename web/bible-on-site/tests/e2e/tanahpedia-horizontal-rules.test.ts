import { randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import mysql from "mysql2/promise";
import { expect, test } from "../util/playwright/test-fixture";

const entryId = randomUUID();
const uniqueName = `hr-fixture-${entryId.slice(0, 8)}`;
const fixtureUrl = `/pedia/${encodeURIComponent(uniqueName)}`;
const content =
	"<p>פסקה ראשונה<br>שורה שנייה</p><hr><p>פסקה אמצעית</p><hr><p>פסקה אחרונה</p>";
const homepageId = randomUUID();
let homepageUrl = "";
const homepageContent = "<p>פתיחת קטגוריה</p><hr><p>אחרי הקו</p>";

let connection: mysql.Connection | undefined;

test.beforeAll(async ({ browser: _browser }, testInfo) => {
	const url = new URL(process.env.DB_URL ?? "");
	if (!["localhost", "127.0.0.1", "::1", "[::1]"].includes(url.hostname))
		throw new Error("Horizontal-rule fixture requires loopback MySQL");
	const host = url.hostname.startsWith("[")
		? url.hostname.slice(1, -1)
		: url.hostname;
	const options: mysql.ConnectionOptions = {
		host,
		port: Number(url.port || 3306),
		user: decodeURIComponent(url.username),
		password: decodeURIComponent(url.password),
		database: decodeURIComponent(url.pathname.slice(1)),
	};
	// mysql2 3.26 requires explicit loopback opt-in for caching_sha2_password;
	// older versions do not know the option, so add it only when present there.
	const mysql2Version = createRequire(__filename)("mysql2/package.json")
		.version as string;
	const [major, minor] = mysql2Version.split(".").map(Number);
	if (major > 3 || (major === 3 && minor >= 26))
		Object.assign(options, { allowPublicKeyRetrieval: true });
	const homepageEntityType =
		testInfo.project.name === "Mobile" ? "SAYING" : "OBJECT";
	homepageUrl = `/pedia/${encodeURIComponent(homepageEntityType === "SAYING" ? "אמרות" : "חפצים")}`;
	connection = await mysql.createConnection(options);
	await connection.execute(
		"INSERT INTO tanahpedia_entry (id, unique_name, title, content) VALUES (?,?,?,?)",
		[entryId, uniqueName, "בדיקת קווים מפרידים", content],
	);
	await connection.execute(
		"INSERT INTO tanahpedia_category_homepage (id, entity_type, layout_type, content) VALUES (?,?,'LIST',?)",
		[homepageId, homepageEntityType, homepageContent],
	);
});

test.afterAll(async () => {
	await connection?.execute("DELETE FROM tanahpedia_entry WHERE id = ?", [
		entryId,
	]);
	await connection?.execute(
		"DELETE FROM tanahpedia_category_homepage WHERE id = ?",
		[homepageId],
	);
	await connection?.end();
});

function alpha(color: string): number {
	const rgba = color.match(/^rgba\([^,]+,[^,]+,[^,]+,\s*([\d.]+)\)$/);
	if (rgba) return Number(rgba[1]);
	const srgb = color.match(
		/^color\(srgb\s+[\d.]+\s+[\d.]+\s+[\d.]+\s*\/\s*([\d.]+)\)$/,
	);
	return srgb ? Number(srgb[1]) : 1;
}

// The category-homepage fixture uses a singleton entity_type key within each project.
test.describe.configure({ mode: "serial" });

test.describe("Tanahpedia horizontal rules", () => {
	test("renders multiple authored separators inside the prose column without disturbing line breaks", async ({
		page,
	}, testInfo) => {
		await page.goto(fixtureUrl);

		const article = page.locator("article");
		const rules = article.locator("hr");
		await expect(rules).toHaveCount(2);
		await expect(article.locator("br")).toHaveCount(1);

		const text = ((await article.textContent()) ?? "").replace(/\s+/g, " ");
		expect(text.indexOf("פסקה ראשונה")).toBeLessThan(
			text.indexOf("פסקה אמצעית"),
		);
		expect(text.indexOf("פסקה אמצעית")).toBeLessThan(
			text.indexOf("פסקה אחרונה"),
		);

		const articleBox = await article.boundingBox();
		for (const rule of await rules.all()) {
			const style = await rule.evaluate((el) => {
				const computed = getComputedStyle(el);
				return {
					borderTopWidth: computed.borderTopWidth,
					borderTopColor: computed.borderTopColor,
					marginTop: computed.marginTop,
					marginBottom: computed.marginBottom,
				};
			});
			expect(style.borderTopWidth).toBe("1px");
			expect(alpha(style.borderTopColor)).toBeGreaterThan(0.2);
			expect(Number.parseFloat(style.marginTop)).toBeGreaterThanOrEqual(24);
			expect(Number.parseFloat(style.marginBottom)).toBeGreaterThanOrEqual(24);

			const ruleBox = await rule.boundingBox();
			expect(articleBox).not.toBeNull();
			expect(ruleBox).not.toBeNull();
			expect(
				Math.abs((ruleBox?.width ?? 0) - (articleBox?.width ?? 0)),
			).toBeLessThanOrEqual(1);
		}
		await testInfo.attach("horizontal-rules-light", {
			body: await article.screenshot(),
			contentType: "image/png",
		});
	});

	test("uses theme-aware separator colors in light and dark reading surfaces", async ({
		page,
	}, testInfo) => {
		const colors: string[] = [];
		for (const colorScheme of ["light", "dark"] as const) {
			await page.emulateMedia({ colorScheme });
			await page.goto(fixtureUrl);
			colors.push(
				await page
					.locator("article hr")
					.first()
					.evaluate((el) => getComputedStyle(el).borderTopColor),
			);
			await testInfo.attach(`horizontal-rules-${colorScheme}`, {
				body: await page.locator("article").screenshot(),
				contentType: "image/png",
			});
		}
		expect(colors[0]).not.toBe(colors[1]);
		for (const color of colors) expect(alpha(color)).toBeGreaterThan(0.2);
	});

	test("renders authored separators in category homepage prose", async ({
		page,
	}) => {
		await page.goto(homepageUrl);

		const homepage = page.locator('[class*="homepageContent"]');
		const rule = homepage.locator("hr");
		await expect(rule).toHaveCount(1);
		const style = await rule.evaluate((el) => {
			const computed = getComputedStyle(el);
			return {
				borderTopWidth: computed.borderTopWidth,
				borderTopColor: computed.borderTopColor,
			};
		});
		expect(style.borderTopWidth).toBe("1px");
		expect(alpha(style.borderTopColor)).toBeGreaterThan(0.2);
	});
});
