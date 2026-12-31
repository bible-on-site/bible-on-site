use niqqud::{Display, Kind, Reading, audit, corpus::Verse};

fn local(id: &str, word: &str) -> Reading {
    let verse = Verse {
        id: id.into(),
        perek: 1,
        pasuk: 1,
        segments: vec![(3, word.to_owned())],
    };
    let reading = audit(&verse, None).unwrap();
    assert_eq!(reading.words[0].original, word.trim_end_matches(['׃', '־']));
    assert_eq!(reading.words[0].segment, Some(3));
    reading
}

#[test]
fn local_display_preserves_the_names_vowels_and_separates_masoretic_marks() {
    for (id, input, expected) in [
        ("Lev.25.2", "לַיהוָֽה׃", "לַיהֹוָֽה׃"),
        ("Gen.15.2", "יֱהוִה֙", "יֱהֹוִה֙"),
        ("Gen.15.2", "יֱהֹוִה֙", "יֱהֹוִה֙"),
        ("Gen.19.33", "וּבְקׄוּמָֽהּ׃", "וּבְקוּׄמָֽהּ׃"),
        ("Ps.27.13", "לׅׄוּלֵׅׄ֗אׅׄ", "לׅׄוּׅׄלֵׅ֗ׄאׅׄ"),
        ("Lev.21.10", "אֲ\u{200d}ֽשֶׁר־", "אֲֽשֶׁר־"),
        ("Exod.20.13", "תִּֿרְצָֽ֖ח׃", "תִּֿרְצָ֖\u{034f}ֽח׃"),
        ("Deut.5.6", "עֲבָדִֽ֑ים׃", "עֲבָדִ֑\u{034f}ֽים׃"),
    ] {
        let reading = local(id, input);
        assert_eq!(reading.pointed, expected, "{id}");
        assert_eq!(local(id, expected).pointed, expected, "{id}");
    }
}

#[test]
fn dual_melody_is_distinct_from_a_stress_copy() {
    for id in ["Exod.20.10", "Deut.5.14"] {
        let r = local(id, "וְי֙וֹם֙");
        assert_eq!(r.display(Display::Legacy), "וְי֨וֹם֙");
        let marks = &r.words[0].findings;
        assert!(marks.iter().any(|m| m.kind == Kind::PashtaUnresolved));
        assert!(marks.iter().all(|m| m.legacy_split_feature != Some("ss06")));
    }
    for (id, raw, legacy) in [
        ("2Sam.11.25", "בְּעֵינֶ֙יךָ֙", "בְּעֵינֶ֨יךָ֙"),
        ("Lev.25.2", "תָבֹ֙אוּ֙", "תָבֹ֨אוּ֙"),
        ("2Chr.27.7", "וְיֶתֶר֙", "וְיֶ֨תֶר֙"),
    ] {
        let r = local(id, raw);
        assert_eq!(r.display(Display::Legacy), legacy);
        assert_eq!(
            r.words[0]
                .findings
                .iter()
                .filter(|f| f.legacy_split_feature == Some("ss06"))
                .count(),
            2
        );
    }
}

#[test]
fn local_accents_are_scoped_to_their_reading() {
    for (id, raw, expected) in [
        ("Jer.15.18", "אֲנוּשָׁ֑ה֙", "אֲנוּשָׁ֑ה"),
        ("Jer.27.13", "וּבַדָּ֑בֶר֙", "וּבַדָּ֑בֶר"),
        ("Ezek.13.19", "וַתְּחַלֶּלְ֨נָה", "וַתְּחַלֶּ֨לְנָה"),
        ("Ezra.3.11", "תְרוּעָ֙ה", "תְרוּעָ֨ה"),
        ("2Chr.6.16", "לְעַבְדְּךָ֨", "לְעַבְדְּךָ֨"),
    ] {
        let r = local(id, raw);
        assert_eq!(r.pointed, expected, "{id}");
        assert_eq!(local("Gen.1.1", raw).pointed, raw);
        if expected.contains('֨') {
            assert!(r.words[0].findings.iter().any(|f| f.kind == Kind::Qadma));
        }
    }
}
