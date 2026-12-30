use niqqud::{Display, Kind, Kind::*, Reading, analyze, audit, corpus::Verse, point};

fn check(r: &Reading, word: usize, letter: usize, kind: Kind) {
    let w = &r.words[word - 1];
    assert!(
        w.findings
            .iter()
            .any(|f| (f.letter, f.kind) == (letter, kind)),
        "{w:?} missing {kind:?} at {letter}"
    );
}

#[test]
fn sheva_pairs_and_sheva_on_a_geminate() {
    let r = analyze("בְּרֵאשִׁ֖ית מִשְׁפְּחֹתָ֖ם שָׁמַרְתְּ דַּבְּרוּ מַלְכֵי רִנְנוּ");
    check(&r, 1, 1, ShevaNa);
    check(&r, 1, 1, DageshKal);
    check(&r, 2, 2, ShevaNah);
    check(&r, 2, 3, ShevaNa);
    check(&r, 2, 3, DageshKal);
    check(&r, 3, 3, ShevaNah);
    check(&r, 3, 4, ShevaNah);
    check(&r, 4, 2, ShevaNa);
    check(&r, 4, 2, DageshHazak);
    check(&r, 5, 2, ShevaNah);
    check(&r, 6, 2, ShevaNa);
    // Gen.1.20 has a second medial sheva without a dagesh.
    let r = analyze("יִשְׁרְצ֣וּ");
    check(&r, 1, 2, ShevaNah);
    check(&r, 1, 3, ShevaNa);
}

#[test]
fn long_and_short_vowels_mater_and_stress() {
    let r = analyze("חָכְמָה חׇכְמָה חֵטְא֙ וּכְתַבְתָּם יוּכְלוּן פִּינְחָס וַיֹּאמְרוּ");
    for (i, l, k) in [
        (1, 2, ShevaUnresolved),
        (2, 2, ShevaNah),
        (3, 2, ShevaNah),
        (4, 2, ShevaNah),
        (5, 3, ShevaNa),
        (6, 3, ShevaNa),
        (7, 4, ShevaNa),
    ] {
        check(&r, i, l, k);
    }
    let r = analyze("וַיֵּ֣דְע֔וּ רֹ֝דְפַ֗י וַיֵּ֨צְא֜וּ הַֽלְוִיִּם נִמְלָֽטְנוּ׃");
    for (i, l, k) in [
        (1, 3, ShevaNa),
        (2, 2, ShevaNa),
        (3, 3, ShevaNa),
        (4, 2, ShevaNah),
        (5, 4, ShevaNah),
    ] {
        check(&r, i, l, k);
    }
    check(&analyze("נִֽמְלָֽטְנוּ׃"), 1, 4, ShevaUnresolved);
    // Gen.19.5 places stress before the silent alef, unlike וַיֹּאמְרוּ above.
    check(&analyze("וַיֹּ֣אמְרוּ"), 1, 4, ShevaNah);
    check(&analyze("יְכָונְיָ֨ה"), 1, 4, ShevaUnresolved);
    check(
        &point("Ps.124.7", "נמלטנו", "נִמְלָֽטְנוּ׃").unwrap(),
        1,
        4,
        ShevaNah,
    );
}

#[test]
fn aramaic_sections_withhold_the_hebrew_long_vowel_rule() {
    for (id, spelling, reading, letter) in [
        ("Dan.2.4", "לעלמין", "לְעָלְמִ֣ין", 3),
        ("Ezra.4.8", "ספרא", "סָֽפְרָ֔א", 2),
        ("Ezra.7.13", "לירושלם", "לִֽירוּשְׁלֶ֛ם", 5),
    ] {
        let r = point(id, spelling, reading).unwrap();
        check(&r, 1, letter, ShevaUnresolved);
    }
}

#[test]
fn an_uncertain_preceding_point_does_not_imply_a_light_dagesh() {
    // 1Sam.17.35 has an unpointed yod before tav.
    check(&analyze("וַהֲמִיתִּֽיו"), 1, 5, DotUnresolved);
    // A conflicting vowel on the shin invalidates both decisions.
    let r = analyze("מִשְַׁפְּחֹתָ֖ם");
    check(&r, 1, 2, ShevaUnresolved);
    check(&r, 1, 3, DotUnresolved);
}

