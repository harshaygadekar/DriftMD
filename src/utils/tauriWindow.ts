import type { Window as TauriWindow } from '@tauri-apps/api/window';

export type ResizeDirection = Parameters<TauriWindow['startResizeDragging']>[0];

let cachedWindowPromise: Promise<TauriWindow | null> | null = null;

/**
 * Safely resolves the current Tauri v2 window handle.
 * Returns null when running in a plain browser preview outside Tauri.
 */
export function getTauriWindow(): Promise<TauriWindow | null> {
  if (typeof window === 'undefined' || !('__TAURI_INTERNALS__' in window)) {
    return Promise.resolve(null);
  }
  if (!cachedWindowPromise) {
    cachedWindowPromise = import('@tauri-apps/api/window')
      .then((mod) => mod.getCurrentWindow())
      .catch(() => null);
  }
  return cachedWindowPromise;
}

export async function startWindowDrag(): Promise<void> {
  const win = await getTauriWindow();
  if (!win) return;
  try {
    await win.startDragging();
  } catch {
    // Ignore when dragging is cancelled or unsupported in environment.
  }
}

export async function startWindowResize(direction: ResizeDirection): Promise<void> {
  const win = await getTauriWindow();
  if (!win) return;
  try {
    await win.startResizeDragging(direction);
  } catch {
    // Ignore when resizing is cancelled or unsupported in environment.
  }
}

export async function minimizeWindow(): Promise<void> {
  const win = await getTauriWindow();
  if (!win) return;
  try {
    await win.minimize();
  } catch {
    // Ignore outside Tauri runtime.
  }
}

export async function toggleMaximizeWindow(): Promise<boolean | null> {
  const win = await getTauriWindow();
  if (!win) return null;
  try {
    await win.toggleMaximize();
    return await win.isMaximized();
  } catch {
    return null;
  }
}

export async function closeWindow(): Promise<void> {
  const win = await getTauriWindow();
  if (!win) return;
  try {
    await win.close();
  } catch {
    // Ignore outside Tauri runtime.
  }
}

export async function subscribeWindowMaximized(
  onChange: (isMaximized: boolean) => void,
): Promise<() => void> {
  const win = await getTauriWindow();
  if (!win) return () => {};

  try {
    onChange(await win.isMaximized());
    const unlisten = await win.onResized(async () => {
      try {
        onChange(await win.isMaximized());
      } catch {
        // Ignore transient resize query errors.
      }
    });
    return unlisten;
  } catch {
    return () => {};
  }
}
