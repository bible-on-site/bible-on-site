use niqqud::{Display, Kind, analyze, audit, corpus::Verse, point};

#[test]
fn behar_supplements_the_reader_without_changing_the_analysis() {
    let mam = "וְאָמַרְתָּ֣ אֲלֵהֶ֔ם וְשָׁבְתָ֣ה הָאָ֔רֶץ שַׁבָּ֖ת לַיהֹוָֽה׃";
    let witness = "וְאָֽמַרְתָּ֣ אֲלֵהֶ֔ם וְשָֽׁבְתָ֣ה הָאָ֔רֶץ שַׁבָּ֖ת לַֽיהוָֹֽה׃";
    let input = "ואמרת אלהם ושבתה הארץ שבת ליהוה׃";
    let r = point("Lev.25.2", input, mam).unwrap().with_geayot(witness);
    assert_eq!(r.pointed, "וְאָֽמַרְתָּ֣ אֲלֵהֶ֔ם וְשָֽׁבְתָ֣ה הָאָ֔רֶץ שַׁבָּ֖ת לַֽיהֹוָֽה׃");
    assert_eq!(r.words[0].original, "ואמרת");
    assert_eq!(r.display(Display::Legacy), r.pointed);
    let rich = r.display(Display::Unicode18);
    assert!(rich.contains("ו\u{05c8}שָֽׁב\u{05c8}תָ֣ה"));
    assert!(rich.contains("שַׁב\u{05c9}ָ֖ת"));
    let repeated = r.with_geayot(witness);
    assert_eq!(repeated.display(Display::Unicode18), rich);
    assert_eq!(
        repeated
            .words
            .iter()
            .flat_map(|w| &w.findings)
            .filter(|f| f.kind == Kind::MetegLetteris)
            .count(),
        3
    );
}

#[test]
fn preserves_silluq_and_the_original_word_boundaries() {
    let v = Verse {
        id: "Lev.25.3".into(),
        perek: 115,
        pasuk: 3,
        segments: vec![(9, "וְאָסַפְתָּ֖".into()), (10, "אֶת־תְּבוּאָתָֽהּ׃".into())],
    };
    let source = "וְאָֽסַפְתָּ֖ אֶת־תְּבֽוּאָתָֽהּ׃";
    let reading = audit(&v, Some("וְאָסַפְתָּ֖ אֶת־תְּבוּאָתָֽהּ׃"))
        .unwrap()
        .with_geayot(source);
    assert_eq!(reading.pointed, source);
    assert_eq!(reading.words[2].segment, Some(10));
    // A stroke after the MAM silluq cannot move the primary stress.
    for (mam, other, expected) in [
        ("אָֽרְצָה׃", "אָֽרְצָֽה׃", "אָֽרְצָה׃"),
        ("וְנֶאֱלָֽמְתִּי׃", "וְנֶֽאֱלָֽמְתִּֽי׃", "וְנֶאֱלָֽמְתִּי׃"),
        ("אֱלֹהֵיכֶֽם׃", "אֱלֹֽהֵיכֶם׃", "אֱלֹהֵיכֶֽם׃"),
    ] {
        assert_eq!(analyze(mam).with_geayot(other).pointed, expected);
    }
}

#[test]
fn shared_holam_and_keri_do_not_overwrite_the_reader() {
    let mam = "לְכׇל־יֹשְׁבֶ֑יהָ ל֣וֹ חֹמָ֗ה וְתוֹשָׁבִ֛ים לֵאמֹֽר׃";
    let secondary = "לְכָל־יֽשְׁבֶ֑יהָ לֹֽא חֹמָ֗ה וְתֹֽושָׁבִ֛ים לֵאמֹֽר׃";
    let r = analyze(mam).with_geayot(secondary);
    assert_eq!(r.pointed, "לְכׇל־יֹֽשְׁבֶ֑יהָ ל֣וֹ חֹמָ֗ה וְתֽוֹשָׁבִ֛ים לֵאמֹֽר׃");
    assert_eq!(r.words[2].original, "ל֣וֹ");
    assert!(
        !r.words[2]
            .findings
            .iter()
            .any(|f| f.kind == Kind::MetegLetteris)
    );
}

#[test]
fn meteg_can_accompany_a_shuruq_or_mobile_sheva() {
    let source = "וּֽלְכֹל מְֽלָכִ֔ים שָׁם";
    let r = analyze("וּלְכֹל מְלָכִ֔ים שָׁם").with_geayot(source);
    assert_eq!(r.pointed, source);
    assert!(r.words[0].findings.iter().any(|f| f.kind == Kind::Shuruq));
    assert!(r.words[1].findings.iter().any(|f| f.kind == Kind::ShevaNa));
}

