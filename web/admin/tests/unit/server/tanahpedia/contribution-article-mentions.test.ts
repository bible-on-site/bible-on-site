import { createHash } from "node:crypto";
import { beforeEach, expect, it, vi } from "vitest";
import type { ArticleMentionChangeInput } from "~/lib/tanahpedia/contribution-article-mentions";
import {
	applyArticleMentionChange,
	articleMentionText,
	findArticleMentionOccurrences,
	prepareArticleMentionChange,
	readArticleMentionComparison,
	readArticleMentionSource,
	readArticleMentionState,
} from "~/server/tanahpedia/contribution-article-mentions.server";

const db = vi.hoisted(() => ({
	one: vi.fn(),
	query: vi.fn(),
	execute: vi.fn(),
	sync: vi.fn(),
}));
vi.mock("~/server/db", () => ({
	txQueryOne: db.one,
	txQuery: db.query,
	txExecute: db.execute,
}));
vi.mock("~/server/article-content-write.server", async (importOriginal) => ({
	...(await importOriginal<
		typeof import("~/server/article-content-write.server")
	>()),
	syncArticleContentWrite: db.sync,
}));
const conn = {} as never;
const articleId = "42";
const entryId = "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa";
const otherEntryId = "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb";
const html = "<p>יצאו מירושלים.</p><p>כאן מוזכרת ירושלים הקדומה.</p>";
const hash = (source: string) =>
	createHash("sha256").update(source).digest("hex");
const currentArticle = (content: string | null) => ({
	content,
	title: "עיר",
	perekId: 12,
	authorId: 7,
});

function articleLink(slug: string, surface: string): string {
	return [
		'<a href="https://xn--febl3a.co.il/pedia/',
		encodeURIComponent(slug),
		'">',
		surface,
		"</a>",
	].join("");
}

function change(source = html, quote = "ירושלים"): ArticleMentionChangeInput {
	const [anchor] = findArticleMentionOccurrences(source, quote);
	return {
		kind: "article_mentions",
		targetId: articleId,
		after: { contentHash: hash(source), links: [{ entryId, ...anchor }] },
	};
}

beforeEach(() => {
	vi.resetAllMocks();
	db.one.mockResolvedValue(currentArticle(html));
	db.execute.mockResolvedValue({ affectedRows: 1 });
	db.query.mockImplementation(
		async (_conn, sql: string, identifiers: string[]) =>
			[
				{ id: entryId, title: "ירושלים", uniqueName: "ירושלים" },
				{ id: otherEntryId, title: "עיר אחרת", uniqueName: "עיר-אחרת" },
			].filter((row) =>
				identifiers.includes(
					sql.includes("WHERE unique_name") ? row.uniqueName : row.id,
				),
			),
	);
});

it("preserves raw UTF-16 offsets and decodes character references in the review context", () => {
	const source = "<p>😀 עיר&nbsp;י&#x5e8;ושלים העתיקה\r\nהיום.</p>";
	const [anchor] = findArticleMentionOccurrences(source, "ירושלים");
	expect(anchor).toMatchObject({
		prefix: "😀 עיר\u00a0",
		quote: "ירושלים",
		suffix: " העתיקה\nהיום.",
	});
	expect(anchor.spanStart).toBe(source.indexOf("י&#x5e8;"));
	expect(source.slice(anchor.spanStart, anchor.spanEnd)).toBe("י&#x5e8;ושלים");
	expect(findArticleMentionOccurrences("<p>&fjlig;</p>", "fj")).toHaveLength(1);
	expect(findArticleMentionOccurrences("<p>&fjlig;</p>", "f")).toEqual([]);
	expect(
		findArticleMentionOccurrences("<p>A &notit שלום</p>", "שלום")[0].prefix,
	).toBe("A ¬it ");
});

