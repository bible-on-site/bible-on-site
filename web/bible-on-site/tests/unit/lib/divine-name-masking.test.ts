import {
	containsDivineName,
	DEFAULT_DIVINE_NAME_MASKING,
	type DivineNameMaskingSettings,
	maskDivineNameText,
	maskDivineNameValue,
} from "@/lib/divine-name-masking";

const enabled = (
	patch: Partial<DivineNameMaskingSettings> = {},
): DivineNameMaskingSettings => ({
	...DEFAULT_DIVINE_NAME_MASKING,
	enabled: true,
	elohim: "hyphen",
	yhwh: "heh",
	el: "hyphen",
	shaddai: "hyphen",
	...patch,
});

describe("maskDivineNameValue", () => {
	describe("when masking is disabled", () => {
		it("returns every name form unchanged", () => {
			for (const value of ["יְהוָ֑ה", "אֱלֹהִ֑ים", "אֵ֑ל", "שַׁדַּ֥י"])
				expect(
					maskDivineNameValue(value, {
						...DEFAULT_DIVINE_NAME_MASKING,
						enabled: false,
					}),
				).toBe(value);
		});
	});

	describe("יהוה", () => {
		const s = enabled();
		it.each([
			["יְהוָ֑ה", "ה֑'"],
			["יהוה", "ה'"],
			["בַּֽיהוָ֔ה", "בֽה֔'"],
			["וַֽיהוָ֖ה", "וֽה֖'"],
			["לַ֭יהוָה", "ל֭ה'"],
			["וּבַֽיהוָ֔ה", "ובֽה֔'"],
		])("masks %s as %s", (value, expected) =>
			expect(maskDivineNameValue(value, s)).toBe(expected),
		);
		it("masks with ד' when chosen", () =>
			expect(maskDivineNameValue("יְהוָ֑ה", enabled({ yhwh: "dalet" }))).toBe(
				"ד֑'",
			));
		it("masks with the custom text when chosen", () =>
			expect(
				maskDivineNameValue(
					"וַֽיהוָ֖ה",
					enabled({ yhwh: "custom", yhwhCustom: "השם" }),
				),
			).toBe("וֽהשם֖"));
		it("keeps the word untouched when custom text is blank", () =>
			expect(
				maskDivineNameValue(
					"יְהוָ֑ה",
					enabled({ yhwh: "custom", yhwhCustom: "  " }),
				),
			).toBe("יְהוָ֑ה"));
		it("re-appends trailing paseq and maqaf", () => {
			expect(maskDivineNameValue("יְהוָ֣ה ׀", s)).toBe("ה֣' ׀");
			expect(maskDivineNameValue("יְהוָה־", s)).toBe("ה'־");
		});
		it("leaves other words alone", () => {
			for (const value of ["יְהוֹשֻׁ֑עַ", "יְהוֹרָ֥ם"])
				expect(maskDivineNameValue(value, s)).toBe(value);
		});
	});

	describe("אלהים", () => {
		const s = enabled();
		it.each([
			["אֱלֹהִ֑ים", "א-לה֑ים"],
			["אֱלֹהֵ֗ינוּ", "א-לה֗ינו"],
			["אֱלֹהֶֽיךָ", "א-להֽיך"],
			["אֱלֹהַ֔י", "א-לה֔י"],
			["וְאֱלֹהִ֖ים", "וא-לה֖ים"],
			["לֵֽאלֹהִ֑ים", "לֽא-לה֑ים"],
			["מֵהָאֱלֹהִים֙", "מהא-להים֙"],
			["אֱלָהָ֔א", "א-לה֔א"],
			["אֱלָהֲה֔וֹן", "א-להה֔ון"],
			["אֱלָהֲךְ֙", "א-להך֙"],
			["אֱלֹהִים־", "א-להים־"],
		])("masks %s as %s", (value, expected) =>
			expect(maskDivineNameValue(value, s)).toBe(expected),
		);
		it.each([
			["אֱלֹהִ֑ים", "אלק֑ים"],
			["אֱלֹהֵ֗ינוּ", "אלק֗ינו"],
			["אֱלֹהַ֔י", "אלק֔י"],
			["אֱלוֹהַ֥", "אלוק֥ה"],
			["אֱלֹהֵיהֶ֑ם", "אלקיה֑ם"],
			["בֵּאלֹהִ֖ים", "באלק֖ים"],
		])("masks %s as %s with אלקים", (value, expected) =>
			expect(maskDivineNameValue(value, enabled({ elohim: "elokim" }))).toBe(
				expected,
			),
		);
		it("keeps the word as-is when אלהים is chosen", () =>
			expect(maskDivineNameValue("אֱלֹהִ֑ים", enabled({ elohim: "asis" }))).toBe(
				"אֱלֹהִ֑ים",
			));
		it("applies custom text to the stem and keeps prefix and suffix", () =>
			expect(
				maskDivineNameValue(
					"וְאֱלֹהֵינוּ֙",
					enabled({ elohim: "custom", elohimCustom: "אלופו" }),
				),
			).toBe("ואלופונו֙"));
		it("leaves אלה-lookalikes alone", () => {
			for (const value of ["אֵ֣לֶּה", "אֲלֵהֶ֗ם", "אֲלֵהֶ֜ן", "אֵ֥לּוּ"])
				expect(maskDivineNameValue(value, s)).toBe(value);
		});
	});

	describe("אל", () => {
		const s = enabled();
		it.each([
			["אֵ֑ל", "א֑-ל"],
			["לְאֵ֖ל", "לא֖-ל"],
			["מֵאֵ֣ל", "מא֣-ל"],
			["הָאֵ֤ל", "הא֤-ל"],
			["וְהָאֵל֙", "והא-ל֙"],
			["בְּאֵ֣ל", "בא֣-ל"],
			["אֵל־", "א-ל־"],
		])("masks %s as %s", (value, expected) =>
			expect(maskDivineNameValue(value, s)).toBe(expected),
		);
		it("masks unpointed אל (documented ambiguity)", () =>
			expect(maskDivineNameValue("אל", s)).toBe("א-ל"));
		it("masks אל written with presentation-form letters", () =>
			// U+FB31 is בּ (BET WITH DAGESH) — NFD decomposes it, so the word
			// still parses as prefix ב + אל just like the pointed form.
			expect(maskDivineNameValue("בּאל", s)).toBe("בא-ל"));
		it.each([
			["אֶ֖ל"],
			["אַ֣ל"],
			["אֲלֵהֶ֗ם"],
			["וְאֶל־"],
			["הֹאֶ֖ל"],
			["שְׁאֵ֔ל"],
			["שְׁמוּאֵ֑ל"],
			["דָּנִיֵּ֔אל"],
			["יִשְׂרָאֵֽל"],
			["יִשָּׂאֵ֥ל"],
			["דָּנָאֵ֖ל"],
		])("leaves %s alone", (value) =>
			expect(maskDivineNameValue(value, s)).toBe(value),
		);
		it("leaves אל as-is when that option is chosen", () =>
			expect(maskDivineNameValue("אֵ֑ל", enabled({ el: "asis" }))).toBe("אֵ֑ל"));
	});

	describe("שדי", () => {
		const s = enabled();
		it.each([
			["שַׁדַּ֥י", "שד֥-י"],
			["וְשַׁדַּ֖י", "ושד֖-י"],
			["שדי", "שד-י"],
		])("masks %s as %s", (value, expected) =>
			expect(maskDivineNameValue(value, s)).toBe(expected),
		);
		it.each([["שְׂדֵ֖י"], ["שָׂדַ֖י"], ["בִּשְׂדֵ֖י"], ["שָׁדַ֖י"]])("leaves %s alone", (value) =>
			expect(maskDivineNameValue(value, s)).toBe(value),
		);
		it("masks with custom text when chosen", () =>
			expect(
				maskDivineNameValue(
					"לְשַׁדַּ֥י",
					enabled({ shaddai: "custom", shaddaiCustom: "אל שדי" }),
				),
			).toBe("לאל שדי֥"));
		it("keeps שדי as-is when that option is chosen", () =>
			expect(maskDivineNameValue("שַׁדַּ֥י", enabled({ shaddai: "asis" }))).toBe(
				"שַׁדַּ֥י",
			));
	});

	it("leaves words with non-Hebrew body characters alone", () => {
		const s = enabled();
		for (const value of ["אcב", "א1ב"]) {
			expect(maskDivineNameValue(value, s)).toBe(value);
		}
	});
	it("leaves a word that starts with a combining mark alone", () =>
		expect(maskDivineNameValue("ְאל", enabled())).toBe("ְאל"));
	it("leaves a word longer than any name form alone", () =>
		// Eleven letters — no divine-name form exceeds nine.
		expect(maskDivineNameValue("אָבָגָדָהָוָזָחָטָיָכָ", enabled())).toBe("אָבָגָדָהָוָזָחָטָיָכָ"));
	it("leaves אל whose aleph carries qamats qatan alone", () =>
		expect(maskDivineNameValue("אׇל", enabled())).toBe("אׇל"));
	it("keeps the word untouched when the אלהים custom text is blank", () =>
		expect(
			maskDivineNameValue(
				"אֱלֹהִ֑ים",
				enabled({ elohim: "custom", elohimCustom: "  " }),
			),
		).toBe("אֱלֹהִ֑ים"));
	it("keeps the word untouched when the שדי custom text is blank", () =>
		expect(
			maskDivineNameValue(
				"שַׁדַּ֥י",
				enabled({ shaddai: "custom", shaddaiCustom: "" }),
			),
		).toBe("שַׁדַּ֥י"));

	it("keeps every taam and no vowel of a hidden name", () => {
		const s = enabled();
		for (const value of ["יְהוָ֣ה ׀", "מֵהָאֱלֹהִים֙", "וְהָאֵ֤ל", "לְשַׁדַּ֥י"]) {
			const masked = maskDivineNameValue(value, s);
			const marks = (text: string) =>
				[...text].filter((ch) => /\p{Mn}/u.test(ch));
			const taamim = marks(value).filter((ch) =>
				/[\u0591-\u05ae\u05bd]/.test(ch),
			);
			expect(marks(masked)).toEqual(taamim);
		}
	});

	it("carries two taamim, once each, on a one-letter replacement", () => {
		expect(maskDivineNameValue("יְהוָ֨ה֙", enabled())).toBe("ה֨֙'");
		expect(maskDivineNameValue("יְהוָ֙ה֙", enabled())).toBe("ה֙'");
	});

	it("shows custom text without letters as it is", () =>
		expect(
			maskDivineNameValue(
				"יְהוָ֑ה",
				enabled({ yhwh: "custom", yhwhCustom: "***" }),
			),
		).toBe("***"));

	it("does not touch ptuha/stuma markers or non-Hebrew text", () => {
		const s = enabled();
		for (const value of ["פ", "ס", "׀", "12:34", ""])
			expect(maskDivineNameValue(value, s)).toBe(value);
	});
});

