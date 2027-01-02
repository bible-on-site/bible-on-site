use std::process::Command;

#[test]
fn analyze_without_installed_reference() {
    let empty = tempfile::tempdir().unwrap();
    let output = Command::new(env!("CARGO_BIN_EXE_niqqud"))
        .current_dir(empty.path())
        .args(["analyze", "הַמַּ֙יִם֙"])
        .output()
        .unwrap();
    assert!(output.status.success(), "{:?}", output.stderr);
    let row: serde_json::Value = serde_json::from_slice(&output.stdout).unwrap();
    assert_eq!(row["reading"]["pointed"], "הַמַּ֙יִם֙");
    assert_eq!(row["legacy"], "הַמַּ֨יִם֙");
    assert_eq!(row["unicode18"], "הַמ\u{05c9}ַ֨יִם֙");
}

#[test]
fn local_stream_runs_offline_and_refuses_print_positions_for_another_corpus() {
    let temp = tempfile::tempdir().unwrap();
    let path = temp.path().join("local.json");
    let source = serde_json::json!([{
        "tanachUsName":"Leviticus",
        "perakim":[{"perekId":115,"pesukim":[{"segments":[
            {"type":"ptuha"},{"type":"qri","value":"הַשְּׁבִיעִ֗ת"}
        ]}]}]
    }]);
    std::fs::write(&path, source.to_string()).unwrap();
    let mut run = Command::new(env!("CARGO_BIN_EXE_niqqud"));
    run.current_dir(temp.path()).arg("local").arg(&path);
    let output = run.output().unwrap();
    assert!(output.status.success(), "{:?}", output.stderr);
    let rows: Vec<serde_json::Value> = String::from_utf8(output.stdout)
        .unwrap()
        .lines()
        .map(|r| serde_json::from_str(r).unwrap())
        .collect();
    assert_eq!(rows.len(), 2);
    assert_eq!(rows[0]["words"][0]["segment"], 2);
    assert_eq!(rows[1]["source"]["method"], "local-qri-v1");
    assert!(rows[1]["source"].get("geayot").is_none());
    assert_eq!(rows[1]["summary"]["counts"]["sheva_na"], 1);
    let error = run.args(["--geayot", "missing.json"]).output().unwrap();
    assert!(!error.status.success());
    assert!(error.stdout.is_empty());
    assert!(String::from_utf8_lossy(&error.stderr).contains("matching qri"));
}
