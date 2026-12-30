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
