import { parseLocalApprovalPresentation } from '../localApprovalPresentation';

describe('parseLocalApprovalPresentation', () => {
  test('classifies valid and invalid desktop dispatch payloads', () => {
    expect(
      parseLocalApprovalPresentation({
        toolName: 'desktop_dispatch_task',
        input: { bad: true },
      }),
    ).toEqual({ kind: 'invalidDesktopDispatch' });

    const validDispatch = {
      connectionId: 'desktop-1',
      connectionName: 'Studio',
      agentId: 'agent-1',
      agentName: 'Research',
      workspace: { kind: 'system' as const },
      workspaceName: 'Default',
      title: 'Check build',
      text: 'Run tests',
      textCharLength: 9,
      attachments: [],
    };
    expect(
      parseLocalApprovalPresentation({
        toolName: 'desktop_dispatch_task',
        input: validDispatch,
      }),
    ).toMatchObject({
      kind: 'desktopDispatch',
      input: { connectionId: 'desktop-1', title: 'Check build' },
    });
  });

  test('classifies valid skill approvals and falls back to generic for malformed or unknown tools', () => {
    expect(
      parseLocalApprovalPresentation({
        toolName: 'create_skill',
        input: { name: 'notes', description: 'Notes', instructions: 'Summarize' },
      }),
    ).toMatchObject({
      kind: 'createSkill',
      input: { name: 'notes' },
    });

    expect(
      parseLocalApprovalPresentation({
        toolName: 'create_skill',
        input: { name: 'missing-instructions' },
      }),
    ).toEqual({ kind: 'generic', input: { name: 'missing-instructions' } });

    expect(
      parseLocalApprovalPresentation({
        toolName: 'install_skill',
        input: { url: 'https://skills.cherryin.ai/example' },
      }),
    ).toEqual({ kind: 'installSkill', url: 'https://skills.cherryin.ai/example' });

    expect(
      parseLocalApprovalPresentation({
        toolName: 'install_skill',
        input: { url: null },
      }),
    ).toEqual({ kind: 'generic', input: { url: null } });

    expect(
      parseLocalApprovalPresentation({
        toolName: 'library_authorize_file',
        input: {
          name: 'photo.png',
          scope: 'local_file_processing',
          revision: 3,
          file_id: '00000000-0000-7000-8000-000000000001',
          file_entry_id: '00000000-0000-7000-8000-000000000002',
        },
      }),
    ).toEqual({
      kind: 'libraryAuthorizeFile',
      input: {
        name: 'photo.png',
        scope: 'local_file_processing',
        revision: 3,
        file_id: '00000000-0000-7000-8000-000000000001',
        file_entry_id: '00000000-0000-7000-8000-000000000002',
      },
    });

    expect(
      parseLocalApprovalPresentation({
        toolName: 'library_authorize_file',
        input: { name: '   ' },
      }),
    ).toEqual({ kind: 'generic', input: { name: '   ' } });

    expect(
      parseLocalApprovalPresentation({
        toolName: 'bash',
        input: { command: 'ls' },
      }),
    ).toEqual({ kind: 'generic', input: { command: 'ls' } });
  });
});
