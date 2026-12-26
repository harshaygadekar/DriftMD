import { canPromoteTitle } from '../editor/markdownWidgets';
import { create } from 'zustand';
import type { ConvertBlockResponse } from '../types/ipc';

interface Preview {
  title: string;
  finish: (accepted: boolean) => void;
}

export const useHeadingPreview = create<Preview | null>(() => null);

export async function reviewHeading(
  source: string,
  result: ConvertBlockResponse,
  documentText = source,
  from = 0,
): Promise<ConvertBlockResponse> {
  if (!result.suggestHeading || result.changed) return result;
  const title = source.split(/\r?\n/, 1)[0];
  if (!canPromoteTitle(documentText, from, title)) return result;
  if (useHeadingPreview.getState()) return result;
  const accepted = await new Promise<boolean>(resolve => {
    useHeadingPreview.setState({
      title,
      finish: (decision) => {
        useHeadingPreview.setState(null, true);
        resolve(decision);
      },
    });
  });
  return accepted
    ? { ...result, markdown: '## ' + source, changed: true }
    : result;
}
