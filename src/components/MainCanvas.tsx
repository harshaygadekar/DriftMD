import React from 'react';
import { Stack } from '@astryxdesign/core/Stack';
import { DriftCodeMirror } from '../editor/DriftCodeMirror';
import { useEditorStore } from '../store/editorStore';
import { useUiStore } from '../store/uiStore';
import { useWorkspaceStore } from '../store/workspaceStore';
import { SplitWatchView } from './SplitWatchView';

export const MainCanvas: React.FC = () => {
  const themeMode = useUiStore((s) => s.themeMode);
  const viewMode = useUiStore((s) => s.viewMode);

  const documentText = useEditorStore((s) => s.documentText);
  const setDocumentText = useEditorStore((s) => s.setDocumentText);
  const scheduleAutoSave = useWorkspaceStore((s) => s.scheduleAutoSave);

  if (viewMode === 'split') {
    return <SplitWatchView />;
  }

  const handleEditorChange = (next: string) => {
    setDocumentText(next);
    scheduleAutoSave(next);
  };

  // Flow & Raw Modes — unified live CodeMirror 6 engine synced to documentText + 500ms auto-save
  return (
    <main
      style={{
        flex: 1,
        minWidth: 0,
        minHeight: 0,
        height: '100%',
        overflowY: 'auto',
        overflowX: 'hidden',
        background: 'var(--surface-canvas)',
      }}
    >
      <Stack
        direction="vertical"
        style={{
          maxWidth: 720,
          width: '100%',
          minHeight: '100%',
          margin: '0 auto',
          padding: '44px 40px 140px',
        }}
      >
        <DriftCodeMirror
          mode={viewMode === 'raw' ? 'raw' : 'flow'}
          value={documentText}
          themeMode={themeMode}
          onChange={handleEditorChange}
        />
      </Stack>
    </main>
  );
};
