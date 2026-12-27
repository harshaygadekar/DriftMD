use crate::commands::{count_words, WorkspaceFile};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::HashMap;
use std::fmt;
use std::fs::{self, File, OpenOptions, TryLockError};
use std::io::{self, Read, Seek, SeekFrom, Write};
use std::path::{Component, Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};

static TEMP_FILE_SEQ: AtomicU64 = AtomicU64::new(0);

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum IpcErrorCode {
    NotFound,
    AlreadyExists,
    PermissionDenied,
    TrashUnavailable,
    WorkspaceLocked,
    InvalidUtf8,
    InvalidInput,
    IoError,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct IpcError {
    pub code: IpcErrorCode,
    pub message: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub path: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub detail: Option<String>,
}

impl IpcError {
    pub fn new(
        code: IpcErrorCode,
        message: impl Into<String>,
        path: Option<&Path>,
        detail: Option<String>,
    ) -> Self {
        Self {
            code,
            message: message.into(),
            path: path.map(|p| p.to_string_lossy().to_string()),
            detail,
        }
    }

    pub fn invalid_input(message: impl Into<String>, path: Option<&Path>) -> Self {
        Self::new(IpcErrorCode::InvalidInput, message, path, None)
    }

    pub fn not_found(path: &Path) -> Self {
        Self::new(
            IpcErrorCode::NotFound,
            format!("File does not exist: {}", path.display()),
            Some(path),
            None,
        )
    }

    pub fn already_exists(path: &Path, message: impl Into<String>) -> Self {
        Self::new(IpcErrorCode::AlreadyExists, message, Some(path), None)
    }

    pub fn invalid_utf8(path: &Path, err: &std::str::Utf8Error) -> Self {
        let offset = err.valid_up_to();
        let seq_desc = match err.error_len() {
            Some(len) => format!("{len} invalid byte(s) starting at byte offset {offset}"),
            None => format!("unexpected end of input at byte offset {offset}"),
        };
        Self::new(
            IpcErrorCode::InvalidUtf8,
            format!("File is not valid UTF-8: {}", path.display()),
            Some(path),
            Some(seq_desc),
        )
    }

    pub fn from_io(err: io::Error, action: &str, path: &Path) -> Self {
        let code = match err.kind() {
            io::ErrorKind::NotFound => IpcErrorCode::NotFound,
            io::ErrorKind::AlreadyExists => IpcErrorCode::AlreadyExists,
            io::ErrorKind::PermissionDenied => IpcErrorCode::PermissionDenied,
            _ => IpcErrorCode::IoError,
        };
        Self::new(
            code,
            format!("Failed to {action} {}: {err}", path.display()),
            Some(path),
            Some(err.to_string()),
        )
    }
}

impl fmt::Display for IpcError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match &self.detail {
            Some(detail) if !self.message.contains(detail) => {
                write!(f, "{} ({detail})", self.message)
            }
            _ => write!(f, "{}", self.message),
        }
    }
}

impl std::error::Error for IpcError {}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum LineEnding {
    Lf,
    Crlf,
    Mixed,
}

pub fn detect_line_ending(bytes: &[u8]) -> LineEnding {
    let mut crlf_count = 0usize;
    let mut bare_lf_count = 0usize;

    for i in 0..bytes.len() {
        if bytes[i] == b'\n' {
            if i > 0 && bytes[i - 1] == b'\r' {
                crlf_count += 1;
            } else {
                bare_lf_count += 1;
            }
        }
    }

    if crlf_count > 0 && bare_lf_count == 0 {
        LineEnding::Crlf
    } else if crlf_count > 0 && bare_lf_count > 0 {
        LineEnding::Mixed
    } else {
        LineEnding::Lf
    }
}

pub fn compute_revision(bytes: &[u8]) -> String {
    let digest = Sha256::digest(bytes);
    let mut out = String::with_capacity(7 + 64);
    out.push_str("sha256:");
    for b in digest {
        use std::fmt::Write as _;
        let _ = write!(&mut out, "{b:02x}");
    }
    out
}

