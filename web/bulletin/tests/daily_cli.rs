//! Exercise the complete transport used by local admin previews.
use std::io::Write;
use std::process::{Command, Stdio};

use base64::{Engine, engine::general_purpose::STANDARD};

fn preview(input: &serde_json::Value) -> std::process::Output {
    let mut child = Command::new(env!("CARGO_BIN_EXE_bulletin"))
        .arg("--daily-preview")
        .env_remove("AWS_LAMBDA_RUNTIME_API")
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .unwrap();
    child
        .stdin
        .take()
        .unwrap()
        .write_all(input.to_string().as_bytes())
        .unwrap();
    child.wait_with_output().unwrap()
}

#[test]
fn local_preview_returns_complete_artifacts_and_rejects_invalid_dates() {
    let mut input = serde_json::json!({
        "date": "2026-10-08", "hebrewDate": "כז תשרי תשפז", "perekId": 1,
        "article": { "id": 7, "title": "מאמר", "author": "מחבר", "html": "<p>תוכן</p>" },
        "dedications": ["לזכרון"],
        "images": [{
            "id": 11,
            "src": "https://assets.example.test/perakim/1/display.webp",
            "width": 8,
            "height": 6,
            "alt": "איור בריאת העולם",
            "caption": "בריאת העולם",
            "captionMarkdown": "בריאת **העולם**",
            "credit": "המאייר",
            "dataBase64": "/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAUDBAQEAwUEBAQFBQUGBwwIBwcHBw8LCwkMEQ8SEhEPERETFhwXExQaFRERGCEYGh0dHx8fExciJCIeJBweHx7/2wBDAQUFBQcGBw4ICA4eFBEUHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh7/wAARCAAGAAgDASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwCh4J+Fem/JzF+VFFFeLmOa4z2z/eM6uDs6x/8AZkP3rP/Z",
            "ext": "jpg",
            "verseRanges": [{ "perekId": 1, "pasukFrom": 2, "pasukTo": 4 }]
        }]
    });
    let output = preview(&input);
    assert!(
        output.status.success(),
        "{}",
        String::from_utf8_lossy(&output.stderr)
    );
    let artifacts: bulletin::daily::DailyArtifacts =
        serde_json::from_slice(&output.stdout).unwrap();
    assert_eq!(artifacts.source, "בראשית א");
    assert!(artifacts.subject.contains("כז תשרי תשפז"));
    assert!(artifacts.email_html.contains("<p>תוכן</p>"));
    assert!(artifacts.email_html.contains("לזכרון"));
    assert_eq!(artifacts.email_html.matches("<figure").count(), 1);
    let image_at = artifacts
        .email_html
        .find("איור&#32;בריאת&#32;העולם")
        .unwrap();
    let verse_one_at = artifacts.email_html.find(">א</span>").unwrap();
    let verse_two_at = artifacts.email_html.find(">ב</span>").unwrap();
    assert!(verse_one_at < image_at && image_at < verse_two_at);
    assert!(artifacts.email_html.contains("<strong>העולם</strong>"));
    assert!(
        STANDARD
            .decode(artifacts.pdf_base64)
            .unwrap()
            .starts_with(b"%PDF-")
    );
    assert_eq!(artifacts.filename, "1_בראשית א - 1 - בריאת העולם.pdf");

    input["date"] = "2026-02-30".into();
    let invalid = preview(&input);
    assert!(!invalid.status.success());
    assert!(
        invalid.stdout.is_empty(),
        "failed previews must not return artifacts"
    );
}
