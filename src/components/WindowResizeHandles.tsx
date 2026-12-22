import React from 'react';
import { useUiStore } from '../store/uiStore';
import { startWindowResize, type ResizeDirection } from '../utils/tauriWindow';

interface EdgeHandle {
  direction: ResizeDirection;
  cursor: React.CSSProperties['cursor'];
  style: React.CSSProperties;
}

const EDGE = 5;
const CORNER = 9;

const HANDLES: readonly EdgeHandle[] = [
  {
    direction: 'North',
    cursor: 'n-resize',
    style: { top: 0, left: CORNER, right: CORNER, height: 4 },
  },
  {
    direction: 'South',
    cursor: 's-resize',
    style: { bottom: 0, left: CORNER, right: CORNER, height: EDGE },
  },
  {
    direction: 'West',
    cursor: 'w-resize',
    style: { left: 0, top: CORNER, bottom: CORNER, width: EDGE },
  },
  {
    direction: 'East',
    cursor: 'e-resize',
    style: { right: 0, top: CORNER, bottom: CORNER, width: EDGE },
  },
  {
    direction: 'NorthWest',
    cursor: 'nw-resize',
    style: { top: 0, left: 0, width: CORNER, height: CORNER },
  },
  {
    direction: 'NorthEast',
    cursor: 'ne-resize',
    style: { top: 0, right: 0, width: CORNER, height: CORNER },
  },
  {
    direction: 'SouthWest',
    cursor: 'sw-resize',
    style: { bottom: 0, left: 0, width: CORNER, height: CORNER },
  },
  {
    direction: 'SouthEast',
    cursor: 'se-resize',
    style: { bottom: 0, right: 0, width: CORNER, height: CORNER },
  },
];

/**
 * Invisible 5px edge and 9px corner resize handles for frameless Windows 11 Tauri v2 windows,
 * ensuring reliable resize dragging even when WebView2 intercepts native border hit-testing.
 * Automatically disabled while the window is maximized.
 */
export const WindowResizeHandles: React.FC = () => {
  const isWindowMaximized = useUiStore((s) => s.isWindowMaximized);

  if (isWindowMaximized) {
    return null;
  }

  return (
    <>
      {HANDLES.map((handle) => (
        <span
          key={handle.direction}
          aria-hidden="true"
          onMouseDown={(e) => {
            if (e.button !== 0) return;
            e.preventDefault();
            void startWindowResize(handle.direction);
          }}
          style={{
            position: 'fixed',
            zIndex: 'var(--z-resize)',
            cursor: handle.cursor,
            userSelect: 'none',
            WebkitUserSelect: 'none',
            ...handle.style,
          }}
        />
      ))}
    </>
  );
};