#[test]
fn do_not_import_incompatible_strokes() {
    for (input, other) in [
        ("שָׂדְךָ֙", "שָֽׂדְךָ֙ אֵֽל׃"),
        ("שָׂדְךָ֙ לֹא בּוֹ", "שָֽׂדְךָ֙ לוֹ בָּא"),
        ("שָׂדְךָ֙ אֵל", "שֶֽׂדְךָ֙ אֵל"),
        ("הַֽמַּחֲוִ֔ים שָׁם", "הַמַּֽחֲוִ֔ים שָׁם"),
        ("מְשַׁחְתִּ֥יךָ שָׁם", "מְשַׁחְתִּ֥יךָֽ שָׁם"),
        ("וַיְהִי שָׁם", "וַיְֽהִי שָׁם"),
        ("יְהֹוָה שָׁם", "יְהֹוָֽה שָׁם"),
        ("כׇּל־הָאָֽרֶץ׃", "כָּֽל־הָאָֽרֶץ׃"),
        ("יְר֣וּשָׁלִַ֔ם שָׁם", "יְרוּֽשָׁלִַ֔ם שָׁם"),
        ("שׁוּ֣בוּ שָׁם", "שֽׁוּבוּ שָׁם"),
        ("שׁוֹ֣מֵר שָׁם", "שֽׁוֹמֵר שָׁם"),
        ("דָּבָר שָׁם", "דֽבר שָׁם"),
    ] {
        assert_eq!(analyze(input).with_geayot(other).pointed, input);
    }
}

#[test]
fn article_in_fifty_has_a_meteg_but_seventh_has_none() {
    // Lev.25.4, 10, 11, 20 and the plene spelling from Josh.6.16.
    let input = "הַשְּׁבִיעִ֗ת הַחֲמִשִּׁים֙ הַחֲמִשִּׁ֥ים הַשְּׁבִיעִ֑ת הַשְּׁבִיעִ֔ית שָׁנָֽה׃";
    let witness = "הַשְּׁבִיעִ֗ת הַֽחֲמִשִּׁים֙ הַֽחֲמִשִּׁ֥ים הַשְּׁבִיעִ֑ת הַשְּׁבִיעִ֔ית שָׁנָֽה׃";
    let r = analyze(input).with_geayot(witness);
    assert_eq!(r.pointed, witness);
    let marks: Vec<_> = r
        .words
        .iter()
        .flat_map(|w| {
            w.findings
                .iter()
                .filter(|f| f.kind == Kind::MetegLetteris)
                .map(move |f| (w.index, f.letter))
        })
        .collect();
    assert_eq!(marks, [(2, 1), (3, 1)]);
    assert_eq!(analyze(input).with_geayot(input).pointed, input);
}

#[test]
fn behar_print_positions_supplement_the_local_reading_after_analysis() {
    // Lev.25.2-3, 10-11. Use raw qri, including the existing final silluq.
    for (pasuk, segment, input, position, last, expected) in [
        (2, 5, "וְאָמַרְתָּ֣", (2, 'א'), false, "וְאָֽמַרְתָּ֣"),
        (2, 15, "וְשָׁבְתָ֣ה", (2, 'ש'), false, "וְשָֽׁבְתָ֣ה"),
        (2, 18, "לַיהוָֽה", (1, 'ל'), true, "לַֽיהֹוָֽה"),
        (3, 9, "וְאָסַפְתָּ֖", (2, 'א'), false, "וְאָֽסַפְתָּ֖"),
        (3, 11, "תְּבוּאָתָֽהּ", (2, 'ב'), true, "תְּבֽוּאָתָֽהּ"),
        (10, 4, "הַחֲמִשִּׁים֙", (1, 'ה'), false, "הַֽחֲמִשִּׁים֙"),
        (11, 4, "הַחֲמִשִּׁ֥ים", (1, 'ה'), false, "הַֽחֲמִשִּׁ֥ים"),
    ] {
        let verse = Verse {
            id: format!("Lev.25.{pasuk}"),
            perek: 115,
            pasuk,
            segments: vec![(segment, input.into())],
        };
        let mut word = audit(&verse, None).unwrap().words.remove(0);
        let old: Vec<_> = word.findings.iter().map(|f| (f.letter, f.kind)).collect();
        for _ in 0..2 {
            word.apply_print_geayot(&[position], last).unwrap();
            assert_eq!(word.pointed, expected);
            assert_eq!(word.original, input);
            assert_eq!(word.segment, Some(segment));
            assert_eq!(word.findings.len(), old.len() + 1);
            let kept: Vec<_> = word
                .findings
                .iter()
                .filter(|f| f.kind != Kind::MetegLetteris)
                .map(|f| (f.letter, f.kind))
                .collect();
            assert_eq!(kept, old);
            let added = word
                .findings
                .iter()
                .find(|f| f.kind == Kind::MetegLetteris)
                .unwrap();
            assert_eq!(
                (added.letter, added.rule),
                (position.0, "letteris_print_1866")
            );
            assert_eq!(word.display(Display::Legacy), expected);
        }
    }
}

