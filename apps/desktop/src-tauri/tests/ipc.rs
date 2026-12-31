//! The IPC contract: what Rust puts on the wire against what `api.ts` declares.
//!
//! TBC-0007 names fixture drift as the failure most likely to bite and least
//! likely to be noticed — the visual suite mocks this boundary, so it passes
//! against a reality that no longer exists. These assertions are copied from
//! `packages/shared/src/ipc.ts` by hand, which is the point: the field lists are
//! an independent source of truth, and adding a field in Rust without adding it
//! there turns this red.
//!
//! Driven through `tauri::test`, so the response goes through Tauri's own
//! serialiser rather than `serde_json` directly. No window, no WebView2.

mod common;

use std::sync::Arc;

use common::{real_apps, TempDir};
use serde_json::Value;
use takyon_lib::entry::{Action, EntryId};
use takyon_lib::frecency::Frecency;
use takyon_lib::index::live::WalkIndex;
use takyon_lib::index::roots::Roots;
use takyon_lib::index::IndexStatus;
use takyon_lib::prefs::Prefs;
use takyon_lib::query::{Pipeline, QueryResult};
use takyon_lib::sources::recents::RecentsSource;
use takyon_lib::sources::system::SystemSource;
use tauri::test::{
    get_ipc_response, mock_builder, mock_context, noop_assets, MockRuntime, INVOKE_KEY,
};
use tauri::webview::InvokeRequest;
use tauri::Manager;

/// `interface QueryResult` in `packages/shared/src/ipc.ts`.
const QUERY_RESULT_KEYS: [&str; 3] = ["seq", "entries", "statusRow"];
/// `interface Entry`. The optionals must be absent rather than null when Rust
/// has none, or the frontend's `field?: T` types become `T | null`.
const ENTRY_REQUIRED: [&str; 5] = ["id", "title", "kind", "score", "actions"];
const ENTRY_OPTIONAL: [&str; 4] = ["subtitle", "icon", "version", "labels"];
/// `type EntryKind`.
const ENTRY_KINDS: [&str; 8] = [
    "app",
    "file",
    "folder",
    "clip",
    "calc",
    "recent",
    "system",
    "systemTask",
];
/// `interface Action`.
const ACTION_REQUIRED: [&str; 2] = ["id", "label"];
const ACTION_OPTIONAL: [&str; 1] = ["accelerator"];

/// A copy of `lib.rs`'s handler, minus the window resize.
///
/// The real one is pinned to the `Wry` runtime, so a mock app cannot call it
/// (TBC-0007). Its body is two lines over `Pipeline`; what this test is actually
/// about is the shape of what `QueryResult` serialises to.
#[tauri::command]
fn query(q: String, seq: u64, pipeline: tauri::State<'_, Arc<Pipeline>>) -> QueryResult {
    pipeline.query(&q, seq)
}

#[tauri::command]
fn actions_for(entry_id: String, pipeline: tauri::State<'_, Arc<Pipeline>>) -> Vec<Action> {
    pipeline.actions_for(&EntryId(entry_id))
}

/// A mock app with one window and a Pipeline over the real application walk.
///
/// Usage is in memory: this asserts the shape of a response, not persistence,
/// and an on-disk `frecency.db` would outlive the `App` that manages it.
fn mock_palette() -> (tauri::App<MockRuntime>, tauri::WebviewWindow<MockRuntime>) {
    let app = mock_builder()
        .invoke_handler(tauri::generate_handler![query, actions_for])
        .build(mock_context(noop_assets()))
        .expect("mock app");

    let (apps, icons) = real_apps();
    let frecency = Arc::new(Frecency::open(None).unwrap());
    app.manage(Arc::new(Pipeline::new(
        apps,
        Arc::new(RecentsSource::new()),
        Arc::new(SystemSource::new()),
        icons,
        frecency,
    )));

    let webview = tauri::WebviewWindowBuilder::new(&app, "palette", Default::default())
        .build()
        .expect("mock window");
    (app, webview)
}