pub fn reject_parent_dir_traversal(path: &Path) -> Result<(), IpcError> {
    if path.components().any(|c| matches!(c, Component::ParentDir)) {
        return Err(IpcError::invalid_input(
            "Invalid path: path traversal ('..') is not allowed",
            Some(path),
        ));
    }
    Ok(())
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ReadFileSnapshot {
    pub content: String,
    pub word_count: usize,
    pub revision: String,
    pub line_ending: LineEnding,
}

pub fn read_file_with_revision(path: &Path) -> Result<ReadFileSnapshot, IpcError> {
    reject_parent_dir_traversal(path)?;
    let bytes = fs::read(path).map_err(|e| IpcError::from_io(e, "read file", path))?;
    let revision = compute_revision(&bytes);
    let line_ending = detect_line_ending(&bytes);
    let content = String::from_utf8(bytes)
        .map_err(|e| IpcError::invalid_utf8(path, &e.utf8_error()))?;
    let word_count = count_words(&content);
    Ok(ReadFileSnapshot {
        content,
        word_count,
        revision,
        line_ending,
    })
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ConflictReason {
    Modified,
    Deleted,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "status")]
pub enum WriteFileResult {
    #[serde(rename = "saved", rename_all = "camelCase")]
    Saved {
        revision: String,
        word_count: usize,
        line_ending: LineEnding,
    },
    #[serde(rename = "conflict", rename_all = "camelCase")]
    Conflict {
        reason: ConflictReason,
        disk_revision: Option<String>,
        disk_content: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        disk_line_ending: Option<LineEnding>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        disk_error: Option<String>,
    },
}

/// Normalizes a path into a stable lock key so case-insensitive OSes lock the same file.
pub fn normalize_lock_key(path: &Path) -> PathBuf {
    let resolved = if let Some(parent) = path.parent() {
        let canon_parent = fs::canonicalize(parent).unwrap_or_else(|_| parent.to_path_buf());
        match path.file_name() {
            Some(name) => canon_parent.join(name),
            None => canon_parent,
        }
    } else {
        fs::canonicalize(path).unwrap_or_else(|_| path.to_path_buf())
    };

    #[cfg(any(target_os = "windows", target_os = "macos"))]
    {
        PathBuf::from(resolved.to_string_lossy().to_ascii_lowercase())
    }

    #[cfg(not(any(target_os = "windows", target_os = "macos")))]
    {
        resolved
    }
}

/// Serializes in-process writes targeting the same canonical file path.
#[derive(Default)]
pub struct PathLockRegistry {
    locks: Mutex<HashMap<PathBuf, Arc<Mutex<()>>>>,
}

impl PathLockRegistry {
    pub fn lock_for(&self, path: &Path) -> Arc<Mutex<()>> {
        let key = normalize_lock_key(path);
        let mut map = self
            .locks
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        Arc::clone(
            map.entry(key)
                .or_insert_with(|| Arc::new(Mutex::new(()))),
        )
    }
}

/// Fault-injection hook points for testing interrupted saves (Track A4).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum WriteFaultStage {
    AfterTempCreate,
    DuringWrite,
    BeforeReplace,
}

struct TempFileGuard {
    path: PathBuf,
    active: bool,
}

impl TempFileGuard {
    fn new(path: PathBuf) -> Self {
        Self { path, active: true }
    }

    fn disarm(&mut self) {
        self.active = false;
    }
}

impl Drop for TempFileGuard {
    fn drop(&mut self) {
        if self.active {
            let _ = fs::remove_file(&self.path);
        }
    }
}

/// Checks whether two paths refer to the exact same underlying filesystem object
/// (without following symlinks) using platform file identity: `(dev, ino)` on Unix
/// and `(volume_serial, file_index_high, file_index_low)` via `GetFileInformationByHandle` on Windows.
#[cfg(unix)]
pub fn same_file(a: &Path, b: &Path) -> bool {
    use std::os::unix::fs::MetadataExt;
    let (Ok(ma), Ok(mb)) = (fs::symlink_metadata(a), fs::symlink_metadata(b)) else {
        return false;
    };
    ma.dev() == mb.dev() && ma.ino() == mb.ino()
}

#[cfg(windows)]
pub fn same_file(a: &Path, b: &Path) -> bool {
    use std::os::windows::fs::OpenOptionsExt;
    use std::os::windows::io::AsRawHandle;
    use windows_sys::Win32::Storage::FileSystem::{
        GetFileInformationByHandle, BY_HANDLE_FILE_INFORMATION, FILE_FLAG_BACKUP_SEMANTICS,
        FILE_FLAG_OPEN_REPARSE_POINT, FILE_SHARE_DELETE, FILE_SHARE_READ, FILE_SHARE_WRITE,
    };

    fn file_identity(path: &Path) -> Option<(u32, u32, u32)> {
        let file = OpenOptions::new()
            .access_mode(0)
            .share_mode(FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE)
            .custom_flags(FILE_FLAG_BACKUP_SEMANTICS | FILE_FLAG_OPEN_REPARSE_POINT)
            .open(path)
            .ok()?;
        let mut info: BY_HANDLE_FILE_INFORMATION = unsafe { std::mem::zeroed() };
        let ok = unsafe { GetFileInformationByHandle(file.as_raw_handle() as _, &mut info) };
        if ok == 0 {
            return None;
        }
        Some((
            info.dwVolumeSerialNumber,
            info.nFileIndexHigh,
            info.nFileIndexLow,
        ))
    }

    match (file_identity(a), file_identity(b)) {
        (Some(id_a), Some(id_b)) => id_a == id_b,
        _ => false,
    }
}

