use driftmd_lib::commands::{
    create_note_in_folder, read_file, rename_or_delete_note_on_disk,
    rename_or_delete_note_on_disk_with_trash, scan_workspace_folder, ConversionConfig,
};
use driftmd_lib::file_safety::{
    atomic_write_bytes, compute_revision, detect_line_ending, read_file_with_revision, same_file,
    save_note_copy_on_disk, trash_file_with_backend, write_file_checked_with_hook, ConflictReason,
    IpcError, IpcErrorCode, LineEnding, PathLockRegistry, TrashBackend, WorkspaceLockOutcome,
    WorkspaceLockState, WriteFaultStage, WriteFileResult,
};
use driftmd_lib::watcher::{
    inspect_note_on_disk, process_source_update, NoteFileChangedEvent, WatcherState,
};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{mpsc, Arc};
use std::thread;
use std::time::Duration;

static TEST_COUNTER: AtomicU64 = AtomicU64::new(0);

fn make_temp_dir(label: &str) -> PathBuf {
    let n = TEST_COUNTER.fetch_add(1, Ordering::SeqCst);
    let dir = std::env::temp_dir().join(format!(
        "driftmd-safety-{label}-{}-{n}",
        std::process::id()
    ));
    let _ = fs::remove_dir_all(&dir);
    fs::create_dir_all(&dir).expect("create temp dir");
    dir
}

struct FailingTrashBackend;

impl TrashBackend for FailingTrashBackend {
    fn move_to_trash(&self, path: &Path) -> Result<(), IpcError> {
        Err(IpcError::new(
            IpcErrorCode::TrashUnavailable,
            format!(
                "Could not move {} to the system trash. The file was not deleted.",
                path.display()
            ),
            Some(path),
            Some("simulated headless/unavailable trash backend".to_string()),
        ))
    }
}

// ===========================================================================
// Track A1: Same-stem files must NEVER be implicitly linked or overwritten
// ===========================================================================

#[test]
fn a1_same_stem_source_never_auto_linked_and_md_bytes_unchanged() {
    let dir = make_temp_dir("a1-same-stem");
    let md_path = dir.join("closures.md");
    let js_path = dir.join("closures.js");
    let original_md = b"HANDWRITTEN KEEP ME\r\nSecond line\r\n";
    fs::write(&md_path, original_md).expect("write md");
    fs::write(&js_path, "const value = 1;\n").expect("write js");

    let tree = scan_workspace_folder(&dir).expect("scan folder");
    assert_eq!(tree.files.len(), 1);
    assert_eq!(tree.files[0].name, "closures.md");
    assert_eq!(tree.files[0].linked_source, None);
    assert_eq!(tree.files[0].linked_source_path, None);
    assert_eq!(tree.source_files.len(), 1);
    assert_eq!(tree.source_files[0].name, "closures.js");

    // External edit to closures.js + processing source update never mutates closures.md bytes.
    fs::write(&js_path, "const value = 2;\n").expect("external js edit");
    let ev = process_source_update(&js_path, &md_path, &ConversionConfig::default())
        .expect("process source update");
    assert!(ev.source_revision.starts_with("sha256:"));
    assert_eq!(ev.source_line_ending, LineEnding::Lf);

    let disk_md_after = fs::read(&md_path).expect("read md bytes");
    assert_eq!(
        disk_md_after, original_md,
        "closures.md bytes must remain completely untouched"
    );

    let _ = fs::remove_dir_all(&dir);
}

// ===========================================================================
// Track A2: External edits, stale conflict resolutions, deletion, rename-replace
// ===========================================================================

#[test]
fn a2_external_edit_blocks_stale_save_and_returns_recoverable_disk_state() {
    let dir = make_temp_dir("a2-external-edit");
    let locks = PathLockRegistry::default();
    let note = dir.join("todo.md");
    fs::write(&note, "INITIAL\n").expect("write initial");

    let loaded = read_file(note.to_string_lossy().to_string()).expect("read initial");
    assert_eq!(loaded.content, "INITIAL\n");
    assert_eq!(loaded.line_ending, LineEnding::Lf);

    // External editor appends EXTERNAL.
    fs::write(&note, "INITIAL\nEXTERNAL\n").expect("external append");
    let r2 = compute_revision(b"INITIAL\nEXTERNAL\n");

    // DriftMD tries to save LOCAL using stale initial revision.
    let res = write_file_checked_with_hook(
        &locks,
        &note,
        "INITIAL\nLOCAL\n",
        Some(&loaded.revision),
        None,
        |_| {},
    )
    .expect("conflict must be Ok(WriteFileResult::Conflict)");

    assert_eq!(
        res,
        WriteFileResult::Conflict {
            reason: ConflictReason::Modified,
            disk_revision: Some(r2.clone()),
            disk_content: Some("INITIAL\nEXTERNAL\n".to_string()),
            disk_line_ending: Some(LineEnding::Lf),
            disk_error: None,
        }
    );

    // Disk must still preserve EXTERNAL untouched.
    assert_eq!(fs::read_to_string(&note).unwrap(), "INITIAL\nEXTERNAL\n");

    // Stale conflict resolution: external editor saves a THIRD revision while dialog is open.
    fs::write(&note, "INITIAL\nEXTERNAL\nEXTERNAL_2\n").expect("second external edit");
    let r3 = compute_revision(b"INITIAL\nEXTERNAL\nEXTERNAL_2\n");

    // Overwrite attempt referencing stale R2 must be rejected with fresh R3!
    let stale_overwrite = write_file_checked_with_hook(
        &locks,
        &note,
        "INITIAL\nLOCAL\n",
        Some(&r2),
        None,
        |_| {},
    )
    .expect("stale overwrite returns fresh conflict");
    assert_eq!(
        stale_overwrite,
        WriteFileResult::Conflict {
            reason: ConflictReason::Modified,
            disk_revision: Some(r3.clone()),
            disk_content: Some("INITIAL\nEXTERNAL\nEXTERNAL_2\n".to_string()),
            disk_line_ending: Some(LineEnding::Lf),
            disk_error: None,
        }
    );
    assert_eq!(
        fs::read_to_string(&note).unwrap(),
        "INITIAL\nEXTERNAL\nEXTERNAL_2\n"
    );

    // Explicit overwrite referencing latest reviewed revision R3 succeeds.
    let explicit_overwrite = write_file_checked_with_hook(
        &locks,
        &note,
        "INITIAL\nLOCAL\n",
        Some(&r3),
        None,
        |_| {},
    )
    .expect("explicit overwrite succeeds");
    match explicit_overwrite {
        WriteFileResult::Saved {
            revision,
            word_count,
            line_ending,
        } => {
            assert_eq!(revision, compute_revision(b"INITIAL\nLOCAL\n"));
            assert_eq!(word_count, 2);
            assert_eq!(line_ending, LineEnding::Lf);
        }
        other => panic!("expected Saved, got {other:?}"),
    }
    assert_eq!(fs::read_to_string(&note).unwrap(), "INITIAL\nLOCAL\n");

    let _ = fs::remove_dir_all(&dir);
}