fn call(webview: &tauri::WebviewWindow<MockRuntime>, cmd: &str, body: Value) -> Value {
    get_ipc_response(
        webview,
        InvokeRequest {
            cmd: cmd.into(),
            callback: tauri::ipc::CallbackFn(0),
            error: tauri::ipc::CallbackFn(1),
            url: "http://tauri.localhost".parse().unwrap(),
            body: body.into(),
            headers: Default::default(),
            invoke_key: INVOKE_KEY.to_string(),
        },
    )
    .expect("command was rejected")
    .deserialize()
    .expect("response was not JSON")
}

/// `interface SettingsSnapshot` in `packages/shared/src/ipc.ts`.
const SNAPSHOT_KEYS: [&str; 19] = [
    "reduceMotion",
    "calcPolicy",
    "recents",
    "tray",
    "placement",
    "clipRetention",
    "clipBang",
    "appearance",
    "themeDark",
    "themeLight",
    "windowMode",
    "uiSize",
    "superHotkey",
    "filesBangless",
    "filesFallback",
    "filesRoots",
    "filesExcludes",
    "pinAnswers",
    "pinSearch",
];

/// A mock app managing only a `Prefs`, for the settings commands.
///
/// These are the **real** commands, not copies: none of them touches a window or
/// the Wry runtime, so unlike `query` they can be driven directly. A copy here
/// would test the copy.
fn mock_settings() -> (tauri::App<MockRuntime>, tauri::WebviewWindow<MockRuntime>) {
    let app = mock_builder()
        .invoke_handler(tauri::generate_handler![
            takyon_lib::settings::settings_snapshot,
            takyon_lib::settings::set_reduce_motion,
            takyon_lib::settings::migrate_local_prefs
        ])
        .build(mock_context(noop_assets()))
        .expect("mock app");

    app.manage(Arc::new(Prefs::open(None).expect("in-memory settings.db")));

    let webview = tauri::WebviewWindowBuilder::new(&app, "settings", Default::default())
        .build()
        .expect("mock window");
    (app, webview)
}

#[test]
fn v0_6_a_settings_snapshot_carries_exactly_the_fields_ipc_ts_declares() {
    let (_app, webview) = mock_settings();
    let response = call(&webview, "settings_snapshot", serde_json::json!({}));

    let object = response.as_object().expect("SettingsSnapshot is an object");
    let mut keys: Vec<_> = object.keys().map(String::as_str).collect();
    keys.sort_unstable();
    let mut expected = SNAPSHOT_KEYS;
    expected.sort_unstable();
    assert_eq!(keys, expected, "SettingsSnapshot drifted from ipc.ts");

    assert!(object["reduceMotion"].is_boolean());
    assert_eq!(object["calcPolicy"].as_str(), Some("automatic"));
}

#[test]
fn v0_6_a_written_preference_reads_back_across_the_seam() {
    let (_app, webview) = mock_settings();

    call(
        &webview,
        "set_reduce_motion",
        serde_json::json!({ "on": true }),
    );
    let after = call(&webview, "settings_snapshot", serde_json::json!({}));
    assert_eq!(after["reduceMotion"].as_bool(), Some(true));
}

/// Task 8b: read the `localStorage` value across so nobody's setting silently
/// flips back on. Runs on every mount, so it must be idempotent — the second
/// call carries the legacy value again and must not undo a later choice.
#[test]
fn v0_6_migration_seeds_an_empty_install_then_never_speaks_again() {
    let (_app, webview) = mock_settings();

    let seeded = call(
        &webview,
        "migrate_local_prefs",
        serde_json::json!({ "reduceMotion": true, "calcPolicy": "explicit" }),
    );
    assert_eq!(seeded["reduceMotion"].as_bool(), Some(true));
    assert_eq!(seeded["calcPolicy"].as_str(), Some("explicit"));

    // The user then turns motion back on in the settings window.
    call(
        &webview,
        "set_reduce_motion",
        serde_json::json!({ "on": false }),
    );

    // A second window mounts, still holding the stale legacy key.
    let again = call(
        &webview,
        "migrate_local_prefs",
        serde_json::json!({ "reduceMotion": true, "calcPolicy": "explicit" }),
    );
    assert_eq!(
        again["reduceMotion"].as_bool(),
        Some(false),
        "migration overwrote a choice made after it"
    );
}

