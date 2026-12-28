import { WEB_FETCH_TOOL_NAME, WEB_SEARCH_TOOL_NAME } from '../../builtInTools/names';
import { webSearchOutputSchema } from '../webToolOutput';

describe('web tool contracts', () => {
  it('uses model-facing builtin tool names', () => {
    expect(WEB_SEARCH_TOOL_NAME).toBe('web_search');
    expect(WEB_FETCH_TOOL_NAME).toBe('web_fetch');
  });

  it('preserves truncation metadata while accepting older stored web results', () => {
    const legacy = { id: 1, title: 'Article', url: 'https://example.com', content: 'Text' };
    const truncated = { ...legacy, id: 'call-1', truncated: true };
    expect(webSearchOutputSchema.parse([legacy, truncated])).toEqual([legacy, truncated]);
  });
});