#[test]
fn a2_external_deletion_blocks_save_and_recreate_checks_expect_missing() {
    let dir = make_temp_dir("a2-external-delete");
    let locks = PathLockRegistry::default();
    let note = dir.join("deleted.md");
    fs::write(&note, "hello\n").expect("write note");
    let initial = read_file_with_revision(&note).expect("read note");

    // External process deletes the file.
    fs::remove_file(&note).expect("external remove");

    // Save with expected revision must report Deleted conflict and NOT recreate the file.
    let res = write_file_checked_with_hook(
        &locks,
        &note,
        "hello local\n",
        Some(&initial.revision),
        None,
        |_| {},
    )
    .expect("conflict result");
    assert_eq!(
        res,
        WriteFileResult::Conflict {
            reason: ConflictReason::Deleted,
            disk_revision: None,
            disk_content: None,
            disk_line_ending: None,
            disk_error: None,
        }
    );
    assert!(!note.exists(), "deleted note must not be silently recreated");

    // If external process recreates the file before user clicks "Save & recreate" (expectedRevision=None),
    // recreate must detect it and return a Modified conflict instead of clobbering.
    fs::write(&note, "recreated externally\n").expect("external recreate");
    let recreate_conflict = write_file_checked_with_hook(
        &locks,
        &note,
        "hello local\n",
        None,
        None,
        |_| {},
    )
    .expect("recreate conflict");
    assert!(matches!(
        recreate_conflict,
        WriteFileResult::Conflict {
            reason: ConflictReason::Modified,
            disk_content: Some(ref s),
            ..
        } if s == "recreated externally\n"
    ));

    // Delete again and recreate cleanly with expectedRevision = None.
    fs::remove_file(&note).expect("remove again");
    let recreated = write_file_checked_with_hook(
        &locks,
        &note,
        "hello local\n",
        None,
        None,
        |_| {},
    )
    .expect("recreate succeeds");
    assert!(matches!(recreated, WriteFileResult::Saved { .. }));
    assert_eq!(fs::read_to_string(&note).unwrap(), "hello local\n");

    let _ = fs::remove_dir_all(&dir);
}

#[test]
fn a2_rapid_same_ms_edits_and_rename_replace_detected_by_sha256() {
    let dir = make_temp_dir("a2-rapid-and-rename");
    let locks = PathLockRegistry::default();
    let note = dir.join("rapid.md");
    fs::write(&note, "v1\n").expect("write v1");
    let r1 = read_file_with_revision(&note).unwrap().revision;

    // Atomic rename-replace with different content (even within the same millisecond tick).
    let ext_tmp = dir.join("ext.tmp");
    fs::write(&ext_tmp, "v2\n").expect("write ext tmp");
    atomic_write_bytes(&note, b"v2\n", false).expect("rename replace");
    let _ = fs::remove_file(&ext_tmp);

    let res = write_file_checked_with_hook(&locks, &note, "v3\n", Some(&r1), None, |_| {})
        .expect("check conflict");
    assert!(matches!(
        res,
        WriteFileResult::Conflict {
            reason: ConflictReason::Modified,
            disk_content: Some(ref s),
            ..
        } if s == "v2\n"
    ));

    let _ = fs::remove_dir_all(&dir);
}

#[test]
fn a2_save_note_copy_creates_unique_non_overwriting_siblings() {
    let dir = make_temp_dir("a2-copy");
    let locks = PathLockRegistry::default();
    let original = dir.join("todo.md");
    fs::write(&original, "DISK VERSION\r\n").expect("write original");

    let copy1 = save_note_copy_on_disk(&locks, &original, "LOCAL VERSION 1\r\n")
        .expect("first copy");
    assert_eq!(copy1.name, "todo (conflict copy).md");
    assert_eq!(fs::read(&copy1.path).unwrap(), b"LOCAL VERSION 1\r\n");

    let copy2 = save_note_copy_on_disk(&locks, &original, "LOCAL VERSION 2\r\n")
        .expect("second copy");
    assert_eq!(copy2.name, "todo (conflict copy 2).md");
    assert_eq!(fs::read(&copy2.path).unwrap(), b"LOCAL VERSION 2\r\n");

    // Original remains completely untouched.
    assert_eq!(fs::read(&original).unwrap(), b"DISK VERSION\r\n");

    // Both copies can be read back with valid revisions before first edit.
    let loaded_copy = read_file(copy1.path.clone()).expect("read copy1");
    assert!(loaded_copy.revision.starts_with("sha256:"));
    assert_eq!(loaded_copy.line_ending, LineEnding::Crlf);

    let _ = fs::remove_dir_all(&dir);
}