/// `interface PickerSettings` in `packages/shared/src/ipc.ts`.
const PICKER_REQUIRED: [&str; 5] = ["supported", "hotkey", "hotkeys", "registered", "format"];

/// The real picker commands, less the one that needs the global-shortcut plugin.
#[test]
fn v0_19_the_picker_settings_match_ipc_ts_and_a_format_sticks() {
    let app = mock_builder()
        .invoke_handler(tauri::generate_handler![
            takyon_lib::picker::ipc::picker_settings,
            takyon_lib::picker::ipc::set_picker_format
        ])
        .build(mock_context(noop_assets()))
        .expect("mock app");
    let prefs = Arc::new(Prefs::open(None).expect("in-memory settings.db"));
    app.manage(takyon_lib::picker::hotkey::State::new(&prefs));
    app.manage(prefs);
    let webview = tauri::WebviewWindowBuilder::new(&app, "settings", Default::default())
        .build()
        .expect("mock window");

    let read = || call(&webview, "picker_settings", serde_json::json!({}));
    let first = read();
    let object = first.as_object().expect("PickerSettings is an object");
    let mut keys: Vec<_> = object.keys().map(String::as_str).collect();
    keys.sort_unstable();
    let mut expected = PICKER_REQUIRED;
    expected.sort_unstable();
    // `error?: string`: absent, not null, while nothing has been refused.
    assert_eq!(keys, expected, "PickerSettings drifted from ipc.ts");
    assert_eq!(first["hotkey"].as_str(), Some("Win+Shift+C"));
    assert_eq!(first["format"].as_str(), Some("hex"));
    assert!(first["hotkeys"]
        .as_array()
        .unwrap()
        .iter()
        .all(Value::is_string));

    for format in ["rgb", "hsl", "oklch", "hex"] {
        call(
            &webview,
            "set_picker_format",
            serde_json::json!({ "value": format }),
        );
        assert_eq!(read()["format"].as_str(), Some(format));
    }
}

/// `interface FileIndexReport` in `packages/shared/src/ipc.ts`.
const FILE_INDEX_REQUIRED: [&str; 3] = ["state", "entries", "generation"];
/// `pct?: number` — present only while building, absent otherwise.
const FILE_INDEX_OPTIONAL: [&str; 1] = ["pct"];

/// A mock app managing only the file index, for `file_index_status`.
///
/// The real command, not a copy: it touches no window, so unlike `query` it can
/// be driven directly. Roots are empty — this asserts wire shape, not a walk.
fn mock_file_index() -> (tauri::App<MockRuntime>, tauri::WebviewWindow<MockRuntime>) {
    let app = mock_builder()
        .invoke_handler(tauri::generate_handler![
            takyon_lib::index::file_index_status
        ])
        .build(mock_context(noop_assets()))
        .expect("mock app");

    app.manage(Arc::new(WalkIndex::load(
        std::env::temp_dir().join(format!("takyon-ipc-index-{}", std::process::id())),
        Roots {
            include: Vec::new(),
            exclude: Vec::new(),
        },
    )));

    let webview = tauri::WebviewWindowBuilder::new(&app, "palette", Default::default())
        .build()
        .expect("mock window");
    (app, webview)
}

