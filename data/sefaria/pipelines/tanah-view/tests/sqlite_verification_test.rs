//! End-to-end coverage for the no-MongoDB SQLite verification CLI path.

use std::fs;
use std::path::Path;
use std::process::Command;

use tanah_view::models::{Additional, Pasuk, Perek, RecordingTimeFrame, Sefer, Segment};

fn segment(segment_type: &str, value: Option<&str>) -> Segment {
    Segment {
        value: value.map(str::to_string),
        segment_type: segment_type.to_string(),
        recording_time_frame: None,
        ktiv_offset: None,
        qri_offset: None,
    }
}

fn perek(perek_id: i32) -> Perek {
    Perek {
        recitation: None,
        perek_id,
        header: format!("Header {perek_id}"),
        date: vec![57750329],
        star_rise: vec!["05:30".to_string()],
        pesukim: vec![Pasuk {
            segments: vec![
                Segment {
                    value: Some("written".to_string()),
                    segment_type: "ktiv".to_string(),
                    recording_time_frame: None,
                    ktiv_offset: None,
                    qri_offset: Some(1),
                },
                Segment {
                    value: Some("read".to_string()),
                    segment_type: "qri".to_string(),
                    recording_time_frame: Some(RecordingTimeFrame {
                        from: "00:01".to_string(),
                        to: "00:02".to_string(),
                    }),
                    ktiv_offset: Some(-1),
                    qri_offset: None,
                },
                segment("stuma", None),
                segment("qri", Some("tail")),
            ],
        }],
    }
}

fn sample_sefarim() -> Vec<Sefer> {
    vec![
        Sefer {
            id: "book-a".to_string(),
            name: "Book A".to_string(),
            tanach_us_name: Some("BookA".to_string()),
            helek: "Torah".to_string(),
            pesukim_count: 1,
            perek_from: 1,
            perek_to: 1,
            additionals: None,
            perakim: Some(vec![perek(1)]),
        },
        Sefer {
            id: "book-b".to_string(),
            name: "Book B".to_string(),
            tanach_us_name: None,
            helek: "Torah".to_string(),
            pesukim_count: 1,
            perek_from: 2,
            perek_to: 2,
            additionals: Some(vec![Additional {
                letter: "B".to_string(),
                name: "Book B II".to_string(),
                tanach_us_name: None,
                helek: "Torah".to_string(),
                order: 2,
                pesukim_count: 1,
                perek_from: 2,
                perek_to: 2,
                perakim: vec![perek(2)],
            }]),
            perakim: None,
        },
    ]
}

fn run_tanah_view(args: &[String]) -> std::process::Output {
    Command::new(env!("CARGO_BIN_EXE_tanah-view"))
        .args(args)
        .output()
        .expect("run tanah-view")
}

#[test]
fn cli_verifies_generated_sqlite_pack_against_json_corpus() {
    let dir = tempfile::tempdir().unwrap();
    let corpus = dir.path().join("corpus.tanah_view.json");
    fs::write(
        &corpus,
        serde_json::to_string(&sample_sefarim()).expect("serialize corpus"),
    )
    .expect("write corpus");

    let dump_name = format!(
        "sqlite-verification-test-{}-{}",
        std::process::id(),
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos()
    );
    let corpus_arg = corpus.to_string_lossy().into_owned();
    let generated = Path::new(env!("CARGO_MANIFEST_DIR"))
        .join(".output")
        .join(format!("{dump_name}.tanah_view.sqlite"));
    let generated_arg = generated.to_string_lossy().into_owned();

    let generate = run_tanah_view(&[
        "--format".to_string(),
        "sqlite".to_string(),
        "--from-json".to_string(),
        corpus_arg.clone(),
        "--dump-name".to_string(),
        dump_name.clone(),
    ]);
    assert!(
        generate.status.success(),
        "generation failed\nstdout: {}\nstderr: {}",
        String::from_utf8_lossy(&generate.stdout),
        String::from_utf8_lossy(&generate.stderr)
    );
    assert!(generated.exists());

    let verify = run_tanah_view(&[
        "--format".to_string(),
        "sqlite".to_string(),
        "--from-json".to_string(),
        corpus_arg,
        "--dump-name".to_string(),
        dump_name,
        "--verify-against".to_string(),
        generated_arg,
    ]);
    assert!(
        verify.status.success(),
        "verification failed\nstdout: {}\nstderr: {}",
        String::from_utf8_lossy(&verify.stdout),
        String::from_utf8_lossy(&verify.stderr)
    );

    fs::remove_file(generated).ok();
}