#[test]
fn dagesh_context_includes_previous_word() {
    let r = analyze("אַ֥רְצָה כְּנָֽעַן מַה־פָּרַצְתָּ וַעֲבָדֶ֥יךָ בָּ֖אוּ");
    for i in [2, 4, 6] {
        check(&r, i, 1, DageshHazak);
    }
    check(&r, 4, 4, DageshKal);
    let r = point("Gen.38.29", "מה פרצת", "מַה־פָּרַצְתָּ").unwrap();
    check(&r, 2, 1, DageshHazak);
    assert_eq!(r.pointed, "מַה פָּרַצְתָּ");
    check(&analyze("מַה ׀ פָּרַצְתָּ"), 2, 1, DageshKal);
    check(&analyze("אַ֣רְצָה כְּנָעַן"), 2, 1, DotUnresolved);
}

#[test]
fn shuruq_and_mappiq_never_receive_a_heavy_dot() {
    let r = analyze("בָּ֔הּ טָוּוּ וַיְצַוּוּ הַוּוֹת וּלְצַוּ֣וֹת אּ");
    check(&r, 1, 2, Mappiq);
    check(&r, 2, 2, DotUnresolved);
    check(&r, 2, 3, Shuruq);
    check(&r, 3, 4, DageshHazak);
    check(&r, 3, 5, Shuruq);
    check(&r, 4, 2, DageshHazak);
    check(&r, 5, 4, DageshHazak);
    check(&r, 6, 1, DotUnresolved);
    assert!(
        r.display(Display::Unicode18)
            .starts_with("בָּ֔הּ טָוּוּ וַיְצַו\u{05c9}וּ")
    );
}

#[test]
fn shetei_does_not_override_an_internal_silent_sheva() {
    let r = analyze("שְׁתֵּי שְׁתַּיִם וַיִּשְׁתַּ֖חוּ בִּשְׁתֵּ֣י אַתְּ וְאָתְּ שְׁתָּֽיִם׃");
    for i in [1, 2, 7] {
        check(&r, i, 1, ShevaNa);
        check(&r, i, 2, DotUnresolved);
    }
    for (i, l) in [(3, 3), (4, 2)] {
        check(&r, i, l, ShevaNah);
        check(&r, i, l + 1, DageshKal);
    }
    for (i, l) in [(5, 2), (6, 3)] {
        check(&r, i, l, ShevaNah);
        check(&r, i, l, DageshKal);
    }
}

#[test]
fn discard_only_an_extra_pashta_after_a_matching_etnahta() {
    for (id, source) in [("Jer.15.18", "אֲנוּשָׁ֑ה"), ("Jer.27.13", "וּבַדָּ֑בֶר")]
    {
        let input = format!("{source}֙");
        let r = point(id, &input, source).unwrap();
        assert_eq!(r.pointed, source);
        assert_eq!(r.words[0].original, input);
        assert!(!r.words[0].findings.iter().any(|f| f.kind == PashtaMilra));
        assert_eq!(analyze(&input).pointed, input);
    }
    let other = point("Num.8.18", "וָאֶקַּח֙", "וָאֶקַּ֖ח").unwrap();
    assert_eq!(other.pointed, "וָאֶקַּח֙");
}