#[cfg(not(any(unix, windows)))]
pub fn same_file(_a: &Path, _b: &Path) -> bool {
    false
}

fn create_same_dir_temp_file(parent: &Path) -> Result<(PathBuf, File), IpcError> {
    let pid = std::process::id();
    for _ in 0..64 {
        let seq = TEMP_FILE_SEQ.fetch_add(1, Ordering::Relaxed);
        let candidate = parent.join(format!(".driftmd-tmp-{pid}-{seq}.tmp"));
        let mut opts = OpenOptions::new();
        opts.write(true).create_new(true);
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            opts.mode(0o600);
        }
        match opts.open(&candidate) {
            Ok(file) => return Ok((candidate, file)),
            Err(e) if e.kind() == io::ErrorKind::AlreadyExists => continue,
            Err(e) => return Err(IpcError::from_io(e, "create temporary file", &candidate)),
        }
    }
    Err(IpcError::new(
        IpcErrorCode::IoError,
        format!("Failed to allocate unique temporary file in {}", parent.display()),
        Some(parent),
        None,
    ))
}

#[cfg(windows)]
fn to_wide_null(path: &Path) -> Vec<u16> {
    use std::os::windows::ffi::OsStrExt;
    path.as_os_str()
        .encode_wide()
        .chain(std::iter::once(0))
        .collect()
}

#[cfg(windows)]
fn commit_temp_file_platform(
    tmp_path: &Path,
    target: &Path,
    create_only: bool,
    target_existed: bool,
) -> io::Result<()> {
    use std::ptr::null_mut;
    use std::thread;
    use std::time::Duration;
    use windows_sys::Win32::Foundation::{
        ERROR_ACCESS_DENIED, ERROR_ALREADY_EXISTS, ERROR_FILE_NOT_FOUND, ERROR_INVALID_FUNCTION,
        ERROR_NOT_SUPPORTED, ERROR_SHARING_VIOLATION, ERROR_UNABLE_TO_MOVE_REPLACEMENT,
        ERROR_UNABLE_TO_MOVE_REPLACEMENT_2,
    };
    use windows_sys::Win32::Storage::FileSystem::{
        MoveFileExW, ReplaceFileW, MOVEFILE_REPLACE_EXISTING, MOVEFILE_WRITE_THROUGH,
        REPLACEFILE_IGNORE_ACL_ERRORS, REPLACEFILE_IGNORE_MERGE_ERRORS,
    };

    let tmp_w = to_wide_null(tmp_path);
    let target_w = to_wide_null(target);

    if create_only {
        // Without MOVEFILE_REPLACE_EXISTING, MoveFileExW atomically fails with ERROR_ALREADY_EXISTS
        // if another writer created the file in the race window.
        let ok = unsafe { MoveFileExW(tmp_w.as_ptr(), target_w.as_ptr(), MOVEFILE_WRITE_THROUGH) };
        if ok != 0 {
            return Ok(());
        }
        let err = io::Error::last_os_error();
        if err.raw_os_error() == Some(ERROR_ALREADY_EXISTS as i32) {
            return Err(io::Error::new(io::ErrorKind::AlreadyExists, err));
        }
        return Err(err);
    }

    let retry_delays_ms = [15u64, 30, 60];

    if target_existed {
        // Prefer ReplaceFileW so existing ACLs, creation time, and file attributes are preserved.
        let mut fallback_to_move = false;
        for attempt in 0..=retry_delays_ms.len() {
            let ok = unsafe {
                ReplaceFileW(
                    target_w.as_ptr(),
                    tmp_w.as_ptr(),
                    null_mut(),
                    REPLACEFILE_IGNORE_MERGE_ERRORS | REPLACEFILE_IGNORE_ACL_ERRORS,
                    null_mut(),
                    null_mut(),
                )
            };
            if ok != 0 {
                return Ok(());
            }
            let err = io::Error::last_os_error();
            let raw = err.raw_os_error().map(|c| c as u32);
            if matches!(
                raw,
                Some(ERROR_INVALID_FUNCTION | ERROR_NOT_SUPPORTED | ERROR_FILE_NOT_FOUND)
            ) {
                fallback_to_move = true;
                break;
            }
            if matches!(
                raw,
                Some(
                    ERROR_SHARING_VIOLATION
                        | ERROR_UNABLE_TO_MOVE_REPLACEMENT
                        | ERROR_UNABLE_TO_MOVE_REPLACEMENT_2
                )
            ) && attempt < retry_delays_ms.len()
            {
                thread::sleep(Duration::from_millis(retry_delays_ms[attempt]));
                continue;
            }
            if raw == Some(ERROR_ACCESS_DENIED) {
                return Err(io::Error::new(io::ErrorKind::PermissionDenied, err));
            }
            return Err(err);
        }
        if !fallback_to_move {
            return Err(io::Error::last_os_error());
        }
    }

    // Fallback or new target: MoveFileExW with MOVEFILE_REPLACE_EXISTING | MOVEFILE_WRITE_THROUGH.
    for attempt in 0..=retry_delays_ms.len() {
        let ok = unsafe {
            MoveFileExW(
                tmp_w.as_ptr(),
                target_w.as_ptr(),
                MOVEFILE_REPLACE_EXISTING | MOVEFILE_WRITE_THROUGH,
            )
        };
        if ok != 0 {
            return Ok(());
        }
        let err = io::Error::last_os_error();
        let raw = err.raw_os_error().map(|c| c as u32);
        if raw == Some(ERROR_SHARING_VIOLATION) && attempt < retry_delays_ms.len() {
            thread::sleep(Duration::from_millis(retry_delays_ms[attempt]));
            continue;
        }
        if raw == Some(ERROR_ACCESS_DENIED) {
            return Err(io::Error::new(io::ErrorKind::PermissionDenied, err));
        }
        return Err(err);
    }

    Err(io::Error::last_os_error())
}