#[test]
fn v0_7_the_file_index_report_matches_ipc_ts() {
    let (_app, webview) = mock_file_index();
    let response = call(&webview, "file_index_status", serde_json::json!({}));

    let object = response.as_object().expect("FileIndexReport is an object");
    for key in FILE_INDEX_REQUIRED {
        assert!(object.contains_key(key), "FileIndexReport is missing {key}");
    }
    for (key, value) in object {
        assert!(
            FILE_INDEX_REQUIRED.contains(&key.as_str())
                || FILE_INDEX_OPTIONAL.contains(&key.as_str()),
            "FileIndexReport carries {key}, which ipc.ts does not declare"
        );
        assert!(
            !value.is_null(),
            "{key} serialised as null rather than absent"
        );
    }

    // Nothing walked, so this is the Building shape — and `pct` rides with it
    // rather than being a field that is always present and usually meaningless.
    assert_eq!(object["state"].as_str(), Some("building"));
    assert!(object["entries"].is_u64());
    assert!(object["generation"].is_u64());
}

/// `state` is what the UI switches on, so its three spellings are the contract.
#[test]
fn v0_7_every_index_state_serialises_as_ipc_ts_spells_it() {
    let cases = [
        (IndexStatus::Ready, "ready", false),
        (IndexStatus::Building { pct: 42 }, "building", true),
        (IndexStatus::Stale, "stale", false),
    ];
    for (status, expected, carries_pct) in cases {
        let value = serde_json::to_value(status).expect("IndexStatus serialises");
        assert_eq!(value["state"].as_str(), Some(expected));
        assert_eq!(
            value.get("pct").is_some(),
            carries_pct,
            "{expected} disagreed with ipc.ts about pct"
        );
    }
}

#[test]
fn v0_3_a_query_response_carries_exactly_the_fields_api_ts_declares() {
    let (_app, webview) = mock_palette();
    let response = call(
        &webview,
        "query",
        serde_json::json!({ "q": "e", "seq": 1u64 }),
    );

    let object = response.as_object().expect("QueryResult is an object");
    let mut keys: Vec<_> = object.keys().map(String::as_str).collect();
    keys.sort_unstable();
    let mut expected = QUERY_RESULT_KEYS;
    expected.sort_unstable();
    assert_eq!(keys, expected, "QueryResult drifted from ipc.ts");

    assert!(object["seq"].is_u64());
    assert!(object["statusRow"].is_boolean());

    let entries = object["entries"].as_array().expect("entries is an array");
    assert!(
        !entries.is_empty(),
        "nothing matched, so nothing was checked"
    );
    eprintln!("  {} entries checked", entries.len());

    for entry in entries {
        let fields = entry.as_object().expect("Entry is an object");
        for key in ENTRY_REQUIRED {
            assert!(fields.contains_key(key), "Entry is missing {key}: {entry}");
        }
        for (key, value) in fields {
            assert!(
                ENTRY_REQUIRED.contains(&key.as_str()) || ENTRY_OPTIONAL.contains(&key.as_str()),
                "Entry carries {key}, which ipc.ts does not declare"
            );
            // An optional the frontend reads as `field?: T` must be absent, not
            // null: `"subtitle": null` types as `string | null` and breaks the
            // `?.` the Palette uses on it.
            assert!(
                !value.is_null(),
                "{key} serialised as null rather than absent"
            );
        }

        assert!(fields["id"].is_string());
        assert!(fields["title"].is_string());
        assert!(fields["score"].is_number());
        let kind = fields["kind"].as_str().expect("kind is a string");
        assert!(ENTRY_KINDS.contains(&kind), "unknown EntryKind {kind:?}");
        for action in fields["actions"].as_array().expect("actions is an array") {
            assert!(action.is_string(), "actions carries ids only, not objects");
        }
    }
}