it("preserves literal entity-shaped prose and skips text without a verified raw span", () => {
	const source = "<p>&unknown;&nbsp; ירושלים.</p>";
	const [anchor] = findArticleMentionOccurrences(source, "ירושלים");
	expect(anchor.prefix).toBe("&unknown;\u00a0 ");
	expect(source.slice(anchor.spanStart, anchor.spanEnd)).toBe("ירושלים");
	expect(
		findArticleMentionOccurrences("<p>א\u0000 ירושלים.</p>", "ירושלים"),
	).toEqual([]);
	expect(findArticleMentionOccurrences("<p>A < B</p>", "A < B")).toEqual([]);
	expect(
		findArticleMentionOccurrences("<p>A &lt; B</p>", "A < B"),
	).toHaveLength(1);
});

it("ignores other occurrences of the same words when their surrounding prose differs", async () => {
	const input = change();
	const edited = [
		"<p>נזכרה ירושלים הקדומה.</p>",
		"<p>כאן מוזכרת ירושלים החדשה.</p>",
		html,
	].join("");
	db.one.mockResolvedValue(currentArticle(edited));
	const reviewed = await prepareArticleMentionChange(conn, input, {
		refresh: true,
	});
	expect(reviewed.after).toEqual({
		contentHash: hash(edited),
		links: [
			{
				...input.after.links[0],
				spanStart: edited.lastIndexOf("ירושלים"),
				spanEnd: edited.lastIndexOf("ירושלים") + "ירושלים".length,
			},
		],
	});
});

it("only selects whole words in an eligible text node and keeps existing anchor text as agent context", () => {
	const source = `<p data-name="ירושלים > ירושלים">מירושלים, <a href="/pedia/ירושלים">ירושלים</a>.
	<!-- ירושלים --><script>ירושלים</script><style>ירושלים</style>
	<span hidden>ירושלים</span><svg><text>ירושלים</text></svg><textarea>ירושלים</textarea>
	<span>ירו<b>שלים</b></span><b>בירושלים</b> ולבסוף <em>ירושלים</em>.</p>`;
	const [location, ...others] = findArticleMentionOccurrences(
		source,
		"ירושלים",
	);
	expect(others).toEqual([]);
	expect(location.spanStart).toBe(source.lastIndexOf("ירושלים"));
	expect(findArticleMentionOccurrences(source, " ")).toEqual([]);
	expect(
		findArticleMentionOccurrences(
			"<p>שלום <em>ירושלים</em>.</p>",
			"שלום ירושלים",
		),
	).toEqual([]);
	expect(
		articleMentionText(
			"<p>העיר <a href='/old'>ירושלים</a><script>אחר</script></p><p>שלום&nbsp;עיר</p>",
		),
	).toBe("העיר ירושלים\n\nשלום\u00a0עיר");
});

it("limits context size without splitting surrogate pairs", () => {
	const [found] = findArticleMentionOccurrences(
		[
			"<p>",
			"א".repeat(100),
			"😀",
			"א".repeat(78),
			" ירושלים ",
			"א".repeat(78),
			"😀",
			"א".repeat(100),
			"</p>",
		].join(""),
		"ירושלים",
	);
	expect(found.prefix).toBe(`${"א".repeat(78)} `);
	expect(found.suffix).toBe(` ${"א".repeat(78)}`);
});

it("shows surrounding prose across inline formatting while rejecting formatted word fragments", () => {
	const source = "<p><b>בירו</b>שלים.</p><p>בעיר <em>ירושלים</em> הקדומה.</p>";
	const [anchor] = findArticleMentionOccurrences(source, "ירושלים");
	expect(anchor).toMatchObject({ prefix: "בעיר ", suffix: " הקדומה." });
	expect(source.slice(anchor.spanStart, anchor.spanEnd)).toBe("ירושלים");
	expect(findArticleMentionOccurrences(source, "שלים")).toEqual([]);
});

it("offers Hebrew-prefix suffixes to editors and skips unrelated fragments", () => {
	const source = "<p>מִמֹשֶׁה. לֹמֹשֶׁה. ברמֹשֶׁה. למֹשֶׁהו. 2ממֹשֶׁה.</p>";
	const quote = "מֹשֶׁה";
	expect(findArticleMentionOccurrences(source, quote)).toEqual([]);
	const matches = findArticleMentionOccurrences(source, quote, {
		includePrefixed: true,
	});
	expect(matches.map(({ spanStart }) => spanStart)).toEqual([
		source.indexOf(quote),
		source.indexOf(quote, source.indexOf(quote) + 1),
	]);
	expect(
		findArticleMentionOccurrences("<p>ובמִירושלים.</p>", "ירושלים", {
			includePrefixed: true,
		}),
	).toEqual([]);
	expect(
		findArticleMentionOccurrences("<p><b>וּבִ</b>ירושלים.</p>", "ירושלים", {
			includePrefixed: true,
		}),
	).toHaveLength(1);
});

