import { useEffect, useState } from 'react';
import { EditorView } from '@codemirror/view';
import { ChevronDown, ChevronRight, ListTree } from 'lucide-react';
import { Stack } from '@astryxdesign/core/Stack';
import { Text } from '@astryxdesign/core/Text';
import type { EditorHandle } from '../editor/DriftCodeMirror';
import { documentOutline } from '../editor/markdownWidgets';
import { useEditorStore } from '../store/editorStore';

export function Outline({ editorRef }: EditorHandle) {
  const [expanded, setExpanded] = useState(true);
  const text = useEditorStore((state) => state.documentText);
  const [entries, setEntries] = useState<ReturnType<typeof documentOutline>>([]);

  useEffect(() => {
    if (!expanded) return;
    const timer = window.setTimeout(() => setEntries(documentOutline(text)), 350);
    return () => window.clearTimeout(timer);
  }, [text, expanded]);

  function jump(line: number) {
    const view = editorRef.current;
    if (!view) {
      const heading = document.querySelector<HTMLElement>(
        `.drift-comparison [data-heading-line="${line}"]`,
      );
      if (heading) {
        heading.tabIndex = -1;
        heading.focus({ preventScroll: true });
        heading.scrollIntoView({ block: 'start' });
      }
      return;
    }
    if (line > view.state.doc.lines) return;
    const anchor = view.state.doc.line(line).from;
    view.dispatch({ selection: { anchor }, effects: EditorView.scrollIntoView(anchor, { y: 'center' }) });
    view.focus();
  }

  return (
    <Stack className="drift-outline" padding={2}>
      <button className="drift-outline-toggle" aria-expanded={expanded}
        onClick={() => setExpanded(!expanded)}>
        <ListTree size={15} />
        <strong className="drift-section-label">Outline</strong>
        {expanded ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
      </button>
      {expanded && (
        <nav aria-label="Document outline">
          {!entries.length && <Text type="supporting">Use # headings to add sections.</Text>}
          {entries.map(({ level, line, title }) => (
            <button key={line} title={title} onClick={() => jump(line)}
              style={{ paddingInlineStart: `${level * 0.45}rem` }}>
              <small>H{level}</small>
              <bdi>{title}</bdi>
            </button>
          ))}
        </nav>
      )}
    </Stack>
  );
}