#[test]
fn v0_3_the_action_menu_response_matches_api_ts() {
    let (_app, webview) = mock_palette();
    let result = call(
        &webview,
        "query",
        serde_json::json!({ "q": "e", "seq": 1u64 }),
    );
    let id = result["entries"][0]["id"]
        .as_str()
        .expect("an Entry")
        .to_string();

    let actions = call(
        &webview,
        "actions_for",
        serde_json::json!({ "entryId": id }),
    );
    let actions = actions.as_array().expect("Action[]");
    assert!(!actions.is_empty(), "{id} offered no actions");
    eprintln!("  {} actions for {id}", actions.len());

    for action in actions {
        let fields = action.as_object().expect("Action is an object");
        for key in ACTION_REQUIRED {
            assert!(
                fields.contains_key(key),
                "Action is missing {key}: {action}"
            );
        }
        for (key, value) in fields {
            assert!(
                ACTION_REQUIRED.contains(&key.as_str()) || ACTION_OPTIONAL.contains(&key.as_str()),
                "Action carries {key}, which ipc.ts does not declare"
            );
            assert!(
                !value.is_null(),
                "{key} serialised as null rather than absent"
            );
            assert!(value.is_string());
        }
    }
}

/// v0.4: a Calc Entry reaches the wire in the shape `ipc.ts` declares.
///
/// Machine-independent half of the contract test above: a calculation depends on
/// nothing installed, so this asserts values, not only field names.
#[test]
fn v0_4_a_calculation_reaches_the_wire_as_a_calc_entry() {
    let (_app, webview) = mock_palette();
    let response = call(
        &webview,
        "query",
        serde_json::json!({ "q": "12*1.18", "seq": 1u64 }),
    );

    let entries = response["entries"].as_array().expect("entries is an array");
    let calc = &entries[0];
    assert_eq!(calc["kind"].as_str(), Some("calc"), "{calc}");
    assert_eq!(calc["title"].as_str(), Some("14.16"));
    assert_eq!(calc["subtitle"].as_str(), Some("12*1.18"));
    assert_eq!(calc["id"].as_str(), Some("calc:14.16"));
    // Ids only, never objects, and the one it carries is what the Palette's Enter
    // handler sends back.
    assert_eq!(
        calc["actions"].as_array().map(Vec::as_slice),
        Some([Value::from("copy_answer")].as_slice())
    );
    // No icon key: an answer has no file to extract one from, and a `null` here
    // would break the `icon?: string` the row reads with `?.`.
    assert!(
        calc.get("icon").is_none(),
        "a calculation shipped an icon: {calc}"
    );
}

/// The menu Rust hands back for an id no Source holds an index for.
///
/// Every other Kind is found by lookup; a calculation is not. This is the one
/// menu that would silently come back empty if that branch were dropped.
#[test]
fn v0_4_the_action_menu_for_a_calculation_is_not_empty() {
    let (_app, webview) = mock_palette();
    let response = call(
        &webview,
        "actions_for",
        serde_json::json!({ "entryId": "calc:14.16" }),
    );

    let actions = response.as_array().expect("actions_for returns an array");
    assert_eq!(actions.len(), 1, "{response}");
    assert_eq!(actions[0]["id"].as_str(), Some("copy_answer"));
    assert_eq!(actions[0]["label"].as_str(), Some("Copy answer"));
    assert_eq!(actions[0]["accelerator"].as_str(), Some("Enter"));
}

/// `api.ts` sends `{ entryId }` and Tauri maps it onto an `entry_id` parameter.
///
/// The convention, not the production signature: the handler is a copy, so a rename
/// in `lib.rs` stays green. Pins that the mapping every camelCase argument needs exists.
#[test]
fn v0_3_camel_case_argument_names_reach_snake_case_parameters() {
    let (_app, webview) = mock_palette();
    let response = call(
        &webview,
        "actions_for",
        serde_json::json!({ "entryId": "nope" }),
    );
    assert!(
        response.as_array().is_some(),
        "actions_for did not accept entryId: {response}"
    );
}