it.each([
	{ html: "<p>וג'ורג'יה.</p>", quote: "ג'ורג'" },
	{ html: "<p>וג'ורג'יה.</p>", quote: "וג'ורג" },
	{ html: "<p>ג'ורג'יה.</p>", quote: "'ורג'יה" },
	{ html: "<p>ג'ורג'יה.</p>", quote: "ורג'יה" },
	{ html: "<p>גּ'וֹרְג׳יָה.</p>", quote: "גּ'וֹרְג׳" },
	{ html: "<p>גּ'וֹרְג׳יָה.</p>", quote: "וֹרְג׳יָה" },
	{ html: "<p>א'במשה.</p>", quote: "משה" },
	{ html: "<p>וג׳ורג׳<b>יה</b>.</p>", quote: "ג׳ורג׳" },
	{ html: "<p>וג&#39;ורג&#39;יה.</p>", quote: "וג'ורג" },
	{ html: "<p>בצה״ל.</p>", quote: "בצה" },
	{ html: '<p>בצה"ל.</p>', quote: "ל" },
])("skips partial joined words ($quote)", ({ html, quote }) => {
	expect(findArticleMentionOccurrences(html, quote)).toEqual([]);
	expect(
		findArticleMentionOccurrences(html, quote, { includePrefixed: true }),
	).toEqual([]);
});

it("accepts complete joined names, terminal abbreviations and quoted words", () => {
	const html = "<p>וג'ורג'יה, ג'ורג' כתב 'משה' ור' יצחק.</p>";
	const options = { includePrefixed: true };
	for (const quote of ["ג'ורג'יה", "ג'ורג'", "משה", "ר' יצחק"]) {
		const matches = findArticleMentionOccurrences(html, quote, options);
		expect(matches).toHaveLength(1);
		expect(html.slice(matches[0].spanStart, matches[0].spanEnd)).toBe(quote);
	}
	expect(findArticleMentionOccurrences(html, "וג'ורג'יה")).toHaveLength(1);
	expect(findArticleMentionOccurrences(html, "ג'ורג'")).toHaveLength(1);
});

it("keeps unrelated Latin possessive matching", () => {
	expect(
		findArticleMentionOccurrences("<p>James's report.</p>", "James"),
	).toHaveLength(1);
});

it("keeps only an exact saved legacy anchor that splits a joined name", async () => {
	const source = "<p>וג'ורג'יה.</p>";
	const quote = "וג'ורג'";
	const input = {
		kind: "article_mentions",
		targetId: articleId,
		after: {
			contentHash: hash(source),
			links: [
				{
					entryId,
					quote,
					spanStart: 3,
					spanEnd: 3 + quote.length,
					prefix: "",
					suffix: "יה.",
				},
			],
		},
	} satisfies ArticleMentionChangeInput;
	db.one.mockResolvedValue(currentArticle(source));
	await expect(prepareArticleMentionChange(conn, input)).rejects.toThrow(
		"בחר את המופע מחדש",
	);
	await expect(
		prepareArticleMentionChange(
			conn,
			{
				...input,
				after: {
					...input.after,
					links: [{ ...input.after.links[0], entryId: otherEntryId }],
				},
			},
			{ previous: input.after },
		),
	).rejects.toThrow("בחר את המופע מחדש");
	const reviewed = await prepareArticleMentionChange(conn, input, {
		previous: input.after,
	});
	expect(reviewed.after).toEqual(input.after);
	await applyArticleMentionChange(conn, reviewed);
	expect(db.execute).toHaveBeenCalledOnce();

	db.one.mockResolvedValue(currentArticle("<p>הקדמה.</p><p>וג'ורג'יה.</p>"));
	await expect(
		prepareArticleMentionChange(conn, input, {
			refresh: true,
			previous: input.after,
		}),
	).rejects.toThrow("בחר את המופע מחדש");
});

