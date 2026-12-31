use niqqud::{Kind::*, Reading, audit, corpus::Verse};

fn local(id: &str, text: &str) -> Reading {
    audit(
        &Verse {
            id: id.into(),
            perek: 1,
            pasuk: 1,
            segments: vec![(1, text.into())],
        },
        None,
    )
    .unwrap()
}

#[test]
fn qere_on_yod_depends_on_the_hiriq_and_existing_point() {
    let text = "יְהֹוִ֔ה יֱהֹוִ֔ה יְהֹוָ֥ה וְלֵיהֹוִ֥ה";
    let r = local("Ps.68.21", text);
    assert_eq!(r.pointed, "יֱהֹוִ֔ה יֱהֹוִ֔ה יְהֹוָ֥ה וְלֵיהֹוִ֥ה");
    assert_eq!(r.words[0].original, "יְהֹוִ֔ה");
    assert_eq!(local("Ps.68.21", &r.pointed).pointed, r.pointed);
}

#[test]
fn cymbals_only_change_the_second_tsadi_in_the_approved_verse() {
    let input = "וּֽבְצֶלְצֶלִֽים׃";
    let r = local("2Sam.6.5", input);
    assert_eq!(r.pointed, "וּֽבְצֶלְצְלִֽים׃");
    let findings = &r.words[0].findings;
    assert!(findings.iter().any(|f| f.letter == 4 && f.kind == ShevaNah));
    assert!(findings.iter().any(|f| f.letter == 5 && f.kind == ShevaNa));
    assert_eq!(local("2Sam.6.6", input).pointed, input);
}

#[test]
fn maqaf_shortens_kol_but_neither_a_long_ending_nor_accented_kal() {
    for (input, expected) in [
        ("כָּל־הָאָרֶץ", "כׇּל־הָאָרֶץ"),
        ("וְכָל־הָעָם", "וְכׇל־הָעָם"),
        ("וּבְכָל־אֶרֶץ", "וּבְכׇל־אֶרֶץ"),
        ("מִכָּל־הָעַמִּים", "מִכׇּל־הָעַמִּים"),
    ] {
        let r = local("Gen.1.1", input);
        assert_eq!(r.pointed, expected);
        assert!(
            r.words[0]
                .findings
                .iter()
                .any(|f| f.kind == QamatsQatan && f.rule == "kol_maqaf")
        );
    }
    for text in [
        "וְכָ֥ל בַּשָּׁלִ֖שׁ",
        "כָּל",
        "כָּֽל־הָעָם",
        "הָעָם־הַזֶּה",
        "הֵיכָל־יְרוּשָׁלַיִם",
        "אוּכָל־אָכֹל",
    ] {
        assert_eq!(local("Isa.40.12", text).pointed, text);
    }
}

#[test]
fn audible_closed_syllables_get_short_qamats_before_sheva_and_gemination() {
    let input = "מָרְדֳּכַ֗י קָרְבָּנ֛וֹ חָכְמָ֖ה אָזְנֵ֣י קָדְשׁוֹ֙ קָדְשְׁךָ חָנֵּ֣נִי וַיָּ֣קָם וַתָּ֤שָׁב";
    let r = local("Esth.2.5", input);
    assert_eq!(r.pointed, "מׇרְדׇּכַ֗י קׇרְבָּנ֛וֹ חׇכְמָ֖ה אׇזְנֵ֣י קׇדְשׁוֹ֙ קׇדְשְׁךָ חׇנֵּ֣נִי וַיָּ֣קׇם וַתָּ֤שׇׁב");
    assert_eq!(r.words[0].original, "מָרְדֳּכַ֗י");
    for w in &r.words[..6] {
        assert!(
            w.findings
                .iter()
                .any(|f| f.letter == 2 && f.kind == ShevaNah)
        );
    }
    assert!(
        r.words[1]
            .findings
            .iter()
            .any(|f| f.letter == 3 && f.kind == DageshKal)
    );
    assert!(
        r.words[6]
            .findings
            .iter()
            .any(|f| f.letter == 2 && f.kind == DageshHazak)
    );
    assert_eq!(local("Esth.2.5", &r.pointed).pointed, r.pointed);
}

#[test]
fn keep_stress_ambiguous_forms_and_aramaic_out_of_hebrew_shortening() {
    let input = "שָׁמָֽרְתָּ אָכָ֣לְתָּ בְּהִקָּדְשִׁי אַהֲרֹן כַָּל־הָאָרֶץ חָכְמ֖וּ חָכ\u{05c8}מָה קָדְשׁוּ בָּתִּים כָּתְבָה מִצְרַיְמָה מִמָּחֳרָת וַיָּשָֽׁב׃";
    assert_eq!(local("Gen.1.1", input).pointed, input);
    let aramaic = "לְעָלְמִ֣ין וְסָרְבָּלֵיהוֹן גֱּלִ֣י";
    let r = local("Dan.2.30", aramaic);
    assert_eq!(r.pointed, "לְעָלְמִ֣ין וְסָרְבָּלֵיהוֹן גְּלִ֣י");
    assert!(
        r.words[0]
            .findings
            .iter()
            .any(|f| f.kind == ShevaUnresolved)
    );
    assert!(r.words[2].findings.iter().any(|f| f.kind == ShevaNa));
}

#[test]
fn independent_evidence_distinguishes_long_qamats_from_ambiguous_sheva() {
    let r = local("Gen.1.2", "הָיְתָה יָדְךָ נָתְנוּ בָּרֲכוּ֙ אָֽמְרָ֣ה שָֽׁמְרָ֣ה מָלְכָה");
    for w in &r.words[..6] {
        assert!(
            w.findings
                .iter()
                .any(|f| f.letter == 2 && f.kind == ShevaNa),
            "{w:?}"
        );
    }
    assert!(
        r.words[6]
            .findings
            .iter()
            .any(|f| f.kind == ShevaUnresolved)
    );
}

#[test]
fn the_same_spelling_has_distinct_nominal_and_verbal_readings() {
    let noun = local("Exod.31.3", "בְּחָכְמָ֛ה");
    let verb = local("Zech.9.2", "חָֽכְמָ֖ה");
    assert_eq!(noun.pointed, "בְּחׇכְמָ֛ה");
    assert_eq!(verb.pointed, "חָֽכְמָ֖ה");
    assert!(
        noun.words[0]
            .findings
            .iter()
            .any(|f| f.kind == ShevaNah && f.letter == 3)
    );
    assert!(
        verb.words[0]
            .findings
            .iter()
            .any(|f| f.kind == ShevaNa && f.letter == 2)
    );
}

#[test]
fn local_nouns_and_infinitives_keep_distinct_verb_readings() {
    let input = "לְאָכְלָ֔ה אָכְלָה וְאָכְלָה בְּמָלְכ֣וֹ מָלְכוּ נָכְרִי חָפְשִׁי חָפְנִי יָרָבְעָם";
    assert_eq!(
        local("Gen.1.1", input).pointed,
        "לְאׇכְלָ֔ה אָכְלָה וְאָכְלָה בְּמׇלְכ֣וֹ מָלְכוּ נׇכְרִי חׇפְשִׁי חׇפְנִי יָרׇבְעָם"
    );
    let r = local("Lev.25.2", "וְשָׁבְתָ֣ה");
    assert!(
        r.words[0]
            .findings
            .iter()
            .any(|f| f.kind == ShevaNa && f.letter == 3)
    );
}