#[test]
fn a2_non_utf8_file_returns_typed_error_with_byte_offset_detail() {
    let dir = make_temp_dir("a2-non-utf8");
    let locks = PathLockRegistry::default();
    let note = dir.join("binary.md");
    fs::write(&note, b"ok prefix\xFF\xFEbad").expect("write invalid utf8");

    let err = read_file_with_revision(&note).expect_err("must reject invalid UTF-8");
    assert_eq!(err.code, IpcErrorCode::InvalidUtf8);
    assert!(
        err.detail
            .as_deref()
            .unwrap_or("")
            .contains("byte offset 9"),
        "expected byte offset detail, got: {err:?}"
    );

    // Writing with mismatched revision against non-UTF-8 disk file returns Conflict with diskError.
    let res = write_file_checked_with_hook(
        &locks,
        &note,
        "local replacement\n",
        Some("sha256:0000000000000000000000000000000000000000000000000000000000000000"),
        None,
        |_| {},
    )
    .expect("conflict with diskError");
    match res {
        WriteFileResult::Conflict {
            reason,
            disk_revision,
            disk_content,
            disk_error,
            ..
        } => {
            assert_eq!(reason, ConflictReason::Modified);
            assert!(disk_revision.is_some());
            assert_eq!(disk_content, None);
            assert!(disk_error.unwrap_or_default().contains("byte offset 9"));
        }
        other => panic!("expected Conflict with diskError, got {other:?}"),
    }

    let _ = fs::remove_dir_all(&dir);
}

#[test]
fn a2_active_note_watcher_detects_external_modify_rename_replace_delete_and_suppresses_self_write() {
    let dir = make_temp_dir("a2-watcher");
    let locks = PathLockRegistry::default();
    let watcher = WatcherState::default();
    let note = dir.join("watched.md");
    fs::write(&note, "initial\n").expect("write initial");
    let r1 = read_file_with_revision(&note).unwrap().revision;

    let (tx, rx) = mpsc::channel::<NoteFileChangedEvent>();
    watcher
        .watch_note_with_callback(note.clone(), move |ev| {
            let _ = tx.send(ev);
        })
        .expect("start note watcher");

    // 1. Self-write recorded inside lock should NOT emit a spurious external-change event.
    let self_res = write_file_checked_with_hook(
        &locks,
        &note,
        "self-saved\n",
        Some(&r1),
        None,
        |new_rev| watcher.record_self_write(&note, new_rev),
    )
    .expect("self save");
    assert!(matches!(self_res, WriteFileResult::Saved { .. }));
    assert!(
        rx.recv_timeout(Duration::from_millis(400)).is_err(),
        "self-write should be suppressed by watcher"
    );

    // 2. External atomic rename-replace MUST trigger note-file-changed.
    atomic_write_bytes(&note, b"external atomic replace\n", false).expect("external replace");
    let ev_mod = rx
        .recv_timeout(Duration::from_secs(3))
        .expect("watcher should emit event for external rename-replace");
    assert!(ev_mod.exists);
    assert_eq!(ev_mod.content.as_deref(), Some("external atomic replace\n"));
    assert_eq!(
        ev_mod.revision.as_deref(),
        Some(compute_revision(b"external atomic replace\n").as_str())
    );

    // 3. External deletion MUST trigger note-file-changed with exists=false.
    fs::remove_file(&note).expect("external delete");
    let ev_del = rx
        .recv_timeout(Duration::from_secs(3))
        .expect("watcher should emit event for external delete");
    assert!(!ev_del.exists);
    assert_eq!(ev_del.content, None);
    assert_eq!(ev_del.revision, None);

    watcher.stop_note();
    let _ = fs::remove_dir_all(&dir);
}

#[test]
fn a2_suspend_note_watcher_prevents_false_deletion_event_on_self_delete_or_rename() {
    let dir = make_temp_dir("a2-self-suspend");
    let watcher = WatcherState::default();
    let note = dir.join("self-action.md");
    fs::write(&note, "hello\n").expect("write note");

    let (tx, rx) = mpsc::channel::<NoteFileChangedEvent>();
    watcher
        .watch_note_with_callback(note.clone(), move |ev| {
            let _ = tx.send(ev);
        })
        .expect("start note watcher");

    let suspended = watcher.suspend_note_if_matches(&note);
    assert_eq!(suspended, Some(note.clone()));

    let renamed = rename_or_delete_note_on_disk(&note, "rename", Some("renamed-self"))
        .expect("self rename")
        .expect("renamed file");
    assert!(Path::new(&renamed.path).exists());

    assert!(
        rx.recv_timeout(Duration::from_millis(400)).is_err(),
        "suspended watcher must not emit false external-deletion event on self rename"
    );

    let _ = fs::remove_dir_all(&dir);
}

// ===========================================================================
// Track A3: Recoverable Trash Deletion (failure safety + real OS trash/restore)
// ===========================================================================