it.each([
	{ source: "<p>ור' יצחק הקלמן כתב.</p>", quote: "ר' יצחק הקלמן", prefix: "ו" },
	{ source: "<p>וּר׳ יצחק הקלמן כתב.</p>", quote: "ר׳ יצחק הקלמן", prefix: "וּ" },
	{ source: '<p>ור" יצחק הקלמן כתב.</p>', quote: 'ר" יצחק הקלמן', prefix: "ו" },
	{
		source: "<p>ובְר״ יצחק הקלמן כתב.</p>",
		quote: "ר״ יצחק הקלמן",
		prefix: "ובְ",
	},
])(
	"finds exact abbreviation spans after a Hebrew prefix",
	({ source, quote, prefix }) => {
		const [anchor, ...others] = findArticleMentionOccurrences(source, quote, {
			includePrefixed: true,
		});
		expect(others).toHaveLength(0);
		expect(anchor).toMatchObject({ prefix, quote });
		expect(source.slice(anchor.spanStart, anchor.spanEnd)).toBe(quote);
	},
);

it("rebases and publishes a narrowed Hebrew word while retaining the exact prefix and entity markup", async () => {
	const source = "<p>הוא בא &#x5de;ִ&#x5d9;רושלים.</p>";
	const [anchor] = findArticleMentionOccurrences(source, "ירושלים", {
		includePrefixed: true,
	});
	expect(anchor.prefix).toBe("הוא בא מִ");
	expect(source.slice(anchor.spanStart, anchor.spanEnd)).toBe("&#x5d9;רושלים");
	const input = {
		kind: "article_mentions",
		targetId: articleId,
		after: { contentHash: hash(source), links: [{ entryId, ...anchor }] },
	} satisfies ArticleMentionChangeInput;
	const edited = "<p>הקדמה.</p><p>הוא בא &#x5de;ִ&#x5d9;רושלים.</p>";
	db.one.mockResolvedValue(currentArticle(edited));
	const prepared = await prepareArticleMentionChange(conn, input, {
		refresh: true,
	});
	await applyArticleMentionChange(conn, prepared);
	expect(db.execute).toHaveBeenCalledWith(
		conn,
		expect.stringContaining("UPDATE tanah_article SET content"),
		[
			"<p>הקדמה.</p><p>הוא בא &#x5de;ִ" +
				articleLink("ירושלים", "&#x5d9;רושלים") +
				".</p>",
			42,
			hash(edited),
		],
	);
});

it("reads a specific current snapshot and blocks missing articles", async () => {
	const source = await readArticleMentionSource(conn, articleId);
	expect(source).toEqual({
		articleId,
		title: "עיר",
		perekId: 12,
		authorId: 7,
		html,
		contentHash: hash(html),
		existing: [],
	});
	expect(db.one.mock.calls[0][1]).not.toContain("FOR UPDATE");
	expect(db.query).not.toHaveBeenCalled();
	db.one.mockResolvedValueOnce(currentArticle(null));
	await expect(
		readArticleMentionSource(conn, articleId, "share"),
	).resolves.toMatchObject({ html: "", contentHash: hash("") });
	expect(db.one.mock.calls[1][1]).toContain("FOR SHARE");
	db.one.mockResolvedValueOnce(null);
	await expect(readArticleMentionSource(conn, articleId)).rejects.toThrow(
		"לא נמצא מאמר",
	);
});

it("locks the article and only keeps existing overlapping rows in the reviewed base", async () => {
	const source = [
		"<p>",
		articleLink("ירושלים", "זה היעד"),
		'</p><p><a data-link-type="internal" href="עיר-אחרת">מקום נוסף</a></p>',
	].join("");
	db.one.mockResolvedValue(currentArticle(source));
	const overlapping = {
		entryId,
		spanStart: source.indexOf("זה היעד"),
		spanEnd: source.indexOf("זה היעד") + "זה היעד".length,
	};
	await expect(
		readArticleMentionState(conn, articleId, {
			contentHash: hash(source),
			links: [{ ...overlapping, quote: "זה היעד", prefix: "", suffix: "" }],
		}),
	).resolves.toEqual({
		contentHash: hash(source),
		perekId: 12,
		authorId: 7,
		existing: [overlapping],
	});
	expect(db.one.mock.calls[0][1]).toContain("FOR UPDATE");
	expect(db.query.mock.calls[0][1]).toContain("FOR SHARE");
	expect(db.query.mock.calls[0][2]).toEqual(["ירושלים", "עיר-אחרת"]);
});

