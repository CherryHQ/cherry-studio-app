import {
  buildAgentAutoConfigureUserContent,
  parseAgentAutoConfigureDraft,
  readAgentAutoConfigureProgress,
} from '../agentAutoConfigureParser';

const catalogs = {
  mcpServers: [
    { id: '11111111-1111-4111-8111-111111111111', name: 'GitHub', description: 'Code hosting' },
    { id: '22222222-2222-4222-8222-222222222222', name: 'Notion' },
  ],
  skills: [
    {
      id: '33333333-3333-4333-8333-333333333333',
      name: 'code-review',
      description: 'Review diffs thoroughly',
    },
    { id: '44444444-4444-4444-8444-444444444444', name: 'diagram-design' },
  ],
};

describe('buildAgentAutoConfigureUserContent', () => {
  it('formats name, optional purpose placeholder, and catalogs', () => {
    const content = buildAgentAutoConfigureUserContent({
      name: 'Code Buddy',
      purpose: '  ',
      catalogs,
    });
    expect(content).toContain('Name: Code Buddy');
    expect(content).toContain('Purpose: (none)');
    expect(content).toContain('11111111-1111-4111-8111-111111111111: GitHub — Code hosting');
    expect(content).toContain(
      '33333333-3333-4333-8333-333333333333: code-review — Review diffs thoroughly',
    );
  });
});

describe('readAgentAutoConfigureProgress', () => {
  it('streams instructions safely even mid-escape', () => {
    const partial = '{"description":"Helper","instructions":"Line 1\\nLine 2\\';
    const progress = readAgentAutoConfigureProgress(partial);
    expect(progress.prompt).toBe('Line 1\nLine 2');
    expect(progress.promptDone).toBe(false);
    expect(progress.tools.done).toBe(false);
    expect(progress.skills.done).toBe(false);
  });

  it('tracks completed instructions, tools, and skills incrementally', () => {
    const partial = JSON.stringify({
      description: 'Helper',
      instructions: 'Be helpful.',
      mode: 'standard',
      toolApprovalMode: 'auto',
      mcpServerIds: ['11111111-1111-4111-8111-111111111111'],
      skillIds: ['33333333-3333-4333-8333-333333333333'],
    });
    const progress = readAgentAutoConfigureProgress(partial);
    expect(progress).toEqual({
      prompt: 'Be helpful.',
      promptDone: true,
      tools: {
        done: true,
        mcpServerIds: ['11111111-1111-4111-8111-111111111111'],
        mode: 'standard',
        toolApprovalMode: 'auto',
      },
      skills: {
        done: true,
        skillIds: ['33333333-3333-4333-8333-333333333333'],
      },
    });
  });
});

describe('parseAgentAutoConfigureDraft', () => {
  it('parses fenced JSON, deduplicates known IDs, and drops unknown IDs', () => {
    const raw = [
      '```json',
      JSON.stringify({
        description: '  Helps review pull requests.  ',
        instructions: '  # Role\nReview changes carefully.  ',
        mode: 'standard',
        toolApprovalMode: 'default',
        mcpServerIds: [
          '11111111-1111-4111-8111-111111111111',
          'invented-server',
          '11111111-1111-4111-8111-111111111111',
        ],
        skillIds: ['33333333-3333-4333-8333-333333333333', 'fake-skill'],
      }),
      '```',
    ].join('\n');

    expect(parseAgentAutoConfigureDraft(raw, catalogs)).toEqual({
      description: 'Helps review pull requests.',
      instructions: '# Role\nReview changes carefully.',
      mode: 'standard',
      toolApprovalMode: 'default',
      mcpServerIds: ['11111111-1111-4111-8111-111111111111'],
      skillIds: ['33333333-3333-4333-8333-333333333333'],
    });
  });

  it.each(['minimal', 'pure'] as const)(
    'clears MCP servers and skills when mode is %s and clamps unknown approval values',
    (mode) => {
      const raw = JSON.stringify({
        description: 'Writer',
        instructions: 'Write cleanly.',
        mode,
        toolApprovalMode: 'unsupported-value',
        mcpServerIds: ['11111111-1111-4111-8111-111111111111'],
        skillIds: ['33333333-3333-4333-8333-333333333333'],
      });

      expect(parseAgentAutoConfigureDraft(raw, catalogs)).toEqual({
        description: 'Writer',
        instructions: 'Write cleanly.',
        mode,
        toolApprovalMode: 'auto',
        mcpServerIds: [],
        skillIds: [],
      });
    },
  );

  it('returns null when output is not valid JSON or instructions are empty', () => {
    expect(parseAgentAutoConfigureDraft('not json', catalogs)).toBeNull();
    expect(
      parseAgentAutoConfigureDraft(
        JSON.stringify({ description: 'Empty', instructions: '   ' }),
        catalogs,
      ),
    ).toBeNull();
  });
});
