import { Dialog, DialogHeader } from '@astryxdesign/core/Dialog';
import { Layout, LayoutContent, LayoutFooter } from '@astryxdesign/core/Layout';
import { Button } from '@astryxdesign/core/Button';
import { Stack } from '@astryxdesign/core/Stack';
import { Text } from '@astryxdesign/core/Text';
import { useHeadingPreview } from '../utils/headingPreview';

export function HeadingPreview() {
  const preview = useHeadingPreview();
  if (!preview) return null;
  const dismiss = (open: boolean) => {
    if (!open) preview.finish(false);
  };
  return (
    <Dialog isOpen onOpenChange={dismiss} padding={0} width="min(28rem, 92vw)">
      <Layout
        header={
          <Stack paddingInline={5} paddingBlockStart={5} width="100%">
            <DialogHeader title="Heading preview" onOpenChange={dismiss} />
          </Stack>
        }
        content={
          <LayoutContent padding={5}>
            <Stack gap={4} width="100%" style={{ overflowWrap: 'anywhere' }}>
              <Stack gap={1}>
                <Text type="supporting" color="secondary">Original</Text>
                <Text>{preview.title}</Text>
              </Stack>
              <Stack gap={1}>
                <Text type="supporting" color="secondary">Local AI · Heading 2</Text>
                <Text size="xl" weight="semibold">## {preview.title}</Text>
              </Stack>
            </Stack>
          </LayoutContent>
        }
        footer={
          <LayoutFooter hasDivider padding={3}>
            <Stack direction="horizontal" hAlign="end" gap={2} width="100%">
              <Button size="sm" label="Keep original" onClick={() => preview.finish(false)} />
              <Button size="sm" variant="primary" label="Apply heading" onClick={() => preview.finish(true)} />
            </Stack>
          </LayoutFooter>
        }
      />
    </Dialog>
  );
}