#[test]
fn pashta_is_not_a_standalone_qadma() {
    let r = analyze("לָאוֹר֙ תֹ֙הוּ֙ תֹ֨הוּ֙ וַיִּקְרָ֨א תְרוּעָ֙ה");
    check(&r, 1, 4, PashtaMilra);
    for i in [2, 3] {
        check(&r, i, 1, PashtaMilel);
        check(&r, i, 3, PashtaEcho);
    }
    assert!(r.words[3].findings.iter().all(|f| f.kind != PashtaMilel));
    check(&r, 5, 4, PashtaUnresolved);
    assert_eq!(r.display(Display::Legacy), "לָאוֹר֙ תֹ֨הוּ֙ תֹ֨הוּ֙ וַיִּקְרָ֨א תְרוּעָ֙ה");
    let fixed = point("Ezra.3.11", "תְרוּעָ֙ה", "תְרוּעָ֨ה").unwrap();
    assert_eq!(fixed.pointed, "תְרוּעָ֨ה");
    check(&point("Gen.1.2", "תֹהוּ֙", "תֹ֙הוּ֙").unwrap(), 1, 1, PashtaMilel);
    check(
        &point("Exod.20.10", "ויום", "וְי֨וֹם֙").unwrap(),
        1,
        4,
        PashtaUnresolved,
    );
}

#[test]
fn an_aligned_reading_resolves_a_qadma_on_sheva() {
    // 2Chr.6.16, Aleppo 224v. Keep the written position in the original.
    let manuscript = "לְעַבְדְּ֨ךָ";
    let reading = "לְעַבְדְּךָ֨";
    let r = point("2Chr.6.16", manuscript, reading).unwrap();
    assert_eq!(r.words[0].original, manuscript);
    assert_eq!(r.pointed, reading);
    check(&r, 1, 4, ShevaNa);
    check(&r, 1, 5, Qadma);

    // The displaced accent in the site's Ezek.13.19 moves in the other direction.
    let r = point("Ezek.13.19", "וַתְּחַלֶּלְ֨נָה", "וַתְּחַלֶּ֨לְנָה").unwrap();
    assert_eq!(r.pointed, "וַתְּחַלֶּ֨לְנָה");
    check(&r, 1, 4, Qadma);
    check(&r, 1, 5, ShevaNah);
    let sheva = r.words[0]
        .findings
        .iter()
        .find(|f| f.kind == ShevaNah && f.letter == 5)
        .unwrap();
    assert_eq!(sheva.rule, "after_stress");
}

#[test]
fn a_sheva_alone_cannot_supply_a_new_stress_position() {
    let text = "לְעַבְדְּ֨ךָ";
    for r in [
        analyze(text),
        point("2Chr.6.16", text, "לְעַבְדְּךָ").unwrap(),
        point("2Chr.6.16", text, "לְעַבְדְּ֨ךָ").unwrap(),
    ] {
        assert_eq!(r.pointed, text);
        check(&r, 1, 4, QadmaUnresolved);
        assert!(!r.words[0].findings.iter().any(|f| f.kind == Qadma));
    }
}

#[test]
fn metiga_before_zaqef_is_distinct_from_qadma_even_across_maqaf() {
    for (id, text, reference, letter) in [
        ("Gen.41.12", "וַנְּ֨סַפֶּר־ל֔וֹ", "וַ֨נְּסַפֶּר־ל֔וֹ", 2),
        ("Ezra.10.1", "וּכְ֨הִתְוַדֹּת֔וֹ", "וּכְהִתְוַדֹּת֔וֹ", 2),
    ] {
        let r = point(id, text, reference).unwrap();
        assert_eq!(r.pointed, text);
        check(&r, 1, letter, Metiga);
    }
    let reference = "וַ֨נְּסַפֶּר־ל֔וֹ";
    check(
        &point("Gen.41.12", "ונספר לו", reference).unwrap(),
        1,
        1,
        Metiga,
    );
    let mixed = point("Gen.41.12", "וַנְּ֨סַפֶּר־לו", reference).unwrap();
    assert_eq!(mixed.pointed, "וַנְּ֨סַפֶּר־ל֔וֹ");
    check(&mixed, 1, 2, Metiga);
    let other = point("Gen.41.12", "ונספר־ל֖וֹ", reference).unwrap();
    assert_eq!(other.pointed, "וַ֨נְּסַפֶּר־ל֖וֹ");
    assert!(!other.words[0].findings.iter().any(|f| f.kind == Metiga));
    check(&analyze("בְּכַ֨זֶּבְכֶ֔ם"), 1, 2, Metiga);
    check(&analyze("לְעַבְדְּךָ֨ דָוִ֔יד"), 1, 5, Qadma);

    // Gen.21.33. The short vowel explains the silent sheva, not primary stress.
    let r = analyze("וַיִּ֨קְרָא־שָׁ֔ם");
    check(&r, 1, 2, Metiga);
    assert!(
        r.words[0]
            .findings
            .iter()
            .any(|f| f.kind == ShevaNah && f.letter == 3 && f.rule == "short_vowel")
    );
}

