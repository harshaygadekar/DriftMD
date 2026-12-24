import { Button } from '@astryxdesign/core/Button';
import { Stack } from '@astryxdesign/core/Stack';
import { Text } from '@astryxdesign/core/Text';
import { isolateHistory, redo, undo } from '@codemirror/commands';
import type { EditorView } from '@codemirror/view';
import {
  Bold, CheckCheck, ClipboardList, Code, Feather, Heading2, Italic,
  List, ListChecks, Quote, Redo2, SquareCheck, Undo2, Users,
} from 'lucide-react';
import type { EditorHandle } from '../editor/DriftCodeMirror';
import { useEditorStore } from '../store/editorStore';
import { useWorkspaceStore } from '../store/workspaceStore';

function insert(view: EditorView, from: number, to: number, text: string, anchor: number, head = anchor) {
  view.dispatch({
    changes: { from, to, insert: text },
    selection: { anchor, head },
    annotations: isolateHistory.of('full'),
    scrollIntoView: true,
    userEvent: 'input',
  });
}

function wrap(marker: string) {
  return (view: EditorView) => {
    const { from, to } = view.state.selection.main;
    const doc = view.state.doc;
    const text = doc.sliceString(from, to);
    if (marker === '`' && text.includes('\n')) {
      useEditorStore.getState().showStatusNote('Select a single line for inline code');
      return;
    }
    if (marker === '`' && text.includes('`')) {
      const longest = Math.max(...Array.from(text.matchAll(/`+/g), ([run]) => run.length));
      const delimiter = '`'.repeat(longest + 1);
      const start = from + delimiter.length + 1;
      insert(view, from, to, delimiter + ' ' + text + ' ' + delimiter, start, start + text.length);
      return;
    }
    const size = marker.length;
    if (from >= size && doc.sliceString(from - size, from) === marker &&
        doc.sliceString(to, to + size) === marker) {
      insert(view, from - size, to + size, text, from - size, to - size);
    } else {
      insert(view, from, to, marker + text + marker, from + size, to + size);
    }
  };
}

function prefix(marker: string) {
  return (view: EditorView) => {
    const { from, to } = view.state.selection.main;
    const doc = view.state.doc;
    const start = doc.lineAt(from).from;
    const end = doc.lineAt(to > from && doc.lineAt(to).from === to ? to - 1 : to).to;
    const lines = doc.sliceString(start, end).split('\n');
    const remove = lines.every((line) => line.startsWith(marker));
    const text = lines.map((line) => remove ? line.slice(marker.length) : marker + line).join('\n');
    insert(view, start, end, text, from === to ? start + text.length : start, start + text.length);
  };
}

const groups = [
  [['Undo edit', Undo2, undo], ['Redo edit', Redo2, redo]],
  [['Heading', Heading2, prefix('## ')], ['Bold', Bold, wrap('**')],
   ['Italic', Italic, wrap('_')], ['Inline code', Code, wrap('`')]],
  [['Bullet list', List, prefix('- ')], ['Task list', SquareCheck, prefix('- [ ] ')],
   ['Quote', Quote, prefix('> ')]],
] as const;

export function WritingTools({ editorRef }: EditorHandle) {
  const demo = useWorkspaceStore((s) => s.isDemoWorkspace);
  const status = useWorkspaceStore((s) => s.saveStatus);
  return (
    <Stack className="drift-writing-tools" direction="horizontal" hAlign="between"
      vAlign="center" paddingInline={4} paddingBlock={2} gap={3}>
      <Stack direction="horizontal" gap={2} role="group" aria-label="Markdown tools">
        {groups.map((group) => (
          <Stack key={group[0][0]} direction="horizontal" gap={0.5}>
            {group.map(([label, Icon, action]) => (
              <button key={label} type="button" title={label} aria-label={label}
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => {
                  const view = editorRef.current;
                  if (!view) return;
                  if (action(view) === false) {
                    useEditorStore.getState().showStatusNote(action === undo ? 'Nothing to undo' : 'Nothing to redo');
                  }
                  view.focus();
                }}>
                <Icon size={16} strokeWidth={1.8} />
              </button>
            ))}
          </Stack>
        ))}
      </Stack>
      <Stack direction="horizontal" vAlign="center" gap={1.5}>
        {demo ? <Feather size={14} /> : status === 'saved' && <CheckCheck size={14} />}
        <Text type="supporting">
          {demo ? 'Temporary note' : status === 'saved' ? 'Saved locally' :
            status === 'saving' ? 'Saving…' : 'Unsaved edits'}
        </Text>
      </Stack>
    </Stack>
  );
}

const starters = [
  ['Meeting', Users, '## Agenda\n\n- Topic\n\n## Decisions\n\n- Decision\n\n## Next steps\n\n- [ ] Action'],
  ['Checklist', ListChecks, '- [ ] First task\n- [ ] Second task'],
  ['Project', ClipboardList, '## Goal\n\nDescribe the outcome\n\n## Milestones\n\n- [ ] First milestone\n\n## Notes\n\n'],
] as const;

export function Starters({ editorRef }: EditorHandle) {
  return (
    <Stack className="drift-starters" gap={4} paddingBlock={4}>
      <Button label="Start writing" icon={<Feather size={16} />} variant="ghost"
        onClick={() => {
          const view = editorRef.current;
          if (!view) return;
          const end = view.state.doc.length;
          if (end && !view.state.doc.toString().endsWith('\n\n')) {
            insert(view, end, end, '\n\n', end + 2);
          } else view.dispatch({ selection: { anchor: end } });
          view.focus();
        }} />
      <Text type="supporting">Or start with a layout</Text>
      <Stack direction="horizontal" gap={2}>
        {starters.map(([label, Icon, template]) => (
          <Button key={label} size="lg" label={label} icon={<Icon size={21} />} variant="secondary"
            onClick={() => {
              const view = editorRef.current;
              if (!view) return;
              const doc = view.state.doc;
              const title = doc.toString().trimEnd();
              const text = (title ? '\n\n' : '') + template;
              insert(view, title.length, doc.length, text, title.length + text.length);
              view.focus();
            }} />
        ))}
      </Stack>
    </Stack>
  );
}
