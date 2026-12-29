/** どのページにもある、見出しと、その右の操作。 */
import { Heading, Muted, Stack } from '@najimu/ui/preact';
import type { ComponentChildren } from 'preact';

export function Head({
  title,
  lead,
  children,
}: {
  title: string;
  lead?: string;
  children?: ComponentChildren;
}) {
  return (
    <Stack row gap="l" align="between">
      <Stack gap="s">
        <Heading level={1}>{title}</Heading>
        {lead === undefined ? null : <Muted>{lead}</Muted>}
      </Stack>
      {children}
    </Stack>
  );
}