#[test]
fn same_vowels_different_accents_and_split_features() {
    // Exod.34.10, Gen.3.14, Gen.32.18
    let r = analyze("אַתָּ֨ה אַתָּה֙ אַ֙תָּה֙");
    check(&r, 1, 2, Qadma);
    check(&r, 2, 3, PashtaMilra);
    check(&r, 3, 1, PashtaMilel);
    check(&r, 3, 3, PashtaEcho);
    assert_eq!(r.display(Display::Legacy), "אַתָּ֨ה אַתָּה֙ אַ֨תָּה֙");
    let mut split = vec![];
    for word in &r.words {
        for finding in &word.findings {
            if finding.legacy_split_feature == Some("ss06") {
                assert_eq!(finding.feature(), None);
                split.push((word.index, finding.letter));
            }
        }
    }
    assert_eq!(split, [(3, 1), (3, 3)]);
    let r = analyze("הַמַּ֙יִם֙");
    assert_eq!(
        r.words[0]
            .findings
            .iter()
            .filter(|f| f.letter == 2)
            .filter_map(|f| f.legacy_split_feature)
            .collect::<Vec<_>>(),
        ["ss05", "ss06"]
    );
}

#[test]
fn non_guttural_hataf_qamats_keeps_the_o_vowel_in_both_displays() {
    for (id, text, source, expected, letter) in [
        ("Esth.2.5", "מרדכי", "מׇרְדֳּכַ֗י", "מׇרְדׇּכַ֗י", 3),
        ("Gen.41.5", "שִׁבֳּלִ֗ים", "שִׁבֳּלִ֗ים", "שִׁבׇּלִ֗ים", 2),
        ("Dan.2.15", "קדם", "קֳדָ֣ם", "קׇדָ֣ם", 1),
    ] {
        let r = point(id, text, source).unwrap();
        assert_eq!(r.words[0].original, text);
        assert_eq!(r.pointed, expected);
        assert!(r.words[0].findings.iter().any(|f| f.letter == letter
            && f.kind == QamatsQatan
            && f.rule == "non_guttural_hataf_qamats"));
        for mode in [Display::Legacy, Display::Unicode18] {
            let rendered = r.display(mode);
            assert!(!rendered.contains('\u{05b3}'));
            assert_eq!(rendered.matches('ׇ').count(), expected.matches('ׇ').count());
        }
        assert_eq!(analyze(expected).pointed, expected);
    }
    let r = analyze("מִֽמׇּחֳרָ֔ת אֳנִיֹּ֔ת אׇהֳלֹֽה עֳנִ֥י מָרְדֳּכַי שִׁבֳּלִים");
    assert_eq!(r.pointed, "מִֽמׇּחֳרָ֔ת אֳנִיֹּ֔ת אׇהֳלֹֽה עֳנִ֥י מָרְדׇּכַי שִׁבׇּלִים");
    assert_eq!(r.words[4].original, "מָרְדֳּכַי");
}

#[test]
fn hataf_patah_outside_gutturals_is_read_as_sheva_with_its_own_context() {
    let r = analyze("הַֽמֲלֵאָ֥ה הַֽמֲנַשֶּׁ֑ה וְהַֽמֲאַסֵּ֗ף גֲלִ֑י הַאֲזִ֥ינָה חֲלוֹם");
    assert_eq!(r.pointed, "הַֽמְלֵאָ֥ה הַֽמְנַשֶּׁ֑ה וְהַֽמְאַסֵּ֗ף גְלִ֑י הַאֲזִ֥ינָה חֲלוֹם");
    check(&r, 1, 2, ShevaNah);
    check(&r, 2, 2, ShevaNah);
    check(&r, 3, 3, ShevaNah);
    check(&r, 4, 1, ShevaNa);
}

