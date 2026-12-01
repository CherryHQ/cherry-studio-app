import {
  formatCommandPreview,
  getCommandLanguage,
  isCommandToolName,
  parseCommandOutput,
  readCommandInput,
  readInlineCommandPreview,
} from '../commandTool';

describe('commandTool', () => {
  it('recognizes supported command tool names and shell languages', () => {
    for (const name of ['bash', 'Bash', 'pwsh', 'commandExecution']) {
      expect(isCommandToolName(name)).toBe(true);
    }
    expect(isCommandToolName('read_file')).toBe(false);
    expect(isCommandToolName('ssh_execute')).toBe(false);

    expect(getCommandLanguage('pwsh')).toBe('powershell');
    expect(getCommandLanguage('bash')).toBe('bash');
    expect(getCommandLanguage('Bash')).toBe('bash');
    expect(getCommandLanguage('commandExecution')).toBe('bash');
  });

  it('reads command strings and formats single-line previews', () => {
    expect(readCommandInput('pwd')).toBe('pwd');
    expect(readCommandInput({ command: 'ls -la' })).toBe('ls -la');
    expect(readCommandInput({ path: 'file.txt' })).toBeUndefined();

    expect(formatCommandPreview('  git status  ')).toBe('git status');
    expect(formatCommandPreview('printf "hi"  \n pwd')).toBe('printf "hi" …');
    expect(formatCommandPreview('Get-ChildItem  \r\nSelect-Object Name')).toBe('Get-ChildItem …');
    expect(formatCommandPreview('   \n  ')).toBeUndefined();
  });

  it('extracts inline command previews only for command tools with valid JSON input', () => {
    for (const toolName of ['bash', 'Bash', 'pwsh', 'commandExecution']) {
      expect(readInlineCommandPreview(toolName, JSON.stringify({ command: 'echo ok\npwd' }))).toBe(
        'echo ok …',
      );
    }
    expect(
      readInlineCommandPreview('read', JSON.stringify({ command: 'echo ok' })),
    ).toBeUndefined();
    expect(readInlineCommandPreview('bash', '{invalid')).toBeUndefined();
  });

  it('parses structured and plain command outputs consistently', () => {
    expect(
      parseCommandOutput(
        JSON.stringify({ type: 'commandExecution', aggregatedOutput: 'hello\n', exitCode: 7 }),
        true,
      ),
    ).toEqual({
      isStructured: true,
      command: undefined,
      exitCode: 7,
      outputText: 'hello\n',
      errorText: undefined,
    });

    expect(
      parseCommandOutput(
        { command: 'Get-Date', stdout: 'ok', stderr: 'warn', exitCode: 1, error: 'boom' },
        true,
      ),
    ).toEqual({
      isStructured: true,
      command: 'Get-Date',
      exitCode: 1,
      outputText: 'ok\nstderr:\nwarn',
      errorText: 'boom',
    });

    expect(parseCommandOutput('done', false)).toEqual({
      isStructured: false,
      outputText: 'done',
    });
    expect(parseCommandOutput('permission denied', true)).toEqual({
      isStructured: false,
    });
    expect(parseCommandOutput({ result: 'ok' }, false)).toEqual({
      isStructured: false,
    });
  });
});