#[test]
fn a3_trash_unavailable_returns_typed_error_and_leaves_file_intact() {
    let dir = make_temp_dir("a3-unavailable");
    let note = dir.join("precious.md");
    fs::write(&note, "DO NOT PERMANENTLY DELETE\n").expect("write note");

    let err = rename_or_delete_note_on_disk_with_trash(
        &note,
        "delete",
        None,
        &FailingTrashBackend,
    )
    .expect_err("must fail when trash is unavailable");

    assert_eq!(err.code, IpcErrorCode::TrashUnavailable);
    assert!(
        note.exists(),
        "file MUST remain intact on disk when trash fails"
    );
    assert_eq!(
        fs::read_to_string(&note).unwrap(),
        "DO NOT PERMANENTLY DELETE\n"
    );

    let err_direct = trash_file_with_backend(&note, &FailingTrashBackend).unwrap_err();
    assert_eq!(err_direct.code, IpcErrorCode::TrashUnavailable);
    assert!(note.exists());

    let _ = fs::remove_dir_all(&dir);
}

#[cfg(any(windows, target_os = "linux"))]
#[test]
fn a3_real_os_trash_delete_and_restore_roundtrip() {
    let dir = make_temp_dir("a3-real-trash");
    let unique_name = format!("driftmd-trash-verify-{}.md", std::process::id());
    let note = dir.join(&unique_name);
    let payload = "RECOVERABLE FROM OS TRASH\r\n";
    fs::write(&note, payload).expect("write note");

    // Delete via real OS trash (Recycle Bin on Windows / Freedesktop Trash on Linux).
    rename_or_delete_note_on_disk(&note, "delete", None).expect("move note to real OS trash");
    assert!(!note.exists(), "trashed file should leave workspace folder");

    // Locate the exact trashed entry and restore it from real OS trash (also cleans up Recycle Bin).
    let expected_parent = fs::canonicalize(&dir).unwrap_or_else(|_| dir.clone());
    let items = trash::os_limited::list().expect("list OS trash");
    let matched: Vec<_> = items
        .into_iter()
        .filter(|item| {
            let name_match = item.name == std::ffi::OsStr::new(&unique_name);
            let orig_parent = fs::canonicalize(&item.original_parent)
                .unwrap_or_else(|_| item.original_parent.clone());
            name_match && orig_parent == expected_parent
        })
        .collect();

    assert!(
        !matched.is_empty(),
        "trashed file {unique_name} must be recoverable in OS trash"
    );

    trash::os_limited::restore_all(matched).expect("restore note from OS trash");
    assert!(note.exists(), "restored file must reappear at original path");
    assert_eq!(
        fs::read_to_string(&note).unwrap(),
        payload,
        "restored bytes must match original content exactly"
    );

    let _ = fs::remove_dir_all(&dir);
}

// ===========================================================================
// Track A4: Atomic Writes, Fault Injection, Line Endings, Permissions
// ===========================================================================

#[test]
fn a4_fault_injected_write_and_replace_leave_previous_file_intact_and_retry_succeeds() {
    let dir = make_temp_dir("a4-faults");
    let locks = PathLockRegistry::default();
    let note = dir.join("atomic.md");
    let original = "ORIGINAL SAFE CONTENT\r\nLine 2\r\n";
    fs::write(&note, original).expect("write original");
    let r1 = read_file_with_revision(&note).unwrap().revision;

    for stage in [
        WriteFaultStage::AfterTempCreate,
        WriteFaultStage::DuringWrite,
        WriteFaultStage::BeforeReplace,
    ] {
        let err = write_file_checked_with_hook(
            &locks,
            &note,
            "UPDATED CONTENT\r\n",
            Some(&r1),
            Some(stage),
            |_| {},
        )
        .expect_err(&format!("expected error for fault stage {stage:?}"));
        assert_eq!(err.code, IpcErrorCode::IoError);

        // Original bytes must be 100% intact.
        assert_eq!(
            fs::read(&note).unwrap(),
            original.as_bytes(),
            "previous file corrupted after {stage:?}"
        );

        // No stray `.driftmd-tmp-*` files left behind in directory.
        let leftover_temps: Vec<_> = fs::read_dir(&dir)
            .unwrap()
            .flatten()
            .filter(|e| e.file_name().to_string_lossy().starts_with(".driftmd-tmp-"))
            .collect();
        assert!(
            leftover_temps.is_empty(),
            "stray temp files remained after {stage:?}: {leftover_temps:?}"
        );
    }

    // Retry without fault succeeds using the still-valid revision R1.
    let retry = write_file_checked_with_hook(
        &locks,
        &note,
        "UPDATED CONTENT\r\n",
        Some(&r1),
        None,
        |_| {},
    )
    .expect("retry save succeeds");
    assert_eq!(
        retry,
        WriteFileResult::Saved {
            revision: compute_revision(b"UPDATED CONTENT\r\n"),
            word_count: 2,
            line_ending: LineEnding::Crlf,
        }
    );
    assert_eq!(fs::read(&note).unwrap(), b"UPDATED CONTENT\r\n");

    let _ = fs::remove_dir_all(&dir);
}

