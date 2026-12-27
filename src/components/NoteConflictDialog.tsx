import React from 'react';
import { Banner } from '@astryxdesign/core/Banner';
import { Button } from '@astryxdesign/core/Button';
import { Dialog, DialogHeader } from '@astryxdesign/core/Dialog';
import { Layout, LayoutContent, LayoutFooter } from '@astryxdesign/core/Layout';
import { Stack } from '@astryxdesign/core/Stack';
import { Text } from '@astryxdesign/core/Text';
import { useWorkspaceStore } from '../store/workspaceStore';
import { normalizeToLf } from '../utils/lineEndings';

const PREVIEW_MAX_CHARS = 1200;

function formatPreview(text: string): string {
  const normalized = normalizeToLf(text);
  if (normalized.length <= PREVIEW_MAX_CHARS) return normalized;
  return `${normalized.slice(0, PREVIEW_MAX_CHARS)}\n… (${normalized.length - PREVIEW_MAX_CHARS} more characters)`;
}

export const NoteConflictDialog: React.FC = () => {
  const conflict = useWorkspaceStore((s) => s.noteConflict);
  const isResolving = useWorkspaceStore((s) => s.isResolvingConflict);
  const errorMessage = useWorkspaceStore((s) => s.errorMessage);
  const clearError = useWorkspaceStore((s) => s.clearError);
  const resolveReload = useWorkspaceStore((s) => s.resolveConflictReload);
  const resolveSaveCopy = useWorkspaceStore((s) => s.resolveConflictSaveCopy);
  const resolveOverwrite = useWorkspaceStore((s) => s.resolveConflictOverwrite);
  const resolveDiscardDeleted = useWorkspaceStore((s) => s.resolveConflictDiscardDeleted);

  if (!conflict) return null;

  const isDeleted = conflict.reason === 'deleted';
  const canReload = !isDeleted && conflict.diskContent !== null;
  const title = isDeleted ? 'File deleted on disk' : 'File changed on disk';
  const summary = isDeleted
    ? `${conflict.fileName} was removed outside DriftMD. Choose whether to recreate it, save a copy, or discard this note.`
    : `${conflict.fileName} changed outside DriftMD while you had unsaved edits. Autosave is paused so neither version is lost.`;

  return (
    <Dialog
      isOpen
      onOpenChange={() => {
        // Explicit resolution required so neither local nor disk edits can be silently discarded.
      }}
      purpose="required"
      padding={0}
      width="min(42rem, 94vw)"
    >
      <Layout
        header={
          <Stack paddingInline={5} paddingBlockStart={5} paddingBlockEnd={2} width="100%">
            <DialogHeader title={title} subtitle={conflict.fileName} hasDivider />
          </Stack>
        }
        content={
          <LayoutContent padding={5}>
            <Stack direction="vertical" gap={4} width="100%">
              <Text type="supporting" color="secondary">
                {summary}
              </Text>

              {conflict.staleNotice ? (
                <Banner
                  status="warning"
                  title="File updated again on disk"
                  description={conflict.staleNotice}
                  container="card"
                />
              ) : null}

              {conflict.diskError ? (
                <Banner
                  status="error"
                  title="Disk version could not be read as UTF-8"
                  description={conflict.diskError}
                  container="card"
                />
              ) : null}

              {errorMessage ? (
                <Banner
                  status="error"
                  title="Conflict resolution failed"
                  description={errorMessage}
                  container="card"
                  isDismissable
                  dismissLabel="Dismiss error"
                  onDismiss={clearError}
                />
              ) : null}

              <Stack direction="vertical" gap={3} width="100%">
                <section aria-label="Your unsaved edits" style={{ width: '100%' }}>
                  <Stack direction="vertical" gap={1.5} width="100%">
                    <Text type="label" weight="medium">
                      Your unsaved edits
                    </Text>
                    <pre
                      className="drift-mono"
                      style={{
                        margin: 0,
                        padding: 'var(--spacing-3)',
                        maxHeight: '10rem',
                        overflow: 'auto',
                        whiteSpace: 'pre-wrap',
                        overflowWrap: 'anywhere',
                        fontSize: '0.78rem',
                        lineHeight: 1.5,
                        borderRadius: 'var(--radius-md)',
                        background: 'var(--surface-raw-block)',
                        border: '1px solid var(--border-subtle)',
                        color: 'var(--text-primary)',
                      }}
                    >
                      {formatPreview(conflict.localContent) || '(empty note)'}
                    </pre>
                  </Stack>
                </section>

                {!isDeleted && conflict.diskContent !== null ? (
                  <section aria-label="Version on disk" style={{ width: '100%' }}>
                    <Stack direction="vertical" gap={1.5} width="100%">
                      <Text type="label" weight="medium">
                        Version on disk
                      </Text>
                      <pre
                        className="drift-mono"
                        style={{
                          margin: 0,
                          padding: 'var(--spacing-3)',
                          maxHeight: '10rem',
                          overflow: 'auto',
                          whiteSpace: 'pre-wrap',
                          overflowWrap: 'anywhere',
                          fontSize: '0.78rem',
                          lineHeight: 1.5,
                          borderRadius: 'var(--radius-md)',
                          background: 'var(--surface-raw-block)',
                          border: '1px solid var(--border-subtle)',
                          color: 'var(--text-primary)',
                        }}
                      >
                        {formatPreview(conflict.diskContent) || '(empty file)'}
                      </pre>
                    </Stack>
                  </section>
                ) : null}
              </Stack>
            </Stack>
          </LayoutContent>
        }
        footer={
          <LayoutFooter hasDivider padding={3}>
            <Stack direction="horizontal" hAlign="end" vAlign="center" gap={2} width="100%">
              {isDeleted ? (
                <>
                  <Button
                    label="Discard & close"
                    variant="secondary"
                    size="sm"
                    isDisabled={isResolving}
                    onClick={() => void resolveDiscardDeleted()}
                  />
                  <Button
                    label="Save a copy"
                    variant="secondary"
                    size="sm"
                    isDisabled={isResolving}
                    onClick={() => void resolveSaveCopy()}
                  />
                  <Button
                    label="Save & recreate"
                    variant="primary"
                    size="sm"
                    isLoading={isResolving}
                    onClick={() => void resolveOverwrite()}
                  />
                </>
              ) : (
                <>
                  <Button
                    label="Reload from disk"
                    variant="secondary"
                    size="sm"
                    isDisabled={isResolving || !canReload}
                    onClick={() => void resolveReload()}
                  />
                  <Button
                    label="Save a copy"
                    variant="primary"
                    size="sm"
                    isDisabled={isResolving}
                    onClick={() => void resolveSaveCopy()}
                  />
                  <Button
                    label="Overwrite disk"
                    variant="destructive"
                    size="sm"
                    isLoading={isResolving}
                    onClick={() => void resolveOverwrite()}
                  />
                </>
              )}
            </Stack>
          </LayoutFooter>
        }
      />
    </Dialog>
  );
};
