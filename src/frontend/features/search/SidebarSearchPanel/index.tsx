import type { AppSearchPanelProps } from '@/frontend/appShell/search';

/** The drawer receives this component before the search panel is needed. */
export function SidebarSearchPanel<TItem>(props: AppSearchPanelProps<TItem>) {
  // eslint-disable-next-line @typescript-eslint/no-require-imports -- load the panel only when the sidebar renders it
  const { AppSearchPanel } = require('../AppSearchPanel') as typeof import('../AppSearchPanel');
  return <AppSearchPanel {...props} />;
}
