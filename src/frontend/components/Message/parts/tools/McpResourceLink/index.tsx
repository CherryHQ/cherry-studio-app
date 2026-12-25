import { Button, Typography } from '@cherrystudio/ui/components';
import { useState } from 'react';

import { useMcpAppConversation } from '@/frontend/components/McpApp';
import { McpResourcePreview } from '@/frontend/components/McpContent';
import type { McpResourceReference, McpResultSource } from '@/shared/contracts/mcpContent';
import { FILE_ENTRY_URL_PREFIX } from '@/shared/data/types/file';

/** User-opened resource previews use the original MCP authority, including for HTTPS URIs. */
export function McpResourceLink({
  source,
  uri,
  label,
}: {
  source: McpResultSource;
  uri: string;
  label: string;
}) {
  const conversation = useMcpAppConversation();
  const [resource, setResource] = useState<McpResourceReference>();
  // Imported local artifacts already have their own file cards; never send their refs to a server.
  if (!conversation || uri.startsWith(FILE_ENTRY_URL_PREFIX))
    return <Typography.Body selectable>{label}</Typography.Body>;
  return (
    <>
      <Button size="sm" variant="secondary" onPress={() => setResource({ source, uri })}>
        {label}
      </Button>
      {resource ? (
        <McpResourcePreview resource={resource} onClose={() => setResource(undefined)} />
      ) : null}
    </>
  );
}