#[cfg(not(windows))]
fn sync_parent_dir(parent: &Path) {
    if let Ok(dir) = File::open(parent) {
        let _ = dir.sync_all();
    }
}

#[cfg(not(windows))]
fn commit_temp_file_platform(
    tmp_path: &Path,
    target: &Path,
    create_only: bool,
    _target_existed: bool,
) -> io::Result<()> {
    let parent = target.parent().unwrap_or_else(|| Path::new("."));
    if create_only {
        // Hard-link atomically fails with AlreadyExists if target appeared concurrently.
        match fs::hard_link(tmp_path, target) {
            Ok(()) => {
                let _ = fs::remove_file(tmp_path);
                sync_parent_dir(parent);
                return Ok(());
            }
            Err(e) if e.kind() == io::ErrorKind::AlreadyExists => return Err(e),
            Err(_) => {
                // Filesystem without hard links (e.g. FAT/exFAT): fall back to create_new copy.
                let bytes = fs::read(tmp_path)?;
                let mut open_opts = OpenOptions::new();
                open_opts.write(true).create_new(true);
                #[cfg(unix)]
                {
                    use std::os::unix::fs::OpenOptionsExt;
                    open_opts.mode(0o600);
                }
                let file = open_opts.open(target)?;
                let mut dest_guard = TempFileGuard::new(target.to_path_buf());
                let write_res = (|| -> io::Result<()> {
                    let mut f = file;
                    f.write_all(&bytes)?;
                    f.sync_all()?;
                    Ok(())
                })();
                write_res?;
                dest_guard.disarm();
                let _ = fs::remove_file(tmp_path);
                sync_parent_dir(parent);
                return Ok(());
            }
        }
    }

    fs::rename(tmp_path, target)?;
    sync_parent_dir(parent);
    Ok(())
}