#[test]
fn a4_preserves_crlf_and_lf_line_endings_and_respects_readonly_files() {
    let dir = make_temp_dir("a4-eol-perms");
    let locks = PathLockRegistry::default();

    // CRLF preservation
    let crlf_note = dir.join("windows.md");
    fs::write(&crlf_note, b"one\r\ntwo\r\n").expect("write crlf");
    let snap_crlf = read_file_with_revision(&crlf_note).unwrap();
    assert_eq!(snap_crlf.line_ending, LineEnding::Crlf);
    assert_eq!(detect_line_ending(b"one\ntwo\r\n"), LineEnding::Mixed);

    let saved = write_file_checked_with_hook(
        &locks,
        &crlf_note,
        "one\r\ntwo\r\nthree\r\n",
        Some(&snap_crlf.revision),
        None,
        |_| {},
    )
    .expect("save crlf");
    assert!(matches!(
        saved,
        WriteFileResult::Saved {
            line_ending: LineEnding::Crlf,
            ..
        }
    ));
    assert_eq!(fs::read(&crlf_note).unwrap(), b"one\r\ntwo\r\nthree\r\n");

    // Read-only file must fail cleanly with PermissionDenied and remain intact.
    let ro_note = dir.join("readonly.md");
    fs::write(&ro_note, "immutable\n").expect("write ro");
    let ro_rev = read_file_with_revision(&ro_note).unwrap().revision;
    let mut perms = fs::metadata(&ro_note).unwrap().permissions();
    perms.set_readonly(true);
    fs::set_permissions(&ro_note, perms).expect("set readonly");

    let err = write_file_checked_with_hook(
        &locks,
        &ro_note,
        "mutated\n",
        Some(&ro_rev),
        None,
        |_| {},
    )
    .expect_err("readonly target must fail");
    assert_eq!(err.code, IpcErrorCode::PermissionDenied);
    assert_eq!(fs::read_to_string(&ro_note).unwrap(), "immutable\n");

    // Restore writable permission so temp dir cleanup succeeds on Windows.
    let mut writable = fs::metadata(&ro_note).unwrap().permissions();
    #[allow(clippy::permissions_set_readonly_false)]
    writable.set_readonly(false);
    let _ = fs::set_permissions(&ro_note, writable);

    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let mode_note = dir.join("private.md");
        fs::write(&mode_note, "secret\n").expect("write private");
        fs::set_permissions(&mode_note, fs::Permissions::from_mode(0o600)).unwrap();
        let rev = read_file_with_revision(&mode_note).unwrap().revision;
        write_file_checked_with_hook(&locks, &mode_note, "secret 2\n", Some(&rev), None, |_| {})
            .expect("atomic replace preserves unix mode");
        let after_mode = fs::metadata(&mode_note).unwrap().permissions().mode() & 0o777;
        assert_eq!(after_mode, 0o600);
    }

    let _ = fs::remove_dir_all(&dir);
}

#[test]
fn a4_case_only_rename_works_on_windows_and_create_note_is_atomic() {
    let dir = make_temp_dir("a4-rename");
    let created = create_note_in_folder(&dir, "todo").expect("create todo");
    assert_eq!(created.name, "todo.md");

    let renamed = rename_or_delete_note_on_disk(Path::new(&created.path), "rename", Some("Todo"))
        .expect("case-only rename must succeed")
        .expect("renamed file");
    assert_eq!(renamed.name, "Todo.md");
    assert!(Path::new(&renamed.path).exists());

    let _ = fs::remove_dir_all(&dir);
}

// ===========================================================================
// Track A5: Workspace Folder Lock + Concurrent Competing Writers Safety
// ===========================================================================

#[test]
fn a5_workspace_lock_blocks_second_holder_and_releases_on_switch_or_drop() {
    let dir_a = make_temp_dir("a5-lock-a");
    let dir_b = make_temp_dir("a5-lock-b");

    let lock_1 = WorkspaceLockState::default();
    let lock_2 = WorkspaceLockState::default();

    // First holder acquires lock.
    assert_eq!(lock_1.acquire(&dir_a).unwrap(), WorkspaceLockOutcome::Acquired);

    // Same holder re-opening the same folder reuses its lock (no self-deadlock).
    assert_eq!(lock_1.acquire(&dir_a).unwrap(), WorkspaceLockOutcome::Acquired);

    // Second holder attempting to open the same folder gets typed WorkspaceLocked error.
    let err = lock_2
        .acquire(&dir_a)
        .expect_err("second holder must be blocked");
    assert_eq!(err.code, IpcErrorCode::WorkspaceLocked);
    assert!(err.message.contains("already open"));

    // First holder switches to dir_b -> releases dir_a lock cleanly.
    assert_eq!(lock_1.acquire(&dir_b).unwrap(), WorkspaceLockOutcome::Acquired);

    // Second holder can now acquire dir_a!
    assert_eq!(lock_2.acquire(&dir_a).unwrap(), WorkspaceLockOutcome::Acquired);

    lock_1.release();
    lock_2.release();
    let _ = fs::remove_dir_all(&dir_a);
    let _ = fs::remove_dir_all(&dir_b);
}

