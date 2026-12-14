import { resolveProviderIcon } from '@cherrystudio/ui/icons';
import { useProductColorScheme } from '@cherrystudio/ui/utils';

/** The MCP brand icon for the current color scheme. */
export function useMcpIcon() {
  const theme = useProductColorScheme();
  return resolveProviderIcon('mcp')?.[theme];
}