#[test]
fn mazuz_readings_are_local_and_traceable() {
    for (id, word, l) in [
        ("Song.7.3", "שָׁרְרֵךְ֙", 2),
        ("Jer.5.6", "יְשָׁדְדֵ֔ם", 3),
        ("Jer.49.28", "וְשָׁדְד֖וּ", 3),
        ("Ps.9.14", "חָֽנְנֵ֬נִי", 2),
    ] {
        let r = point(id, word, word).unwrap();
        check(&r, 1, l, ShevaNah);
        check(&r, 1, l - 1, QamatsQatan);
        assert_eq!(r.pointed, word.replace('ָ', "ׇ"));
        assert_eq!(
            r.words[0]
                .findings
                .iter()
                .filter(|f| f.rule.ends_with("/11713/"))
                .count(),
            2
        );
    }
    for (id, word, l) in [
        ("Num.1.18", "וַיִּתְיַֽלְד֥וּ", 5),
        ("Exod.18.20", "יֵ֣לְכוּ", 2),
        ("Exod.18.21", "שֹׂ֣נְאֵי", 2),
    ] {
        let r = point(id, word, word).unwrap();
        check(&r, 1, l, ShevaNa);
        assert!(
            r.words[0]
                .findings
                .iter()
                .any(|f| f.rule.ends_with("/1595/"))
        );
    }
    assert_eq!(analyze("חָֽנְנֵ֬נִי").pointed, "חָֽנְנֵ֬נִי");
    check(&analyze("יֵ֣לְכוּ"), 1, 2, ShevaNah);
}

#[test]
fn alignment_and_rendering_are_lossless_for_unrelated_marks() {
    let text = "  בְּרֵאשִׁ֖ית־בָרָ֣א ׀\nאֱלֹהִ֑ים׃";
    let r = point("Gen.1.1", text, "בְּרֵאשִׁית בָּרָא אֱלֹהִים").unwrap();
    assert_eq!(r.pointed, text.replace("בָ", "בָּ"));
    for mismatch in ["ברא", "בראשית ברא אלהם", "בראשיתברא אלהים", ""]
    {
        assert!(point("Gen.1.1", text, mismatch).is_err());
    }
    let stacked = "לׅׄוּׅׄלֵׅ֗ׄאׅׄ יְרוּשָׁלִַ֗ם בְּ\u{034f}ֽרֵאשִׁית בֲ\u{200d}ֽ הַמַּ֙יִם֙";
    let r = analyze(stacked);
    assert_eq!(r.words[3].original, "בֲ\u{200d}ֽ");
    assert_eq!(r.pointed, stacked.replace("בֲ", "בְ"));
    assert_eq!(r.words[4].original, "הַמַּ֙יִם֙");
    let rich = r.display(Display::Unicode18);
    assert!(rich.contains("בּ\u{05c8}\u{034f}ֽ"));
    assert!(rich.ends_with("הַמ\u{05c9}ַ֨יִם֙"));
    assert_eq!(
        analyze(&rich).display(Display::Legacy),
        r.display(Display::Legacy)
    );
    let r = analyze("דַּבְּרוּ");
    let features: Vec<_> = r.words[0]
        .findings
        .iter()
        .filter_map(|f| f.feature())
        .collect();
    assert_eq!(features, ["ss04", "ss05"]);
}

#[test]
fn qri_overlay_keeps_raw_numbering_and_the_original_values() {
    let v = Verse {
        id: "Gen.8.17".into(),
        perek: 8,
        pasuk: 17,
        segments: vec![(1, "כָּל־".into()), (2, "הַחַיָּ֨ה".into()), (15, "הַיְצֵ֣א".into())],
    };
    let r = audit(&v, Some("כׇּל־הַחַיָּ֨ה הַיְצֵ֣א")).unwrap();
    assert_eq!(r.pointed, "כׇּל־הַחַיָּ֨ה הַיְצֵ֣א");
    assert_eq!(r.words[2].segment, Some(15));
    assert_eq!(v.segments[0].1, "כָּל־");
}