#[test]
fn a5_failed_workspace_switch_retains_existing_folder_lock() {
    let dir_a = make_temp_dir("a5-retain-a");
    let dir_b = make_temp_dir("a5-retain-b");
    let dir_c = make_temp_dir("a5-retain-c");
    let missing_dir = dir_a.join("does-not-exist");

    let holder_1 = WorkspaceLockState::default();
    let holder_2 = WorkspaceLockState::default();
    let holder_3 = WorkspaceLockState::default();

    // Holder 1 owns dir_a; Holder 2 owns dir_b.
    assert_eq!(holder_1.acquire(&dir_a).unwrap(), WorkspaceLockOutcome::Acquired);
    assert_eq!(holder_2.acquire(&dir_b).unwrap(), WorkspaceLockOutcome::Acquired);

    // Holder 1 fails to switch to locked dir_b -> MUST retain dir_a lock.
    let err_locked = holder_1.acquire(&dir_b).expect_err("dir_b is locked by holder_2");
    assert_eq!(err_locked.code, IpcErrorCode::WorkspaceLocked);
    assert_eq!(
        holder_3.acquire(&dir_a).expect_err("holder_1 must still hold dir_a").code,
        IpcErrorCode::WorkspaceLocked
    );

    // Holder 1 fails to switch to missing folder -> MUST retain dir_a lock.
    let err_missing = holder_1.acquire(&missing_dir).expect_err("missing folder");
    assert_eq!(err_missing.code, IpcErrorCode::NotFound);
    assert_eq!(
        holder_3.acquire(&dir_a).expect_err("holder_1 must still hold dir_a").code,
        IpcErrorCode::WorkspaceLocked
    );

    // Holder 1 fails inside transactional op on dir_c -> MUST retain dir_a lock AND release dir_c.
    let err_scan = holder_1
        .acquire_then(&dir_c, || -> Result<(), IpcError> {
            Err(IpcError::new(
                IpcErrorCode::IoError,
                "simulated scan failure",
                Some(&dir_c),
                None,
            ))
        })
        .expect_err("simulated scan failure");
    assert_eq!(err_scan.code, IpcErrorCode::IoError);
    assert_eq!(
        holder_3.acquire(&dir_a).expect_err("holder_1 must still hold dir_a").code,
        IpcErrorCode::WorkspaceLocked
    );
    assert_eq!(
        holder_3.acquire(&dir_c).unwrap(),
        WorkspaceLockOutcome::Acquired,
        "failed candidate dir_c must not remain locked"
    );

    holder_1.release();
    holder_2.release();
    holder_3.release();
    let _ = fs::remove_dir_all(&dir_a);
    let _ = fs::remove_dir_all(&dir_b);
    let _ = fs::remove_dir_all(&dir_c);
}

#[test]
fn a5_competing_concurrent_writers_cannot_clobber_each_other() {
    let dir = make_temp_dir("a5-concurrent");
    let note = dir.join("shared.md");
    fs::write(&note, "BASE\n").expect("write base");
    let base_rev = read_file_with_revision(&note).unwrap().revision;

    let locks = Arc::new(PathLockRegistry::default());
    let locks_a = Arc::clone(&locks);
    let locks_b = Arc::clone(&locks);
    let note_a = note.clone();
    let note_b = note.clone();
    let rev_a = base_rev.clone();
    let rev_b = base_rev;

    let t1 = thread::spawn(move || {
        write_file_checked_with_hook(&locks_a, &note_a, "WRITER_A\n", Some(&rev_a), None, |_| {})
            .unwrap()
    });
    let t2 = thread::spawn(move || {
        write_file_checked_with_hook(&locks_b, &note_b, "WRITER_B\n", Some(&rev_b), None, |_| {})
            .unwrap()
    });

    let r1 = t1.join().unwrap();
    let r2 = t2.join().unwrap();

    // Exactly one writer must succeed and the other must receive a Conflict with the winner's content!
    match (&r1, &r2) {
        (WriteFileResult::Saved { revision, .. }, WriteFileResult::Conflict { reason, disk_revision, disk_content, .. })
        | (WriteFileResult::Conflict { reason, disk_revision, disk_content, .. }, WriteFileResult::Saved { revision, .. }) => {
            assert_eq!(*reason, ConflictReason::Modified);
            assert_eq!(disk_revision.as_deref(), Some(revision.as_str()));
            let disk_now = fs::read_to_string(&note).unwrap();
            assert_eq!(disk_content.as_deref(), Some(disk_now.as_str()));
            assert!(disk_now == "WRITER_A\n" || disk_now == "WRITER_B\n");
        }
        other => panic!("expected exactly one Saved and one Conflict, got {other:?}"),
    }

    let _ = fs::remove_dir_all(&dir);
}

// ===========================================================================
// IPC Contract Serde JSON Shape Verification (exact camelCase contract)
// ===========================================================================

#[test]
fn ipc_serde_json_matches_typescript_contract() {
    let saved = WriteFileResult::Saved {
        revision: "sha256:abc".to_string(),
        word_count: 5,
        line_ending: LineEnding::Crlf,
    };
    let saved_json = serde_json::to_value(&saved).unwrap();
    assert_eq!(
        saved_json,
        serde_json::json!({
            "status": "saved",
            "revision": "sha256:abc",
            "wordCount": 5,
            "lineEnding": "crlf"
        })
    );

    let conflict = WriteFileResult::Conflict {
        reason: ConflictReason::Modified,
        disk_revision: Some("sha256:def".to_string()),
        disk_content: Some("disk text".to_string()),
        disk_line_ending: Some(LineEnding::Lf),
        disk_error: None,
    };
    let conflict_json = serde_json::to_value(&conflict).unwrap();
    assert_eq!(
        conflict_json,
        serde_json::json!({
            "status": "conflict",
            "reason": "modified",
            "diskRevision": "sha256:def",
            "diskContent": "disk text",
            "diskLineEnding": "lf"
        })
    );

    let err = IpcError::new(
        IpcErrorCode::TrashUnavailable,
        "Trash unavailable",
        Some(Path::new("todo.md")),
        Some("no backend".to_string()),
    );
    let err_json = serde_json::to_value(&err).unwrap();
    assert_eq!(
        err_json,
        serde_json::json!({
            "code": "trash_unavailable",
            "message": "Trash unavailable",
            "path": "todo.md",
            "detail": "no backend"
        })
    );

    let note_ev = NoteFileChangedEvent {
        path: "todo.md".to_string(),
        exists: true,
        revision: Some("sha256:123".to_string()),
        content: Some("hi".to_string()),
        word_count: 1,
        line_ending: Some(LineEnding::Lf),
        error: None,
    };
    let note_ev_json = serde_json::to_value(&note_ev).unwrap();
    assert_eq!(
        note_ev_json,
        serde_json::json!({
            "path": "todo.md",
            "exists": true,
            "revision": "sha256:123",
            "content": "hi",
            "wordCount": 1,
            "lineEnding": "lf"
        })
    );

    let payload = driftmd_lib::commands::FilePayload {
        path: "todo.md".to_string(),
        content: "hello\r\n".to_string(),
        word_count: 1,
        revision: "sha256:aaa".to_string(),
        line_ending: LineEnding::Crlf,
    };
    assert_eq!(
        serde_json::to_value(&payload).unwrap(),
        serde_json::json!({
            "path": "todo.md",
            "content": "hello\r\n",
            "wordCount": 1,
            "revision": "sha256:aaa",
            "lineEnding": "crlf"
        })
    );

    let src_ev = driftmd_lib::commands::SourceFileUpdatedEvent {
        source_path: "a.js".to_string(),
        target_md_path: "a.md".to_string(),
        source_content: "const x = 1;\n".to_string(),
        source_revision: "sha256:bbb".to_string(),
        source_line_ending: LineEnding::Lf,
        converted_markdown: "```js\nconst x = 1;\n```".to_string(),
        detected_language: Some("js".to_string()),
        duration_ms: 0.5,
    };
    assert_eq!(
        serde_json::to_value(&src_ev).unwrap(),
        serde_json::json!({
            "sourcePath": "a.js",
            "targetMdPath": "a.md",
            "sourceContent": "const x = 1;\n",
            "sourceRevision": "sha256:bbb",
            "sourceLineEnding": "lf",
            "convertedMarkdown": "```js\nconst x = 1;\n```",
            "detectedLanguage": "js",
            "durationMs": 0.5
        })
    );
}