/// A mock app with the real update commands. Its config has no updater block,
/// which is what every local and bench build carries (ADR-0040).
fn mock_update() -> (tauri::App<MockRuntime>, tauri::WebviewWindow<MockRuntime>) {
    let app = mock_builder()
        .invoke_handler(tauri::generate_handler![
            takyon_lib::update::update_check,
            takyon_lib::update::update_install
        ])
        .build(mock_context(noop_assets()))
        .expect("mock app");
    app.manage(takyon_lib::update::Pending::default());
    let webview = tauri::WebviewWindowBuilder::new(&app, "settings", Default::default())
        .build()
        .expect("mock window");
    (app, webview)
}

/// No key, no feed: the answer comes back without a request, as `ipc.ts` spells it.
#[test]
fn updater_a_build_without_a_feed_says_so_instead_of_checking() {
    let (_app, webview) = mock_update();
    let response = call(&webview, "update_check", serde_json::json!({}));
    assert_eq!(response, serde_json::json!({ "state": "unconfigured" }));
}

/// Install only ever acts on what a check found; it never fetches on its own.
#[test]
fn updater_install_before_a_check_is_refused() {
    let (_app, webview) = mock_update();
    let refusal = get_ipc_response(
        &webview,
        InvokeRequest {
            cmd: "update_install".into(),
            callback: tauri::ipc::CallbackFn(0),
            error: tauri::ipc::CallbackFn(1),
            url: "http://tauri.localhost".parse().unwrap(),
            body: serde_json::json!({ "onProgress": "__CHANNEL__:7" }).into(),
            headers: Default::default(),
            invoke_key: INVOKE_KEY.to_string(),
        },
    )
    .expect_err("install ran with nothing checked");
    assert_eq!(refusal, serde_json::json!("Check for updates first."));
}

/// `interface LicenceComponent` in `packages/shared/src/ipc.ts`.
const LICENCE_COMPONENT_KEYS: [&str; 8] = [
    "kind",
    "name",
    "version",
    "licence",
    "licenceName",
    "repository",
    "texts",
    "canonical",
];

/// The real command. Debug builds fall back to the generator's output beside
/// `Cargo.toml`; with none generated, the refusal must say how to make one.
#[test]
fn notices_the_licence_list_reaches_the_wire_as_an_object_not_a_string() {
    let app = mock_builder()
        .invoke_handler(tauri::generate_handler![
            takyon_lib::notices::third_party_licences
        ])
        .build(mock_context(noop_assets()))
        .expect("mock app");
    let webview = tauri::WebviewWindowBuilder::new(&app, "settings", Default::default())
        .build()
        .expect("mock window");
    let generated = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
        .join(takyon_lib::notices::FILE)
        .is_file();
    let response = get_ipc_response(
        &webview,
        InvokeRequest {
            cmd: "third_party_licences".into(),
            callback: tauri::ipc::CallbackFn(0),
            error: tauri::ipc::CallbackFn(1),
            url: "http://tauri.localhost".parse().unwrap(),
            body: serde_json::json!({}).into(),
            headers: Default::default(),
            invoke_key: INVOKE_KEY.to_string(),
        },
    );
    if !generated {
        let refusal = response.expect_err("no file, yet the command answered");
        assert!(
            refusal.as_str().unwrap().contains("bun run notices"),
            "{refusal}"
        );
        return;
    }
    let body: Value = response
        .expect("command was rejected")
        .deserialize()
        .expect("response was not JSON");
    let texts = body["texts"].as_array().expect("texts is an array");
    let components = body["components"]
        .as_array()
        .expect("components is an array");
    assert!(!components.is_empty());
    for c in components {
        let mut keys: Vec<&str> = c.as_object().unwrap().keys().map(String::as_str).collect();
        keys.sort_unstable();
        let mut want = LICENCE_COMPONENT_KEYS.to_vec();
        want.sort_unstable();
        assert_eq!(keys, want, "{c}");
        for i in c["texts"].as_array().unwrap() {
            assert!(
                (i.as_u64().unwrap() as usize) < texts.len(),
                "dangling text index in {c}"
            );
        }
    }
}