/// Atomically writes `bytes` to `target` using a hidden same-directory temp file,
/// `sync_all()`, permission preservation, and platform-appropriate atomic replace.
pub fn atomic_write_bytes_with_hook(
    target: &Path,
    bytes: &[u8],
    create_only: bool,
    fault: Option<WriteFaultStage>,
) -> Result<(), IpcError> {
    reject_parent_dir_traversal(target)?;

    let parent = target
        .parent()
        .filter(|p| !p.as_os_str().is_empty())
        .unwrap_or_else(|| Path::new("."));

    if !parent.exists() || !parent.is_dir() {
        return Err(IpcError::new(
            IpcErrorCode::NotFound,
            format!("Parent directory does not exist: {}", parent.display()),
            Some(parent),
            None,
        ));
    }

    let existing_meta = match fs::metadata(target) {
        Ok(meta) => {
            if create_only {
                return Err(IpcError::already_exists(
                    target,
                    format!("File already exists: {}", target.display()),
                ));
            }
            if meta.permissions().readonly() {
                return Err(IpcError::new(
                    IpcErrorCode::PermissionDenied,
                    format!("File is read-only: {}", target.display()),
                    Some(target),
                    None,
                ));
            }
            Some(meta)
        }
        Err(e) if e.kind() == io::ErrorKind::NotFound => None,
        Err(e) => return Err(IpcError::from_io(e, "inspect file", target)),
    };

    let (tmp_path, mut tmp_file) = create_same_dir_temp_file(parent)?;
    let mut guard = TempFileGuard::new(tmp_path.clone());

    if fault == Some(WriteFaultStage::AfterTempCreate) {
        return Err(IpcError::new(
            IpcErrorCode::IoError,
            format!("Simulated write failure after temp creation for {}", target.display()),
            Some(target),
            Some("injected fault: AfterTempCreate".to_string()),
        ));
    }

    if fault == Some(WriteFaultStage::DuringWrite) {
        let partial_len = bytes.len() / 2;
        if partial_len > 0 {
            let _ = tmp_file.write_all(&bytes[..partial_len]);
            let _ = tmp_file.flush();
        }
        return Err(IpcError::new(
            IpcErrorCode::IoError,
            format!("Simulated interrupted write for {}", target.display()),
            Some(target),
            Some("injected fault: DuringWrite".to_string()),
        ));
    }

    tmp_file
        .write_all(bytes)
        .map_err(|e| IpcError::from_io(e, "write temporary file", &tmp_path))?;
    tmp_file
        .sync_all()
        .map_err(|e| IpcError::from_io(e, "sync temporary file", &tmp_path))?;

    // Preserve existing permissions on the temp file prior to replace (especially Unix mode bits).
    // Propagate permission-restoration failures rather than silently committing wrong permissions.
    if let Some(ref meta) = existing_meta {
        tmp_file
            .set_permissions(meta.permissions())
            .map_err(|e| IpcError::from_io(e, "restore file permissions", &tmp_path))?;
    }

    // Drop the open temp file handle before ReplaceFileW / MoveFileExW on Windows.
    drop(tmp_file);

    if fault == Some(WriteFaultStage::BeforeReplace) {
        return Err(IpcError::new(
            IpcErrorCode::IoError,
            format!("Simulated atomic replace failure for {}", target.display()),
            Some(target),
            Some("injected fault: BeforeReplace".to_string()),
        ));
    }

    commit_temp_file_platform(&tmp_path, target, create_only, existing_meta.is_some())
        .map_err(|e| IpcError::from_io(e, "commit atomic write", target))?;

    guard.disarm();
    Ok(())
}

pub fn atomic_write_bytes(target: &Path, bytes: &[u8], create_only: bool) -> Result<(), IpcError> {
    atomic_write_bytes_with_hook(target, bytes, create_only, None)
}

/// Verifies disk revision under a per-path mutex, commits atomically, and notifies
/// `on_committed` inside the lock so watchers can suppress self-writes cleanly.
pub fn write_file_checked_with_hook<F>(
    locks: &PathLockRegistry,
    target: &Path,
    content: &str,
    expected_revision: Option<&str>,
    fault: Option<WriteFaultStage>,
    on_committed: F,
) -> Result<WriteFileResult, IpcError>
where
    F: FnOnce(&str),
{
    reject_parent_dir_traversal(target)?;

    let path_lock = locks.lock_for(target);
    let _guard = path_lock
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner());

    let create_only = match fs::read(target) {
        Ok(disk_bytes) => {
            let current_rev = compute_revision(&disk_bytes);
            let current_le = detect_line_ending(&disk_bytes);
            let matches = expected_revision.is_some_and(|exp| exp == current_rev);
            if !matches {
                let (disk_content, disk_error) = match String::from_utf8(disk_bytes) {
                    Ok(text) => (Some(text), None),
                    Err(e) => {
                        let ipc = IpcError::invalid_utf8(target, &e.utf8_error());
                        (None, Some(ipc.to_string()))
                    }
                };
                return Ok(WriteFileResult::Conflict {
                    reason: ConflictReason::Modified,
                    disk_revision: Some(current_rev),
                    disk_content,
                    disk_line_ending: Some(current_le),
                    disk_error,
                });
            }
            false
        }
        Err(e) if e.kind() == io::ErrorKind::NotFound => {
            if expected_revision.is_some() {
                return Ok(WriteFileResult::Conflict {
                    reason: ConflictReason::Deleted,
                    disk_revision: None,
                    disk_content: None,
                    disk_line_ending: None,
                    disk_error: None,
                });
            }
            true
        }
        Err(e) => return Err(IpcError::from_io(e, "verify disk revision", target)),
    };

    let bytes = content.as_bytes();
    atomic_write_bytes_with_hook(target, bytes, create_only, fault)?;

    let new_revision = compute_revision(bytes);
    let new_line_ending = detect_line_ending(bytes);
    on_committed(&new_revision);

    Ok(WriteFileResult::Saved {
        revision: new_revision,
        word_count: count_words(content),
        line_ending: new_line_ending,
    })
}