it("detects renamed and removed destinations without changing the article snapshot", async () => {
	const input = change();
	const original = await prepareArticleMentionChange(conn, input);
	db.query.mockResolvedValueOnce([
		{ id: entryId, title: "ירושלים הקדומה", uniqueName: "ירושלים-הקדומה" },
	]);
	const compared = await readArticleMentionComparison(
		conn,
		articleId,
		input.after,
	);
	expect(compared.before).toEqual(original.before);
	expect(compared.labels).toMatchObject({
		[`entryTitle:${entryId}`]: "ירושלים הקדומה",
		[`entryUniqueName:${entryId}`]: "ירושלים-הקדומה",
	});
	expect(db.one.mock.calls[1][1]).toContain("FOR SHARE");
	expect(db.query.mock.calls[1][1]).toContain("FOR SHARE");
	db.query.mockResolvedValueOnce([]);
	await expect(
		readArticleMentionComparison(conn, articleId, input.after),
	).rejects.toThrow("ערך היעד של הקישור אינו קיים");
});

it("re-anchors an unchanged unique context after a separate paragraph changes", async () => {
	const edited = ["<p>הקדמה חדשה.</p>", html].join("");
	db.one.mockResolvedValue(currentArticle(edited));
	const input = change();
	await expect(prepareArticleMentionChange(conn, input)).rejects.toThrow(
		"לא ניתן לזהות בוודאות",
	);
	await expect(
		prepareArticleMentionChange(conn, input, { refresh: true }),
	).resolves.toMatchObject({
		before: { contentHash: hash(edited) },
		after: {
			contentHash: hash(edited),
			links: [
				{ ...findArticleMentionOccurrences(edited, "ירושלים")[0], entryId },
			],
		},
	});
});

it.each([
	[html, "<p>כאן מוזכרת ירושלים הקדומה.</p>"].join(""),
	"<p>כאן מוזכרת ירושלים המודרנית.</p>",
])(
	"leaves a changed or ambiguous anchor for explicit reviewer repair",
	async (edited) => {
		db.one.mockResolvedValue(currentArticle(edited));
		await expect(
			prepareArticleMentionChange(conn, change(), { refresh: true }),
		).rejects.toThrow('המופע של "ירושלים"');
	},
);

it("counts occupied matches before determining whether a stale context is unique", async () => {
	const occupied = "<p>כאן מוזכרת <a href='/existing'>ירושלים</a> הקדומה.</p>";
	db.one.mockResolvedValueOnce(currentArticle(occupied));
	await expect(
		prepareArticleMentionChange(conn, change(), { refresh: true }),
	).rejects.toThrow("חופף לקישור ידני קיים");
	const withDuplicate = [occupied, "<p>כאן מוזכרת ירושלים הקדומה.</p>"].join(
		"",
	);
	db.one.mockResolvedValueOnce(currentArticle(withDuplicate));
	expect(findArticleMentionOccurrences(withDuplicate, "ירושלים")).toHaveLength(
		1,
	);
	await expect(
		prepareArticleMentionChange(conn, change(), { refresh: true }),
	).rejects.toThrow("לא ניתן לזהות בוודאות");
});

it("counts a visible duplicate whose existing link splits the quote across formatting", async () => {
	const duplicate =
		"<p>כאן מוזכרת <a href='/existing'><strong>ירו</strong>שלים</a> הקדומה.</p>";
	const edited = [duplicate, "<p>כאן מוזכרת ירושלים הקדומה.</p>"].join("");
	db.one.mockResolvedValueOnce(currentArticle(edited));
	expect(findArticleMentionOccurrences(edited, "ירושלים")).toHaveLength(1);
	await expect(
		prepareArticleMentionChange(conn, change(), { refresh: true }),
	).rejects.toThrow("לא ניתן לזהות בוודאות");
});