#[test]
fn notices_reader_reports_missing_and_damaged_files() {
    let dir = TempDir::new("notices-errors");
    let path = dir.path().join(takyon_lib::notices::FILE);
    let err = takyon_lib::notices::read(std::slice::from_ref(&path)).unwrap_err();
    assert!(err.contains("licence list") || err.contains(takyon_lib::notices::FILE));

    std::fs::write(&path, "{\"components\": [").unwrap();
    assert!(takyon_lib::notices::read(&[path])
        .unwrap_err()
        .contains("damaged"));
}

#[test]
fn notices_reader_uses_first_existing_file_without_reencoding() {
    let dir = TempDir::new("notices-read");
    let path = dir.path().join(takyon_lib::notices::FILE);
    let body = "{\"components\":[],\"texts\":[]}\n";
    std::fs::write(&path, body).unwrap();
    assert_eq!(
        takyon_lib::notices::read(&[dir.path().join("absent.json"), path]).unwrap(),
        body
    );
}

/// `interface AwakeView`. `endsAt` must be absent, not null, without an end.
#[test]
fn v0_19_an_awake_view_carries_exactly_the_fields_ipc_ts_declares() {
    use takyon_lib::awake::{ipc as awake_ipc, Awake, Hold, Os, Poke, Woke};

    struct Idle(std::sync::mpsc::Receiver<()>);
    impl Os for Idle {
        fn request(&mut self, _: Option<Hold>) -> bool {
            true
        }
        fn arm(&mut self, _: Option<u64>) -> bool {
            true
        }
        fn wait(&mut self) -> Woke {
            let _ = self.0.recv();
            Woke::Other
        }
    }

    let app = mock_builder()
        .invoke_handler(tauri::generate_handler![
            awake_ipc::awake_view,
            awake_ipc::awake_deadline,
            awake_ipc::awake_start,
            awake_ipc::awake_stop,
            awake_ipc::awake_set_screen
        ])
        .build(mock_context(noop_assets()))
        .expect("mock app");
    app.manage(Arc::new(Prefs::open(None).expect("in-memory settings.db")));
    app.manage(Arc::new(Awake::with_os(
        Box::new(|| {
            let (tx, rx) = std::sync::mpsc::channel();
            let poke: Poke = Arc::new(move || {
                let _ = tx.send(());
            });
            Some((Box::new(Idle(rx)) as Box<dyn Os>, poke))
        }),
        Arc::new(|_| {}),
    )));
    let webview = tauri::WebviewWindowBuilder::new(&app, "palette", Default::default())
        .build()
        .expect("mock window");
    let none = || serde_json::json!({});

    assert_eq!(
        call(&webview, "awake_view", none()),
        serde_json::json!({ "on": false, "screen": false })
    );
    assert_eq!(
        call(&webview, "awake_start", serde_json::json!({ "text": "" })),
        serde_json::json!({ "on": true, "screen": false })
    );
    // Applied to what runs, and remembered once it is off.
    let screen = call(
        &webview,
        "awake_set_screen",
        serde_json::json!({ "on": true }),
    );
    assert_eq!(screen, serde_json::json!({ "on": true, "screen": true }));

    let timed = call(
        &webview,
        "awake_start",
        serde_json::json!({ "text": "45m" }),
    );
    let mut keys: Vec<_> = timed.as_object().unwrap().keys().collect();
    keys.sort_unstable();
    assert_eq!(keys, ["endsAt", "on", "screen"]);
    let ends_at = timed["endsAt"].as_u64().expect("epoch ms");
    let preview = call(
        &webview,
        "awake_deadline",
        serde_json::json!({ "text": "45m" }),
    );
    assert!(preview.as_u64().expect("epoch ms").abs_diff(ends_at) < 60_000);

    assert_eq!(
        call(&webview, "awake_stop", none()),
        serde_json::json!({ "on": false, "screen": true })
    );
}