/// Saves a conflict recovery copy as a unique non-overwriting sibling file.
pub fn save_note_copy_on_disk(
    locks: &PathLockRegistry,
    original_path: &Path,
    content: &str,
) -> Result<WorkspaceFile, IpcError> {
    reject_parent_dir_traversal(original_path)?;

    let parent = original_path
        .parent()
        .filter(|p| !p.as_os_str().is_empty())
        .ok_or_else(|| {
            IpcError::invalid_input("Original note has no parent directory", Some(original_path))
        })?;
    if !parent.exists() || !parent.is_dir() {
        return Err(IpcError::new(
            IpcErrorCode::NotFound,
            format!("Parent directory does not exist: {}", parent.display()),
            Some(parent),
            None,
        ));
    }

    let stem = original_path
        .file_stem()
        .and_then(|s| s.to_str())
        .filter(|s| !s.trim().is_empty())
        .unwrap_or("Untitled");
    let ext = original_path
        .extension()
        .and_then(|e| e.to_str())
        .filter(|e| !e.trim().is_empty())
        .unwrap_or("md");

    for index in 1..=999usize {
        let filename = if index == 1 {
            format!("{stem} (conflict copy).{ext}")
        } else {
            format!("{stem} (conflict copy {index}).{ext}")
        };
        let candidate = parent.join(&filename);
        let lock = locks.lock_for(&candidate);
        let _guard = lock.lock().unwrap_or_else(|p| p.into_inner());
        match atomic_write_bytes(&candidate, content.as_bytes(), true) {
            Ok(()) => {
                let full_path = candidate.to_string_lossy().to_string();
                return Ok(WorkspaceFile {
                    id: full_path.clone(),
                    name: filename,
                    path: full_path,
                    linked_source: None,
                    linked_source_path: None,
                    word_count: count_words(content),
                });
            }
            Err(e) if e.code == IpcErrorCode::AlreadyExists => continue,
            Err(e) => return Err(e),
        }
    }

    Err(IpcError::new(
        IpcErrorCode::AlreadyExists,
        format!(
            "Could not find an available conflict copy name for {}",
            original_path.display()
        ),
        Some(original_path),
        None,
    ))
}

/// Abstraction for OS trash deletion so Track A3 can be tested deterministically
/// when OS trash is unavailable without ever falling back to `fs::remove_file`.
pub trait TrashBackend {
    fn move_to_trash(&self, path: &Path) -> Result<(), IpcError>;
}

pub struct OsTrashBackend;

impl TrashBackend for OsTrashBackend {
    fn move_to_trash(&self, path: &Path) -> Result<(), IpcError> {
        if !path.exists() {
            return Err(IpcError::not_found(path));
        }
        trash::delete(path).map_err(|err| {
            let detail = err.to_string();
            let lower = detail.to_ascii_lowercase();
            let code = if lower.contains("permission denied") || lower.contains("access is denied") {
                IpcErrorCode::PermissionDenied
            } else {
                IpcErrorCode::TrashUnavailable
            };
            IpcError::new(
                code,
                format!(
                    "Could not move {} to the system trash. The file was not deleted.",
                    path.display()
                ),
                Some(path),
                Some(detail),
            )
        })
    }
}

