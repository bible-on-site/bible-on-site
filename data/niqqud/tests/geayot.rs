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