#[test]
fn print_addresses_are_checked_before_any_edits() {
    let mut word = analyze("וַהֲקִמֹתִ֨י").words.remove(0);
    for invalid in [(0, 'ו'), (3, 'כ'), (7, 'י'), (usize::MAX, 'י')] {
        assert!(
            word.apply_print_geayot(&[(1, 'ו'), invalid], false)
                .is_err()
        );
        assert_eq!(word.pointed, word.original);
        assert!(!word.findings.iter().any(|f| f.kind == Kind::MetegLetteris));
    }
    // Gen.17.7 has two independent strokes. Input order must not matter.
    word.apply_print_geayot(&[(3, 'ק'), (1, 'ו'), (1, 'ו')], false)
        .unwrap();
    assert_eq!(word.pointed, "וַֽהֲקִֽמֹתִ֨י");
    let added: Vec<_> = word
        .findings
        .iter()
        .filter(|f| f.kind == Kind::MetegLetteris)
        .map(|f| f.letter)
        .collect();
    assert_eq!(added, [1, 3]);
}

#[test]
fn full_holam_and_shuruq_admit_a_stroke_at_the_printed_letter() {
    for (input, position, expected) in [
        ("תוֹלְד֧וֹת", (1, 'ת'), "תֽוֹלְד֧וֹת"),
        ("לַאֲדֹנֵיהֶ֖ם", (3, 'ד'), "לַאֲדֹֽנֵיהֶ֖ם"),
        ("וּלְזַרְעֲךָ֨", (1, 'ו'), "וּֽלְזַרְעֲךָ֨"),
        ("יְשׁוּפְךָ֣", (2, 'ש'), "יְשֽׁוּפְךָ֣"),
    ] {
        let mut word = analyze(input).words.remove(0);
        word.apply_print_geayot(&[position], false).unwrap();
        assert_eq!(word.pointed, expected);
    }
}

#[test]
fn skip_uncertain_print_strokes_and_preserve_the_existing_silluq() {
    for (input, positions, last) in [
        ("הַשְּׁבִיעִ֗ת", &[][..], false),
        ("הַשְּׁבִיעִ֑ת", &[], false),
        ("רַעֲנָן", &[(1, 'ר')], true),
        ("אָֽרְצָה", &[(3, 'צ')], true),
        ("לַיהוָֽה", &[(2, 'י')], true),
        ("יְהֹוָה", &[(3, 'ו')], false),
        ("מֵאַחֲרֵ֖י", &[(2, 'א'), (1, 'מ')], false),
        ("הָֽרֹמֶ֡שֶׂת", &[(2, 'ר')], false),
        ("וַיָּ֖קָם", &[(3, 'ק')], false),
        ("שׁוּ֣בוּ", &[(1, 'ש')], false),
        ("שׁוֹ֣מֵר", &[(1, 'ש')], false),
        ("וַיְהִי", &[(2, 'י')], false),
        ("מְלָכִ֔ים", &[(1, 'מ')], false),
        ("חׇכְמָה", &[(1, 'ח')], false),
        ("הַחֲמִשִּׁים֙", &[(2, 'ח')], false),
        ("לֹ֥א", &[(1, 'ל')], false),
        ("וַיְצַוּוּ", &[(4, 'ו')], false),
        ("ואספת", &[(2, 'א')], false),
    ] {
        let mut word = analyze(input).words.remove(0);
        word.apply_print_geayot(positions, last).unwrap();
        assert_eq!(word.pointed, input);
        assert!(!word.findings.iter().any(|f| f.kind == Kind::MetegLetteris));
    }
}