pub fn trash_file_with_backend(path: &Path, backend: &dyn TrashBackend) -> Result<(), IpcError> {
    reject_parent_dir_traversal(path)?;
    if !path.exists() || !path.is_file() {
        return Err(IpcError::not_found(path));
    }
    backend.move_to_trash(path)
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum WorkspaceLockOutcome {
    Acquired,
    Unavailable,
}

struct HeldWorkspaceLock {
    canonical_root: PathBuf,
    _file: File,
}

/// Advisory per-workspace exclusive lock (`.driftmd/workspace.lock`) using
/// `std::fs::File::try_lock()` so two DriftMD instances cannot simultaneously
/// open the same folder even when OS single-instance IPC is unavailable.
#[derive(Default)]
pub struct WorkspaceLockState {
    held: Mutex<Option<HeldWorkspaceLock>>,
}

fn is_symlink_or_junction(path: &Path, meta: &fs::Metadata) -> bool {
    if meta.file_type().is_symlink() {
        return true;
    }
    #[cfg(windows)]
    {
        if fs::read_link(path).is_ok() {
            return true;
        }
    }
    #[cfg(not(windows))]
    {
        let _ = path;
    }
    false
}

fn try_acquire_folder_lock(canonical_root: &Path) -> Result<Option<HeldWorkspaceLock>, IpcError> {
    let drift_dir = canonical_root.join(".driftmd");
    match fs::symlink_metadata(&drift_dir) {
        Ok(meta) => {
            if is_symlink_or_junction(&drift_dir, &meta) {
                return Err(IpcError::invalid_input(
                    "Refusing to use symlinked .driftmd directory",
                    Some(&drift_dir),
                ));
            }
            if !meta.is_dir() {
                return Err(IpcError::invalid_input(
                    "Expected .driftmd to be a directory",
                    Some(&drift_dir),
                ));
            }
        }
        Err(e) if e.kind() == io::ErrorKind::NotFound => {
            if let Err(create_err) = fs::create_dir(&drift_dir) {
                if matches!(
                    create_err.kind(),
                    io::ErrorKind::PermissionDenied | io::ErrorKind::ReadOnlyFilesystem
                ) {
                    return Ok(None);
                }
                if create_err.kind() != io::ErrorKind::AlreadyExists {
                    return Err(IpcError::from_io(
                        create_err,
                        "create .driftmd directory",
                        &drift_dir,
                    ));
                }
            }
            let meta = fs::symlink_metadata(&drift_dir)
                .map_err(|e| IpcError::from_io(e, "inspect .driftmd directory", &drift_dir))?;
            if is_symlink_or_junction(&drift_dir, &meta) || !meta.is_dir() {
                return Err(IpcError::invalid_input(
                    "Refusing to use symlinked or non-directory .driftmd path",
                    Some(&drift_dir),
                ));
            }
        }
        Err(e)
            if matches!(
                e.kind(),
                io::ErrorKind::PermissionDenied | io::ErrorKind::ReadOnlyFilesystem
            ) =>
        {
            return Ok(None);
        }
        Err(e) => return Err(IpcError::from_io(e, "inspect .driftmd directory", &drift_dir)),
    }

    let lock_path = drift_dir.join("workspace.lock");
    match fs::symlink_metadata(&lock_path) {
        Ok(meta) => {
            if is_symlink_or_junction(&lock_path, &meta) {
                return Err(IpcError::invalid_input(
                    "Refusing to open symlinked workspace lock file",
                    Some(&lock_path),
                ));
            }
            if !meta.is_file() {
                return Err(IpcError::invalid_input(
                    "Workspace lock path is not a regular file",
                    Some(&lock_path),
                ));
            }
        }
        Err(e) if e.kind() == io::ErrorKind::NotFound => {}
        Err(e)
            if matches!(
                e.kind(),
                io::ErrorKind::PermissionDenied | io::ErrorKind::ReadOnlyFilesystem
            ) =>
        {
            return Ok(None);
        }
        Err(e) => return Err(IpcError::from_io(e, "inspect workspace lock", &lock_path)),
    }

    let mut open_opts = OpenOptions::new();
    open_opts.read(true).write(true).create(true).truncate(false);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        open_opts.mode(0o600).custom_flags(libc::O_NOFOLLOW);
    }
    #[cfg(windows)]
    {
        use std::os::windows::fs::OpenOptionsExt;
        use windows_sys::Win32::Storage::FileSystem::FILE_FLAG_OPEN_REPARSE_POINT;
        open_opts.custom_flags(FILE_FLAG_OPEN_REPARSE_POINT);
    }

    let mut file = match open_opts.open(&lock_path) {
        Ok(f) => f,
        #[cfg(unix)]
        Err(e) if e.raw_os_error() == Some(libc::ELOOP) => {
            return Err(IpcError::invalid_input(
                "Refusing to open symlinked workspace lock file",
                Some(&lock_path),
            ));
        }
        Err(e)
            if matches!(
                e.kind(),
                io::ErrorKind::PermissionDenied | io::ErrorKind::ReadOnlyFilesystem
            ) =>
        {
            return Ok(None);
        }
        Err(e) => return Err(IpcError::from_io(e, "open workspace lock", &lock_path)),
    };

    // Verify post-open before locking/truncating/writing so a symlink swap cannot be clobbered.
    let opened_meta = file
        .metadata()
        .map_err(|e| IpcError::from_io(e, "inspect opened workspace lock", &lock_path))?;
    if opened_meta.file_type().is_symlink() || !opened_meta.is_file() {
        return Err(IpcError::invalid_input(
            "Refusing to use symlinked or non-regular workspace lock file",
            Some(&lock_path),
        ));
    }
    let dir_meta = fs::symlink_metadata(&drift_dir)
        .map_err(|e| IpcError::from_io(e, "re-verify .driftmd directory", &drift_dir))?;
    if is_symlink_or_junction(&drift_dir, &dir_meta) || !dir_meta.is_dir() {
        return Err(IpcError::invalid_input(
            "Refusing to use symlinked .driftmd directory",
            Some(&drift_dir),
        ));
    }
    let path_meta = fs::symlink_metadata(&lock_path)
        .map_err(|e| IpcError::from_io(e, "re-verify workspace lock", &lock_path))?;
    if is_symlink_or_junction(&lock_path, &path_meta) || !path_meta.is_file() {
        return Err(IpcError::invalid_input(
            "Refusing to open symlinked workspace lock file",
            Some(&lock_path),
        ));
    }

    match file.try_lock() {
        Ok(()) => {
            let _ = file.set_len(0);
            let _ = file.seek(SeekFrom::Start(0));
            let _ = writeln!(file, "pid={}", std::process::id());
            let _ = file.flush();
            Ok(Some(HeldWorkspaceLock {
                canonical_root: canonical_root.to_path_buf(),
                _file: file,
            }))
        }
        Err(TryLockError::WouldBlock) => {
            let mut holder_info = String::new();
            let _ = file.seek(SeekFrom::Start(0));
            let _ = file.read_to_string(&mut holder_info);
            let detail = holder_info.trim();
            let message = if detail.is_empty() {
                format!(
                    "This folder is already open in another DriftMD window: {}",
                    canonical_root.display()
                )
            } else {
                format!(
                    "This folder is already open in another DriftMD window ({detail}): {}",
                    canonical_root.display()
                )
            };
            Err(IpcError::new(
                IpcErrorCode::WorkspaceLocked,
                message,
                Some(canonical_root),
                if detail.is_empty() {
                    None
                } else {
                    Some(detail.to_string())
                },
            ))
        }
        Err(TryLockError::Error(e))
            if matches!(
                e.kind(),
                io::ErrorKind::Unsupported | io::ErrorKind::PermissionDenied
            ) =>
        {
            Ok(None)
        }
        Err(TryLockError::Error(e)) => Err(IpcError::from_io(e, "lock workspace", &lock_path)),
    }
}

