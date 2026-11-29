fn main() {
    let permissions = tauri_build::AppManifest::new().commands(&["terminal"]);
    tauri_build::try_build(tauri_build::Attributes::new().app_manifest(permissions))
        .expect("Build Preflight desktop");
}