it("repairs a selected occurrence and only relocates the original untouched siblings", async () => {
	const original = [html, "<p>לצד חברון העתיקה.</p>"].join("");
	const edited = [
		"<p>פתיחה חדשה.</p>",
		html,
		"<p>מהעיר חברון ועד דרומה.</p>",
	].join("");
	const previous = change(original);
	previous.after.links.push(change(original, "חברון").after.links[0]);
	const updated = change(edited, "חברון");
	updated.after.links.push({ ...previous.after.links[0] });
	db.one.mockResolvedValue(currentArticle(edited));
	const prepared = await prepareArticleMentionChange(conn, updated, {
		previous: previous.after,
	});
	expect(prepared.after.links.map(({ quote }) => quote)).toEqual([
		"ירושלים",
		"חברון",
	]);
	updated.after.links[1].entryId = otherEntryId;
	await expect(
		prepareArticleMentionChange(conn, updated, { previous: previous.after }),
	).rejects.toThrow("לא ניתן לזהות בוודאות");
});

it("requires an explicit current pick when a retained offset now has an identical copy", async () => {
	const original = [html, "<p>לצד חברון העתיקה.</p>"].join("");
	const edited = [
		html,
		"<p>מהעיר חברון ועד דרומה.</p><p>כאן מוזכרת ירושלים הקדומה.</p>",
	].join("");
	const previous = change(original);
	previous.after.links.push(change(original, "חברון").after.links[0]);
	const selected = change(edited, "חברון");
	const untouched = previous.after.links[0];
	selected.after.links.push(untouched);
	db.one.mockResolvedValue(currentArticle(edited));
	await expect(
		prepareArticleMentionChange(conn, selected, {
			refresh: true,
			previous: previous.after,
		}),
	).rejects.toThrow('המופע של "ירושלים"');
	selected.after.links[1] = {
		...untouched,
		selectedContentHash: selected.after.contentHash,
	};
	const prepared = await prepareArticleMentionChange(conn, selected, {
		refresh: true,
		previous: previous.after,
	});
	expect(prepared.after.links[0]).toEqual(untouched);
});

it("rejects existing conflicts, overlaps within a PR, and removed destinations", async () => {
	const input = change();
	const occupied = [
		"<p>יצאו מירושלים.</p><p>כאן מוזכרת ",
		articleLink("עיר-אחרת", "ירושלים"),
		" הקדומה.</p>",
	].join("");
	db.one.mockResolvedValueOnce(currentArticle(occupied));
	await expect(
		prepareArticleMentionChange(conn, input, { refresh: true }),
	).rejects.toThrow("חופף לקישור ידני קיים");
	const duplicate = {
		...input,
		after: {
			...input.after,
			links: [...input.after.links, ...input.after.links],
		},
	};
	await expect(prepareArticleMentionChange(conn, duplicate)).rejects.toThrow(
		"חופף לקישור אחר בהצעה",
	);
	db.query.mockResolvedValueOnce([]);
	await expect(prepareArticleMentionChange(conn, input)).rejects.toThrow(
		"ערך היעד של הקישור אינו קיים",
	);
});

it("patches only the reviewed occurrences, preserving surrounding HTML and character references", async () => {
	const source =
		'<p class="example">העיר י&#x5e8;ושלים מוזכרת כאן.</p><p>ועל כן ירושלים שם.</p>';
	db.one.mockResolvedValue(currentArticle(source));
	const input = change(source);
	input.after.links.push({
		...findArticleMentionOccurrences(source, "ירושלים")[1],
		entryId,
	});
	const prepared = await prepareArticleMentionChange(conn, input);
	expect(db.one.mock.calls[0][1]).toContain("FOR SHARE");
	expect(db.query.mock.calls[0][1]).toContain("FOR SHARE");
	expect(prepared.labels).toEqual({
		articleTitle: "עיר",
		[`entryTitle:${entryId}`]: "ירושלים",
		[`entryUniqueName:${entryId}`]: "ירושלים",
	});
	await applyArticleMentionChange(conn, prepared);
	const patched = [
		'<p class="example">העיר ',
		articleLink("ירושלים", "י&#x5e8;ושלים"),
		" מוזכרת כאן.</p><p>ועל כן ",
		articleLink("ירושלים", "ירושלים"),
		" שם.</p>",
	].join("");
	expect(db.execute).toHaveBeenCalledExactlyOnceWith(
		conn,
		expect.stringContaining(
			"UPDATE tanah_article SET content = ? WHERE id = ? AND SHA2",
		),
		[patched, Number(articleId), hash(source)],
	);
	expect(db.sync).toHaveBeenCalledExactlyOnceWith(
		conn,
		Number(articleId),
		patched,
	);
	await expect(
		applyArticleMentionChange(conn, { ...prepared, labels: {} }),
	).rejects.toThrow("ערך יעד השתנו");
});