impl WorkspaceLockState {
    /// Transactionally acquires the lock for `root` and runs `op`.
    /// Only replaces any previously held lock if BOTH lock acquisition and `op` succeed;
    /// on failure, the previous workspace lock remains intact.
    pub fn acquire_then<T, F>(&self, root: &Path, op: F) -> Result<(WorkspaceLockOutcome, T), IpcError>
    where
        F: FnOnce() -> Result<T, IpcError>,
    {
        if !root.exists() || !root.is_dir() {
            return Err(IpcError::new(
                IpcErrorCode::NotFound,
                format!("Folder does not exist: {}", root.display()),
                Some(root),
                None,
            ));
        }

        let canonical_root = fs::canonicalize(root).unwrap_or_else(|_| root.to_path_buf());
        let mut guard = self
            .held
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());

        // Re-opening the same folder in the same process reuses our existing lock.
        if guard
            .as_ref()
            .is_some_and(|existing| existing.canonical_root == canonical_root)
        {
            let value = op()?;
            return Ok((WorkspaceLockOutcome::Acquired, value));
        }

        // Acquire the candidate lock FIRST without releasing the currently held workspace lock.
        let new_lock = try_acquire_folder_lock(&canonical_root)?;
        let value = op()?;

        // Commit: replace previous lock only after both lock acquisition and `op` succeed.
        let outcome = if new_lock.is_some() {
            WorkspaceLockOutcome::Acquired
        } else {
            WorkspaceLockOutcome::Unavailable
        };
        *guard = new_lock;
        Ok((outcome, value))
    }

    pub fn acquire(&self, root: &Path) -> Result<WorkspaceLockOutcome, IpcError> {
        self.acquire_then(root, || Ok(())).map(|(outcome, ())| outcome)
    }

    pub fn release(&self) {
        if let Ok(mut guard) = self.held.lock() {
            let _ = guard.take();
        }
    }
}
