import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Code2,
  FileText,
  FolderOpen,
  Layers,
  Lock,
  Moon,
  PanelLeft,
  RotateCcw,
  Search,
  Settings,
  Sparkles,
  SplitSquareHorizontal,
  Sun,
  Wand2,
} from 'lucide-react';
import { Dialog } from '@astryxdesign/core/Dialog';
import { Stack } from '@astryxdesign/core/Stack';
import { useEditorStore } from '../store/editorStore';
import { useUiStore } from '../store/uiStore';
import { useWorkspaceStore } from '../store/workspaceStore';

interface PaletteItem {
  id: string;
  group: 'Files' | 'View Modes' | 'Actions';
  label: string;
  hint?: string;
  icon: React.ReactNode;
  run: () => void;
}

function fuzzyMatch(text: string, query: string): boolean {
  const hay = text.toLowerCase();
  const needle = query.toLowerCase();
  if (hay.includes(needle)) return true;
  let qi = 0;
  for (let i = 0; i < hay.length && qi < needle.length; i++) {
    if (hay[i] === needle[qi]) qi++;
  }
  return qi === needle.length;
}

export const CommandPalette: React.FC = () => {
  const commandPaletteOpen = useUiStore((s) => s.commandPaletteOpen);
  const setCommandPaletteOpen = useUiStore((s) => s.setCommandPaletteOpen);
  const setViewMode = useUiStore((s) => s.setViewMode);
  const themeMode = useUiStore((s) => s.themeMode);
  const toggleTheme = useUiStore((s) => s.toggleTheme);
  const setSettingsOpen = useUiStore((s) => s.setSettingsOpen);
  const toggleSidebar = useUiStore((s) => s.toggleSidebar);
  const resetSidebarWidth = useUiStore((s) => s.resetSidebarWidth);
  const resetSplitRatio = useUiStore((s) => s.resetSplitRatio);

  const pauseLocked = useEditorStore((s) => s.pauseLocked);
  const togglePauseLocked = useEditorStore((s) => s.togglePauseLocked);
  const triggerForceConvert = useEditorStore((s) => s.triggerForceConvert);
  const triggerAiPolish = useEditorStore((s) => s.triggerAiPolish);
  const triggerFormatDocument = useEditorStore((s) => s.triggerFormatDocument);

  const files = useWorkspaceStore((s) => s.files);
  const selectFile = useWorkspaceStore((s) => s.selectFile);
  const openFolderDialog = useWorkspaceStore((s) => s.openFolderDialog);

  const [query, setQuery] = useState('');
  const [selectedIndex, setSelectedIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const itemRefs = useRef<Map<number, HTMLButtonElement>>(new Map());

  const items = useMemo<PaletteItem[]>(() => {
    const fileItems: PaletteItem[] = files.map((file) => ({
      id: `file-${file.id}`,
      group: 'Files',
      label: file.name,
      hint: file.linkedSource ? `Linked · ${file.linkedSource}` : undefined,
      icon: <FileText size={14} strokeWidth={1.65} />,
      run: () => void selectFile(file.id),
    }));

    const modeItems: PaletteItem[] = [
      {
        id: 'mode-flow',
        group: 'View Modes',
        label: 'Switch to Flow Mode',
        hint: 'Ctrl+1',
        icon: <Layers size={14} strokeWidth={1.65} />,
        run: () => setViewMode('flow', window.innerWidth),
      },
      {
        id: 'mode-split',
        group: 'View Modes',
        label: 'Switch to Split Mode',
        hint: 'Ctrl+2',
        icon: <SplitSquareHorizontal size={14} strokeWidth={1.65} />,
        run: () => setViewMode('split', window.innerWidth),
      },
      {
        id: 'mode-raw',
        group: 'View Modes',
        label: 'Switch to Raw Mode',
        hint: 'Ctrl+3',
        icon: <Code2 size={14} strokeWidth={1.65} />,
        run: () => setViewMode('raw', window.innerWidth),
      },
    ];

    const actionItems: PaletteItem[] = [
      {
        id: 'action-open-folder',
        group: 'Actions',
        label: 'Open Workspace Folder…',
        hint: 'Ctrl+O',
        icon: <FolderOpen size={14} strokeWidth={1.65} />,
        run: () => void openFolderDialog(),
      },
      {
        id: 'action-format-doc',
        group: 'Actions',
        label: 'Format Entire Document',
        icon: <Wand2 size={14} strokeWidth={1.65} />,
        run: () => void triggerFormatDocument(),
      },
      {
        id: 'action-force-convert',
        group: 'Actions',
        label: 'Format Active Block Now',
        hint: 'Ctrl+Shift+Enter',
        icon: <Sparkles size={14} strokeWidth={1.65} />,
        run: triggerForceConvert,
      },
      {
        id: 'action-ai-polish',
        group: 'Actions',
        label: 'Preview heading with Local AI (Ollama)',
        hint: 'Ctrl+Shift+A',
        icon: <Sparkles size={14} strokeWidth={1.65} />,
        run: triggerAiPolish,
      },
      {
        id: 'action-toggle-sidebar',
        group: 'Actions',
        label: 'Toggle Sidebar',
        hint: 'Ctrl+B',
        icon: <PanelLeft size={14} strokeWidth={1.65} />,
        run: toggleSidebar,
      },
      {
        id: 'action-theme',
        group: 'Actions',
        label:
          themeMode === 'dark'
            ? 'Theme: Warm Stone Paper (Light)'
            : 'Theme: Dark Stone',
        icon:
          themeMode === 'dark' ? (
            <Sun size={14} strokeWidth={1.65} />
          ) : (
            <Moon size={14} strokeWidth={1.65} />
          ),
        run: toggleTheme,
      },
      {
        id: 'action-pause',
        group: 'Actions',
        label: pauseLocked ? 'Resume Auto-Format' : 'Pause Lock Auto-Format',
        hint: 'Ctrl+Shift+P',
        icon: <Lock size={14} strokeWidth={1.65} />,
        run: togglePauseLocked,
      },
      {
        id: 'action-settings',
        group: 'Actions',
        label: 'Open Settings',
        hint: 'Ctrl+,',
        icon: <Settings size={14} strokeWidth={1.65} />,
        run: () => setSettingsOpen(true),
      },
      {
        id: 'action-reset-layout',
        group: 'Actions',
        label: 'Reset Sidebar & Split Sizes',
        icon: <RotateCcw size={14} strokeWidth={1.65} />,
        run: () => {
          resetSidebarWidth();
          resetSplitRatio();
        },
      },
    ];

    return [...fileItems, ...modeItems, ...actionItems];
  }, [
    files,
    openFolderDialog,
    pauseLocked,
    resetSidebarWidth,
    resetSplitRatio,
    selectFile,
    setSettingsOpen,
    setViewMode,
    themeMode,
    togglePauseLocked,
    toggleSidebar,
    toggleTheme,
    triggerAiPolish,
    triggerForceConvert,
    triggerFormatDocument,
  ]);

  const filtered = useMemo(() => {
    const trimmed = query.trim();
    if (!trimmed) return items;
    return items.filter(
      (item) =>
        fuzzyMatch(item.label, trimmed) ||
        fuzzyMatch(item.group, trimmed) ||
        (item.hint ? fuzzyMatch(item.hint, trimmed) : false),
    );
  }, [items, query]);

  useEffect(() => {
    if (commandPaletteOpen) {
      setQuery('');
      setSelectedIndex(0);
      window.requestAnimationFrame(() => inputRef.current?.focus());
    }
  }, [commandPaletteOpen]);

  useEffect(() => {
    if (selectedIndex >= filtered.length) {
      setSelectedIndex(0);
    }
  }, [filtered.length, selectedIndex]);

  useEffect(() => {
    if (!commandPaletteOpen) return;
    const selectedEl = itemRefs.current.get(selectedIndex);
    selectedEl?.scrollIntoView({ block: 'nearest' });
  }, [commandPaletteOpen, selectedIndex, filtered.length]);

  const runItem = (item: PaletteItem) => {
    item.run();
    setCommandPaletteOpen(false);
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (filtered.length > 0) {
        setSelectedIndex((idx) => (idx + 1) % filtered.length);
      }
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (filtered.length > 0) {
        setSelectedIndex((idx) => (idx - 1 + filtered.length) % filtered.length);
      }
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const target = filtered[selectedIndex];
      if (target) runItem(target);
    }
  };

  const grouped: ReadonlyArray<['Files' | 'View Modes' | 'Actions', PaletteItem[]]> = [
    ['Files', filtered.filter((i) => i.group === 'Files')],
    ['View Modes', filtered.filter((i) => i.group === 'View Modes')],
    ['Actions', filtered.filter((i) => i.group === 'Actions')],
  ];

  let flatCounter = 0;

  return (
    <Dialog
      isOpen={commandPaletteOpen}
      onOpenChange={setCommandPaletteOpen}
      aria-label="Command palette"
      className="drift-command-palette-dialog"
      width={520}
      padding={0}
      style={{ top: '16vh', bottom: 'auto' }}
      purpose="info"
    >
      <section
        aria-label="Command palette"
        onKeyDown={handleKeyDown}
        style={{
          background: 'var(--surface-popover)',
          color: 'var(--text-primary)',
          display: 'flex',
          flexDirection: 'column',
          minHeight: 0,
        }}
      >
        <Stack
          direction="horizontal"
          vAlign="center"
          gap={2}
          paddingInline={3}
          className="drift-palette-search"
          style={{
            height: 44,
            minHeight: 44,
            borderBottom: '1px solid var(--border-subtle)',
            flexShrink: 0,
          }}
        >
          <Search
            size={15}
            strokeWidth={1.75}
            style={{ color: 'var(--text-tertiary)', flexShrink: 0 }}
          />
          <input
            ref={inputRef}
            data-autofocus
            type="text"
            className="drift-bare-input"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setSelectedIndex(0);
            }}
            placeholder="Jump to file, switch mode, or run action…"
            aria-label="Search commands"
            style={{
              flex: 1,
              minWidth: 0,
              border: 'none',
              outline: 'none',
              background: 'transparent',
              color: 'var(--text-primary)',
              fontFamily: 'var(--font-sans)',
              fontSize: 13.5,
            }}
          />
          <span
            className="drift-mono"
            style={{
              fontSize: 10.5,
              color: 'var(--text-tertiary)',
              padding: '2px 6px',
              borderRadius: 4,
              border: '1px solid var(--border-subtle)',
              background: 'var(--surface-hover)',
              flexShrink: 0,
            }}
          >
            Esc
          </span>
        </Stack>

        <nav
          aria-label="Command results"
          role="listbox"
          style={{
            maxHeight: 340,
            minHeight: 0,
            overflowY: 'auto',
            overflowX: 'hidden',
            padding: 8,
            display: 'flex',
            flexDirection: 'column',
            gap: 8,
          }}
        >
          {filtered.length === 0 ? (
            <p
              style={{
                margin: 0,
                padding: '18px 12px',
                fontSize: 12.5,
                color: 'var(--text-tertiary)',
                textAlign: 'center',
              }}
            >
              No matching commands
            </p>
          ) : (
            grouped.map(([groupName, groupItems]) => {
              if (groupItems.length === 0) return null;
              return (
                <section
                  key={groupName}
                  role="group"
                  aria-label={groupName}
                  style={{ display: 'flex', flexDirection: 'column', gap: 2 }}
                >
                  <span
                    style={{
                      fontSize: 11,
                      fontWeight: 500,
                      color: 'var(--text-tertiary)',
                      padding: '4px 10px 2px',
                      letterSpacing: '0.02em',
                    }}
                  >
                    {groupName}
                  </span>
                  {groupItems.map((item) => {
                    const currentIndex = flatCounter++;
                    const isSelected = currentIndex === selectedIndex;
                    return (
                      <button
                        key={item.id}
                        ref={(el) => {
                          if (el) {
                            itemRefs.current.set(currentIndex, el);
                          } else {
                            itemRefs.current.delete(currentIndex);
                          }
                        }}
                        type="button"
                        role="option"
                        aria-selected={isSelected}
                        onMouseEnter={() => setSelectedIndex(currentIndex)}
                        onClick={() => runItem(item)}
                        style={{
                          width: '100%',
                          height: 34,
                          minHeight: 34,
                          padding: '0 10px',
                          borderRadius: 6,
                          border: 'none',
                          background: isSelected
                            ? 'var(--surface-active-item)'
                            : 'transparent',
                          color: isSelected
                            ? 'var(--text-primary)'
                            : 'var(--text-secondary)',
                          fontFamily: 'var(--font-sans)',
                          fontSize: 13,
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          gap: 10,
                          cursor: 'pointer',
                          textAlign: 'left',
                          transition:
                            'background-color 100ms var(--ease-calm), color 100ms var(--ease-calm)',
                        }}
                      >
                        <Stack direction="horizontal" vAlign="center" gap={2} style={{ minWidth: 0 }}>
                          <span
                            style={{
                              display: 'inline-flex',
                              flexShrink: 0,
                              color: isSelected
                                ? 'var(--accent-sage)'
                                : 'var(--text-tertiary)',
                            }}
                          >
                            {item.icon}
                          </span>
                          <span
                            style={{
                              overflow: 'hidden',
                              textOverflow: 'ellipsis',
                              whiteSpace: 'nowrap',
                            }}
                          >
                            {item.label}
                          </span>
                        </Stack>
                        {item.hint ? (
                          <span
                            className="drift-mono"
                            style={{
                              fontSize: 10.5,
                              color: 'var(--text-tertiary)',
                              padding: '1px 5px',
                              borderRadius: 4,
                              background: 'var(--surface-hover)',
                              border: '1px solid var(--border-subtle)',
                              flexShrink: 0,
                            }}
                          >
                            {item.hint}
                          </span>
                        ) : null}
                      </button>
                    );
                  })}
                </section>
              );
            })
          )}
        </nav>
      </section>
    </Dialog>
  );
};
