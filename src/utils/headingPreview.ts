import { canPromoteTitle } from '../editor/markdownWidgets';
import { confirm } from '@tauri-apps/plugin-dialog';
import type { ConvertBlockResponse } from '../types/ipc';

export async function reviewHeading(
  source: string,
  result: ConvertBlockResponse,
  documentText = source,
  from = 0,
): Promise<ConvertBlockResponse> {
  if (!result.suggestHeading || result.changed) return result;
  const title = source.split(/\r?\n/, 1)[0];
  if (!canPromoteTitle(documentText, from, title)) return result;
  const accepted = await confirm(`Before: ${title}\nAfter: ## ${title}`, {
    title: 'Local AI · Make this a heading?',
    okLabel: 'Apply heading',
    cancelLabel: 'Keep original',
  });
  return accepted
    ? { ...result, markdown: '## ' + source, changed: true }
    : result;
}