// ===========================================================================
// PR #12 Review Regression Tests
// ===========================================================================

#[test]
fn pr12_same_file_identity_and_rename_rejects_distinct_existing_target() {
    let dir = make_temp_dir("pr12-same-file");
    let file_a = dir.join("alpha.md");
    let file_b = dir.join("beta.md");
    let missing = dir.join("missing.md");
    fs::write(&file_a, "alpha content\n").expect("write alpha");
    fs::write(&file_b, "beta content\n").expect("write beta");

    assert!(same_file(&file_a, &file_a), "path must match itself");
    assert!(!same_file(&file_a, &file_b), "distinct files must not match");
    assert!(!same_file(&file_a, &missing), "missing file must not match");

    #[cfg(windows)]
    {
        let upper_a = dir.join("ALPHA.MD");
        assert!(
            same_file(&file_a, &upper_a),
            "case variant of same file on Windows NTFS must report same_file == true"
        );
    }

    // Renaming onto an existing distinct file must return AlreadyExists and preserve both files.
    let err = rename_or_delete_note_on_disk(&file_a, "rename", Some("beta"))
        .expect_err("must reject rename onto distinct existing target");
    assert_eq!(err.code, IpcErrorCode::AlreadyExists);
    assert_eq!(fs::read_to_string(&file_a).unwrap(), "alpha content\n");
    assert_eq!(fs::read_to_string(&file_b).unwrap(), "beta content\n");

    // On case-sensitive volumes (e.g. Linux or case-sensitive APFS), distinct `todo.md` and
    // `Todo.md` must NOT allow a case-only rename to overwrite the other file.
    #[cfg(unix)]
    {
        let lower = dir.join("todo.md");
        let upper = dir.join("Todo.md");
        fs::write(&lower, "lower content\n").expect("write lower");
        if !upper.exists() {
            fs::write(&upper, "upper content\n").expect("write upper");
            assert!(
                !same_file(&lower, &upper),
                "distinct case-variant files on case-sensitive volume must not match"
            );
            let err = rename_or_delete_note_on_disk(&lower, "rename", Some("Todo"))
                .expect_err("case-only rename onto distinct existing file must fail");
            assert_eq!(err.code, IpcErrorCode::AlreadyExists);
            assert_eq!(fs::read_to_string(&lower).unwrap(), "lower content\n");
            assert_eq!(fs::read_to_string(&upper).unwrap(), "upper content\n");
        }
    }

    let _ = fs::remove_dir_all(&dir);
}

