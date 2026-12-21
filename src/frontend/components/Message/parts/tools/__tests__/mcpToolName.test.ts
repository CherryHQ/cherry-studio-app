import { parseFunctionCallToolName } from '../mcpToolName';

describe('parseFunctionCallToolName', () => {
  it('parses a saved legacy tool name', () => {
    expect(parseFunctionCallToolName('mcp__github__searchIssues')).toEqual({
      serverPart: 'github',
      toolPart: 'searchIssues',
    });
  });

  it('returns null for non-mcp names', () => {
    expect(parseFunctionCallToolName('web_search')).toBeNull();
    expect(parseFunctionCallToolName('mcp__onlyserver')).toBeNull();
  });
});