it("leaves an already-applied same-target reference unchanged", async () => {
	const input = change();
	const occupied = [
		'<p>יצאו מירושלים.</p><p>כאן מוזכרת <a href="https://תנך.co.il/pedia/ירושלים">',
		"ירושלים",
		"</a> הקדומה.</p>",
	].join("");
	db.one.mockResolvedValue(currentArticle(occupied));
	const prepared = await prepareArticleMentionChange(conn, input, {
		refresh: true,
	});
	expect(prepared.before.existing).toEqual([
		{
			entryId,
			spanStart: prepared.after.links[0].spanStart,
			spanEnd: prepared.after.links[0].spanEnd,
		},
	]);
	await applyArticleMentionChange(conn, prepared);
	expect(db.execute).not.toHaveBeenCalled();
	expect(db.sync).not.toHaveBeenCalled();
});

it("does not sync derived content when the guarded update loses the article snapshot", async () => {
	const prepared = await prepareArticleMentionChange(conn, change());
	db.execute.mockResolvedValueOnce({ affectedRows: 0 });
	await expect(applyArticleMentionChange(conn, prepared)).rejects.toThrow(
		"תוכן המאמר השתנה",
	);
	expect(db.sync).not.toHaveBeenCalled();
});

it("skips external and malformed hrefs while recognizing existing relative Pedia links", async () => {
	const source =
		'<p><a href="https://unrelated.example/pedia/ירושלים">א</a> <a href="/pedia/%FF">ב</a> <a href="/pedia/ירושלים">ג</a> <a>ד</a> <a href="/pedia/ירושלים"></a> <a href="/pedia/לא-קיים">ו</a> <a href="/pedia/עיר-אחרת">ה</p>';
	db.one.mockResolvedValue(currentArticle(source));
	const state = await readArticleMentionSource(conn, articleId);
	const start = source.indexOf(">ג") + 1;
	expect(state.existing).toEqual([
		{ entryId, spanStart: start, spanEnd: start + 1 },
	]);
	expect(db.query.mock.calls[0][2]).toEqual(["ירושלים", "לא-קיים"]);
});

it("reads a single stored link when a legacy fragment requires implicit HTML nodes", async () => {
	const source = '<a href="/pedia/ירושלים">עיר</b> קדומה <p> בירושלים </a>';
	db.one.mockResolvedValue(currentArticle(source));
	const result = await readArticleMentionSource(conn, articleId, "share");
	expect(result.existing).toEqual([
		{
			entryId,
			spanStart: source.indexOf(">עיר") + 1,
			spanEnd: source.indexOf("</a>"),
		},
	]);
	expect(db.query.mock.calls[0][1]).toContain("FOR SHARE");
});

it("refuses to splice a recovered table cell into the raw span of a malformed stored anchor", async () => {
	const source =
		'<table><a href="/pedia/ירושלים">עיר<td> חברון </table> קדומה </a>';
	const selected = change(source, "חברון");
	expect(selected.after.links[0].quote).toBe("חברון");
	const input = {
		...selected,
		after: {
			...selected.after,
			links: [{ ...selected.after.links[0], entryId: otherEntryId }],
		},
	};
	db.one.mockResolvedValue(currentArticle(source));
	await expect(prepareArticleMentionChange(conn, input)).rejects.toThrow(
		"חופף לקישור ידני קיים",
	);
	expect(db.execute).not.toHaveBeenCalled();
});