describe("maskDivineNameText", () => {
	it("masks every divine-name word in a pasuk string", () =>
		expect(maskDivineNameText("וַיִּשְׁמַ֤ע יְהוָה֙ וַיִּתְאַנַּ֥ף בְּיִשְׂרָאֵ֑ל", enabled())).toBe(
			"וַיִּשְׁמַ֤ע ה֙' וַיִּתְאַנַּ֥ף בְּיִשְׂרָאֵ֑ל",
		));
	it("handles maqaf-joined compounds word-by-word", () =>
		expect(maskDivineNameText("יְהוָה־אֱלֹהֵינוּ֙", enabled())).toBe("ה'־א-להינו֙"));
	it("returns text unchanged when disabled", () =>
		expect(
			maskDivineNameText("יְהוָ֑ה אֱלֹהִ֖ים", {
				...DEFAULT_DIVINE_NAME_MASKING,
				enabled: false,
			}),
		).toBe("יְהוָ֑ה אֱלֹהִ֖ים"));
});

describe("containsDivineName", () => {
	it.each([
		"יְהוָ֑ה",
		"אֱלֹהִ֑ים",
		"אֵ֑ל",
		"אל",
		"שַׁדַּ֥י",
		"שדי",
		"בּאל",
		"מֵהָאֱלֹהִים֙",
		"בְּרֵאשִׁית אֱלֹהִ֑ים",
		"יְהוָה־אֱלֹהֵינוּ֙",
		"שְׂדֵ֖י־שַׁדַּ֥י",
		"  ־ יְהוָ֣ה ׀  ",
		"וּמֵאֵ֗ל יִקְרָא֙",
	])("keeps a reactive boundary for the supported name in %s", (text) => {
		expect(containsDivineName(text)).toBe(true);
		expect(maskDivineNameText(text, enabled())).not.toBe(text);
	});

	it.each([
		"",
		"  ־ ־ ",
		"בְּרֵאשִׁית",
		"אֵ֣לֶּה",
		"אֶ֖ל",
		"אַ֣ל",
		"וְאֶל־",
		"שְׂדֵ֖י",
		"שָׂדַ֖י",
		"שָׁדַ֖י",
		"שְׁמוּאֵ֑ל",
		"יְהוֹשֻׁ֑עַ",
		"ְאל",
		"שלום אֶל־שְׂדֵ֖י",
		"שלום\tיהוה",
		"\nיהוה",
	])("leaves invariant text static: %s", (text) => {
		expect(containsDivineName(text)).toBe(false);
		expect(maskDivineNameText(text, enabled())).toBe(text);
	});

	it("retains names whose current or default preference leaves them unchanged", () => {
		const text = "שַׁדַּ֥י";
		expect(maskDivineNameText(text, DEFAULT_DIVINE_NAME_MASKING)).toBe(text);
		expect(maskDivineNameText(text, enabled({ enabled: false }))).toBe(text);
		expect(containsDivineName(text)).toBe(true);
		expect(maskDivineNameText(text, enabled({ shaddai: "hyphen" }))).toBe(
			"שד֥-י",
		);
	});
});