#[test]
fn pr12_workspace_lock_rejects_symlinks_without_modifying_target() {
    let workspace = make_temp_dir("pr12-lock-symlink-ws");
    let outside = make_temp_dir("pr12-lock-symlink-out");
    let sentinel = "DO NOT TRUNCATE OR OVERWRITE\n";

    // 1. Symlinked / junctioned `.driftmd` directory must be rejected without touching target lock.
    let outside_lock = outside.join("workspace.lock");
    fs::write(&outside_lock, sentinel).expect("write outside sentinel");
    let drift_dir = workspace.join(".driftmd");

    #[cfg(unix)]
    std::os::unix::fs::symlink(&outside, &drift_dir).expect("create .driftmd symlink");

    #[cfg(windows)]
    {
        let status = std::process::Command::new("cmd")
            .args([
                "/C",
                "mklink",
                "/J",
                &drift_dir.to_string_lossy(),
                &outside.to_string_lossy(),
            ])
            .status()
            .expect("invoke mklink /J");
        assert!(status.success(), "mklink /J should succeed");
    }

    let lock_state = WorkspaceLockState::default();
    let dir_err = lock_state
        .acquire(&workspace)
        .expect_err("symlinked/junctioned .driftmd directory must be rejected");
    assert_eq!(dir_err.code, IpcErrorCode::InvalidInput);
    assert_eq!(
        fs::read_to_string(&outside_lock).unwrap(),
        sentinel,
        "external file must remain completely untouched when .driftmd is a symlink/junction"
    );

    // Clean up `.driftmd` link without removing `outside`.
    #[cfg(unix)]
    fs::remove_file(&drift_dir).expect("remove .driftmd symlink");
    #[cfg(windows)]
    fs::remove_dir(&drift_dir).expect("remove .driftmd junction");

    // 2. Symlinked `.driftmd/workspace.lock` file must be rejected without touching target file.
    fs::create_dir_all(&drift_dir).expect("create real .driftmd dir");
    let outside_secret = outside.join("secret.txt");
    fs::write(&outside_secret, sentinel).expect("write secret target");
    let lock_path = drift_dir.join("workspace.lock");

    #[cfg(unix)]
    let file_symlink_created = {
        std::os::unix::fs::symlink(&outside_secret, &lock_path).expect("create lock file symlink");
        true
    };

    #[cfg(windows)]
    let file_symlink_created = std::os::windows::fs::symlink_file(&outside_secret, &lock_path).is_ok();

    if file_symlink_created {
        let file_err = lock_state
            .acquire(&workspace)
            .expect_err("symlinked workspace.lock must be rejected");
        assert_eq!(file_err.code, IpcErrorCode::InvalidInput);
        assert_eq!(
            fs::read_to_string(&outside_secret).unwrap(),
            sentinel,
            "symlink target must remain completely untouched"
        );
    }

    lock_state.release();
    let _ = fs::remove_dir_all(&workspace);
    let _ = fs::remove_dir_all(&outside);
}

#[test]
fn pr12_watcher_registers_directory_watch_before_initial_snapshot() {
    let dir = make_temp_dir("pr12-watch-order");
    let note = dir.join("ordered.md");
    fs::write(&note, "initial_v1\n").expect("write v1");

    let watcher = WatcherState::default();
    let (tx, rx) = mpsc::channel::<NoteFileChangedEvent>();
    let calls = Arc::new(AtomicU64::new(0));
    let calls_for_inspector = Arc::clone(&calls);

    watcher
        .watch_note_with_inspector(
            note.clone(),
            move |path| {
                let n = calls_for_inspector.fetch_add(1, Ordering::SeqCst);
                let snap = inspect_note_on_disk(path);
                if n == 0 {
                    // Mutate disk right after reading the initial snapshot: because the directory
                    // watch was registered BEFORE this initial snapshot, this write must NOT be missed.
                    let _ = fs::write(path, "changed_during_init_v2\n");
                }
                snap
            },
            move |ev| {
                let _ = tx.send(ev);
            },
        )
        .expect("start note watcher");

    let ev = rx
        .recv_timeout(Duration::from_secs(3))
        .expect("change occurring during initial snapshot must be detected");
    assert!(ev.exists);
    assert_eq!(ev.content.as_deref(), Some("changed_during_init_v2\n"));

    watcher.stop_note();
    let _ = fs::remove_dir_all(&dir);
}

#[test]
fn pr12_watcher_discards_stale_read_when_self_write_occurs_during_inspection() {
    let dir = make_temp_dir("pr12-watch-race");
    let note = dir.join("raced.md");
    fs::write(&note, "v0\n").expect("write v0");

    let watcher = WatcherState::default();
    let (ev_tx, ev_rx) = mpsc::channel::<NoteFileChangedEvent>();
    let (read_started_tx, read_started_rx) = mpsc::channel::<()>();
    let (allow_return_tx, allow_return_rx) = mpsc::channel::<()>();
    let allow_return_rx = Arc::new(std::sync::Mutex::new(allow_return_rx));
    let calls = Arc::new(AtomicU64::new(0));
    let calls_for_inspector = Arc::clone(&calls);

    watcher
        .watch_note_with_inspector(
            note.clone(),
            move |path| {
                let n = calls_for_inspector.fetch_add(1, Ordering::SeqCst);
                let snap = inspect_note_on_disk(path);
                if n == 1 {
                    // Pause debounce read AFTER reading stale revision A, letting a concurrent
                    // self-write write revision B and call `record_self_write` before we return A.
                    let _ = read_started_tx.send(());
                    let _ = allow_return_rx
                        .lock()
                        .unwrap()
                        .recv_timeout(Duration::from_secs(3));
                }
                snap
            },
            move |ev| {
                let _ = ev_tx.send(ev);
            },
        )
        .expect("start note watcher");

    // Trigger debounce read (call #1) with revision A on disk.
    fs::write(&note, "stale_A\n").expect("write stale A");
    read_started_rx
        .recv_timeout(Duration::from_secs(3))
        .expect("debounce read should start");

    // While debounce thread is holding stale A, DriftMD commits self-write B and records it.
    let self_b = "self_write_B\n";
    fs::write(&note, self_b).expect("write self B");
    let rev_b = compute_revision(self_b.as_bytes());
    watcher.record_self_write(&note, &rev_b);

    // Release the debounce thread so it returns stale A.
    let _ = allow_return_tx.send(());

    // Generation guard must discard stale A (and re-check sees B == observed), emitting nothing!
    assert!(
        ev_rx.recv_timeout(Duration::from_millis(500)).is_err(),
        "stale pre-self-write read must be discarded rather than emitted as an external change"
    );

    // Subsequent genuine external edit C must still be emitted normally.
    fs::write(&note, "external_C\n").expect("write external C");
    let ev = ev_rx
        .recv_timeout(Duration::from_secs(3))
        .expect("genuine external edit after race must still be emitted");
    assert_eq!(ev.content.as_deref(), Some("external_C\n"));

    watcher.stop_note();
    let _ = fs::remove_dir_all(&dir);
}
