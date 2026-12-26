import type { FileLibraryService } from '@/backend/data/services/fileLibrary';
import { OFFICE_MEDIA_TYPES } from '@/backend/services/office';
import { FileEntrySchema } from '@/shared/data/types/file';

import type { RuntimeTool } from '../../runtime';
import { createOfficeTools } from '../office';
import { WorkspaceFileAccess } from '../workspaceFileAccess';
import { fakeOfficeFiles, fakeOfficeSandbox } from './_officeFiles';

const IMAGE_ID = '00000000-0000-7000-8000-000000000001';
const ENTRY_ID = '00000000-0000-7000-8000-000000000002';
const WORKSPACE_ID = '00000000-0000-7000-8000-000000000003';
const INPUT = {
  filename: 'Report',
  spec: { version: 1, blocks: [{ type: 'paragraph', text: 'Hello' }] },
};
const IMAGE_INPUT = {
  filename: 'Report',
  spec: {
    version: 1,
    blocks: [{ type: 'image', file_entry_id: IMAGE_ID, width_px: 10, height_px: 10 }],
  },
};
const entry = FileEntrySchema.parse({
  id: ENTRY_ID,
  filename: 'Report.docx',
  size: 4,
  mediaType: OFFICE_MEDIA_TYPES.docx,
  provenance: 'generated',
  createdAt: 1,
  updatedAt: 1,
});

function setup(folderId: string | null = null, overrideEntry = entry) {
  const files = fakeOfficeFiles(
    [{ fileEntryId: IMAGE_ID, name: 'image.png', mediaType: 'image/png', size: 10 }],
    overrideEntry,
  );
  const sandbox = fakeOfficeSandbox();
  const allowed = new Set<string>();
  const library = { contains: jest.fn(async () => false) };
  const access = new WorkspaceFileAccess(
    folderId,
    {
      fileEntryIds: allowed,
      availableFiles: new Map(),
      draftFileEntryIds: new Set(),
      grantFile: jest.fn(),
    },
    library as unknown as FileLibraryService,
  );
  const tools = createOfficeTools(sandbox, files, access);
  return { files, sandbox, allowed, library, tool: tools[0], workbookTool: tools[1], tools };
}

function execute(
  tool: RuntimeTool,
  input: Parameters<RuntimeTool['execute']>[0]['input'] = INPUT,
  signal = new AbortController().signal,
) {
  return tool.execute({ input, signal, toolCallId: 'call', turnId: 'turn' });
}

describe('Office tools', () => {
  test.each([null, WORKSPACE_ID])(
    'publishes a generated artifact in destination %s',
    async (folderId) => {
      const { files, sandbox, tool } = setup(folderId);
      const output = await execute(tool);
      expect(sandbox.run.mock.calls[0][0].files).toEqual({
        inputs: [],
        output: 'file:///cache/1.docx',
      });
      expect(files.createFileEntry).toHaveBeenCalledWith(
        {
          uri: 'file:///cache/1.docx',
          name: 'Report.docx',
          mediaType: OFFICE_MEDIA_TYPES.docx,
          provenance: 'generated',
          aiOperation: 'generate',
          folderId,
          workspaceFolderId: folderId,
        },
        expect.any(AbortSignal),
      );
      expect(output).toEqual({
        value: {
          status: 'created',
          fileEntryId: ENTRY_ID,
          filename: 'Report.docx',
          mediaType: OFFICE_MEDIA_TYPES.docx,
          size: 4,
        },
        artifacts: [
          {
            ref: { kind: 'managed-file', fileEntryId: ENTRY_ID },
            mediaType: OFFICE_MEDIA_TYPES.docx,
            name: 'Report.docx',
            kind: 'created',
          },
        ],
      });
      expect(files.discard).toHaveBeenCalledWith('file:///cache/1.docx');
    },
  );

  test('rejects every unauthorized image before reading any managed file', async () => {
    const { files, sandbox, tool } = setup();
    await expect(execute(tool, IMAGE_INPUT)).rejects.toMatchObject({ code: 'INVALID_OPERATION' });
    expect(files.resolveAvailable).not.toHaveBeenCalled();
    expect(sandbox.run).not.toHaveBeenCalled();
  });

  test('reads workspace images and rechecks membership before each generation', async () => {
    const { files, sandbox, library, tool } = setup(WORKSPACE_ID);
    library.contains.mockResolvedValueOnce(true);
    expect((await execute(tool, IMAGE_INPUT)).value).toMatchObject({ status: 'created' });
    expect(files.prepareImage).toHaveBeenCalledTimes(1);
    expect(sandbox.run.mock.calls[0][0].files.inputs).toEqual([`file:///managed/${IMAGE_ID}`]);
    await expect(execute(tool, IMAGE_INPUT)).rejects.toMatchObject({ code: 'INVALID_OPERATION' });
    expect(files.prepareImage).toHaveBeenCalledTimes(1);
    expect(sandbox.run).toHaveBeenCalledTimes(1);
    expect(files.createFileEntry).toHaveBeenCalledTimes(1);
  });

  test('embeds a compressed copy of a large or non-PNG image and discards it', async () => {
    const { files, sandbox, allowed, tool } = setup();
    allowed.add(IMAGE_ID);
    files.prepareImage.mockResolvedValueOnce({
      uri: 'file:///cache/photo.jpg',
      mediaType: 'image/jpeg',
    });
    files.sizes.set('file:///cache/photo.jpg', 700_000);
    expect((await execute(tool, IMAGE_INPUT)).value).toMatchObject({ status: 'created' });
    const run = sandbox.run.mock.calls[0][0];
    expect(run.files.inputs).toEqual(['file:///cache/photo.jpg']);
    expect(run.code).toContain(`"${IMAGE_ID}":{"index":0,"mediaType":"image/jpeg"}`);
    expect(files.discard).toHaveBeenCalledWith('file:///cache/photo.jpg');
  });

  test('marks a failed generation as a failed call with its reason', async () => {
    const { files, sandbox, tool } = setup();
    sandbox.run.mockImplementationOnce(async ({ onSettled }) => {
      onSettled?.();
      return {
        status: 'error',
        kind: 'memory',
        message: 'The script exceeded the 128 MiB memory limit.',
        logs: '',
        logsTruncated: false,
        durationMs: 1,
      };
    });
    const output = await execute(tool);
    expect(output.failure).toMatchObject({
      scope: 'call',
      error: { message: expect.stringContaining('128 MiB memory limit') },
    });
    expect(output.value).toMatchObject({ status: 'error' });
    expect(files.createFileEntry).not.toHaveBeenCalled();
    expect(files.discard).toHaveBeenCalledWith('file:///cache/1.docx');
  });

  test('does not save when the job reports no written file', async () => {
    const { files, sandbox, tool } = setup();
    sandbox.run.mockImplementationOnce(async ({ onSettled }) => {
      onSettled?.();
      return { status: 'ok', result: 'null', logs: '', logsTruncated: false, durationMs: 1 };
    });
    expect((await execute(tool)).value).toMatchObject({ status: 'error' });
    expect(files.createFileEntry).not.toHaveBeenCalled();
  });

  test('cancellation after rendering prevents publication', async () => {
    const { files, sandbox, tool } = setup();
    const controller = new AbortController();
    const reason = new Error('cancelled');
    sandbox.run.mockImplementationOnce(async ({ onSettled }) => {
      controller.abort(reason);
      onSettled?.();
      return { status: 'ok', result: '4', logs: '', logsTruncated: false, durationMs: 1 };
    });
    await expect(execute(tool, INPUT, controller.signal)).rejects.toBe(reason);
    expect(files.createFileEntry).not.toHaveBeenCalled();
    expect(files.discard).toHaveBeenCalledWith('file:///cache/1.docx');
  });

  test('rejects oversized JSON before entering the sandbox', async () => {
    const { files, sandbox, tool } = setup();
    const output = await execute(tool, {
      ...INPUT,
      spec: {
        version: 1,
        blocks: Array.from({ length: 20 }, () => ({ type: 'paragraph', text: 'x'.repeat(16_000) })),
      },
    });
    expect(output.value).toMatchObject({ status: 'error' });
    expect(sandbox.run).not.toHaveBeenCalled();
    expect(files.createFileEntry).not.toHaveBeenCalled();
  });

  test('create_workbook verifies the final persisted file and returns sha256 plus verification receipt', async () => {
    const workbookEntry = FileEntrySchema.parse({
      id: ENTRY_ID,
      filename: 'Budget.xlsx',
      size: 512,
      mediaType: OFFICE_MEDIA_TYPES.xlsx,
      provenance: 'generated',
      createdAt: 1,
      updatedAt: 2,
    });
    const { files, sandbox, workbookTool } = setup(WORKSPACE_ID, workbookEntry);
    files.sizes.set(`file:///managed/${ENTRY_ID}`, 512);
    const verificationReceipt = {
      status: 'passed',
      package: { errors: 0, warnings: 0 },
      formula_values: 'saved-cache-only',
      sheets: [
        {
          sheet: 'Budget',
          range: 'A1:B4',
          cells: 8,
          formulas: 1,
          cached_formulas: 1,
          uncached_formulas: 0,
          error_cells: 0,
        },
      ],
      findings_total: 0,
      verified_formulas: [
        {
          sheet: 'Budget',
          cell: 'B4',
          formula: 'SUM(B2:B3)',
          saved_value: 300,
          expected_value: 300,
          cached: true,
          matched: true,
        },
      ],
    };
    sandbox.run
      .mockImplementationOnce(async ({ onSettled }) => {
        onSettled?.();
        return { status: 'ok', result: '512', logs: '', logsTruncated: false, durationMs: 1 };
      })
      .mockImplementationOnce(async ({ onSettled }) => {
        onSettled?.();
        return {
          status: 'ok',
          result: JSON.stringify(verificationReceipt),
          logs: '',
          logsTruncated: false,
          durationMs: 1,
        };
      });

    const output = await execute(workbookTool, {
      filename: 'Budget.xlsx',
      spec: {
        version: 1,
        sheets: [
          {
            name: 'Budget',
            rows: [
              ['Item', 'Amount'],
              ['A', 100],
              ['B', 200],
              ['Total', { op: 'sum', range: 'B2:B3' }],
            ],
          },
        ],
      },
    });

    expect(sandbox.run).toHaveBeenCalledTimes(2);
    expect(sandbox.run.mock.calls[1][0].files).toEqual({
      inputs: [`file:///managed/${ENTRY_ID}`],
      output: undefined,
    });
    expect(sandbox.run.mock.calls[1][0].code).toContain('"operation":"verify_workbook"');
    expect(sandbox.run.mock.calls[1][0].code).toContain(
      '"sheets":[{"name":"Budget","nonNullCells":8}]',
    );
    expect(sandbox.run.mock.calls[1][0].code).toContain('"expectedValue":300');
    expect(files.hash).toHaveBeenCalledWith(`file:///managed/${ENTRY_ID}`, expect.any(AbortSignal));
    expect(output).toEqual({
      value: {
        status: 'created',
        fileEntryId: ENTRY_ID,
        filename: 'Budget.xlsx',
        mediaType: OFFICE_MEDIA_TYPES.xlsx,
        size: 512,
        sha256: 'b'.repeat(64),
        verification: verificationReceipt,
      },
      artifacts: [
        {
          ref: { kind: 'managed-file', fileEntryId: ENTRY_ID },
          mediaType: OFFICE_MEDIA_TYPES.xlsx,
          name: 'Budget.xlsx',
          kind: 'created',
        },
      ],
    });
  });

  test('create_workbook fails fast on invalid SUM formulas before touching sandbox or files', async () => {
    const { files, sandbox, workbookTool } = setup();
    const output = await execute(workbookTool, {
      filename: 'Bad.xlsx',
      spec: {
        version: 1,
        sheets: [
          {
            name: 'Budget',
            rows: [
              ['Item', 'Amount'],
              ['A', 100],
              ['Total', { op: 'sum', range: 'B1:B2' }],
            ],
          },
        ],
      },
    });
    expect(output.value).toMatchObject({
      status: 'error',
      message: expect.stringContaining('non-numeric'),
    });
    expect(output.failure).toMatchObject({ scope: 'call' });
    expect(sandbox.run).not.toHaveBeenCalled();
    expect(files.createFileEntry).not.toHaveBeenCalled();
  });

  test('create_workbook preserves the created file artifact when post-save verification errors', async () => {
    const workbookEntry = FileEntrySchema.parse({
      id: ENTRY_ID,
      filename: 'Budget.xlsx',
      size: 256,
      mediaType: OFFICE_MEDIA_TYPES.xlsx,
      provenance: 'generated',
      createdAt: 1,
      updatedAt: 2,
    });
    const { files, sandbox, workbookTool } = setup(null, workbookEntry);
    files.sizes.set(`file:///managed/${ENTRY_ID}`, 256);
    sandbox.run
      .mockImplementationOnce(async ({ onSettled }) => {
        onSettled?.();
        return { status: 'ok', result: '256', logs: '', logsTruncated: false, durationMs: 1 };
      })
      .mockImplementationOnce(async ({ onSettled }) => {
        onSettled?.();
        return {
          status: 'error',
          kind: 'timeout',
          message: 'Timed out.',
          logs: '',
          logsTruncated: false,
          durationMs: 1,
        };
      });

    const output = await execute(workbookTool, {
      filename: 'Budget.xlsx',
      spec: {
        version: 1,
        sheets: [{ name: 'Data', rows: [['Value'], [42]] }],
      },
    });
    expect(output.failure).toBeUndefined();
    expect(output.value).toEqual({
      status: 'created',
      fileEntryId: ENTRY_ID,
      filename: 'Budget.xlsx',
      mediaType: OFFICE_MEDIA_TYPES.xlsx,
      size: 256,
      sha256: 'b'.repeat(64),
    });
    expect(output.artifacts).toHaveLength(1);
    expect(files.discard).toHaveBeenCalledWith('file:///cache/1.xlsx');
  });

  test('create_workbook surfaces issues_found verification receipts without failing creation', async () => {
    const workbookEntry = FileEntrySchema.parse({
      id: ENTRY_ID,
      filename: 'Budget.xlsx',
      size: 256,
      mediaType: OFFICE_MEDIA_TYPES.xlsx,
      provenance: 'generated',
      createdAt: 1,
      updatedAt: 2,
    });
    const { files, sandbox, workbookTool } = setup(null, workbookEntry);
    files.sizes.set(`file:///managed/${ENTRY_ID}`, 256);
    const issuesReceipt = {
      status: 'issues_found',
      package: { errors: 1, warnings: 0 },
      formula_values: 'saved-cache-only',
      sheets: [],
      findings_total: 0,
      verified_formulas: [],
    };
    sandbox.run
      .mockImplementationOnce(async ({ onSettled }) => {
        onSettled?.();
        return { status: 'ok', result: '256', logs: '', logsTruncated: false, durationMs: 1 };
      })
      .mockImplementationOnce(async ({ onSettled }) => {
        onSettled?.();
        return {
          status: 'ok',
          result: JSON.stringify(issuesReceipt),
          logs: '',
          logsTruncated: false,
          durationMs: 1,
        };
      });

    const output = await execute(workbookTool, {
      filename: 'Budget.xlsx',
      spec: { version: 1, sheets: [{ name: 'Data', rows: [[1]] }] },
    });
    expect(output.failure).toBeUndefined();
    expect(output.value).toMatchObject({
      status: 'created',
      verification: issuesReceipt,
    });
  });

  test('create_workbook propagates cancellation during post-save verification', async () => {
    const workbookEntry = FileEntrySchema.parse({
      id: ENTRY_ID,
      filename: 'Budget.xlsx',
      size: 256,
      mediaType: OFFICE_MEDIA_TYPES.xlsx,
      provenance: 'generated',
      createdAt: 1,
      updatedAt: 2,
    });
    const { files, sandbox, workbookTool } = setup(null, workbookEntry);
    files.sizes.set(`file:///managed/${ENTRY_ID}`, 256);
    const controller = new AbortController();
    const reason = new Error('cancelled during verify');
    sandbox.run
      .mockImplementationOnce(async ({ onSettled }) => {
        onSettled?.();
        return { status: 'ok', result: '256', logs: '', logsTruncated: false, durationMs: 1 };
      })
      .mockImplementationOnce(async ({ onSettled }) => {
        controller.abort(reason);
        onSettled?.();
        return { status: 'ok', result: '{}', logs: '', logsTruncated: false, durationMs: 1 };
      });

    await expect(
      execute(
        workbookTool,
        {
          filename: 'Budget.xlsx',
          spec: { version: 1, sheets: [{ name: 'Data', rows: [[1]] }] },
        },
        controller.signal,
      ),
    ).rejects.toBe(reason);
    expect(files.discard).toHaveBeenCalledWith('file:///cache/1.xlsx');
  });

  test('create_workbook keeps temporary files alive until a cancelled verification job settles', async () => {
    const workbookEntry = FileEntrySchema.parse({
      id: ENTRY_ID,
      filename: 'Budget.xlsx',
      size: 256,
      mediaType: OFFICE_MEDIA_TYPES.xlsx,
      provenance: 'generated',
      createdAt: 1,
      updatedAt: 2,
    });
    const { files, sandbox, workbookTool } = setup(null, workbookEntry);
    files.sizes.set(`file:///managed/${ENTRY_ID}`, 256);
    const controller = new AbortController();
    const reason = new Error('cancelled before verify settles');
    let settleSecondJob: (() => void) | undefined;
    sandbox.run
      .mockImplementationOnce(async ({ onSettled }) => {
        onSettled?.();
        return { status: 'ok', result: '256', logs: '', logsTruncated: false, durationMs: 1 };
      })
      .mockImplementationOnce(async ({ onSettled }) => {
        settleSecondJob = onSettled;
        controller.abort(reason);
        throw reason;
      });

    await expect(
      execute(
        workbookTool,
        {
          filename: 'Budget.xlsx',
          spec: { version: 1, sheets: [{ name: 'Data', rows: [[1]] }] },
        },
        controller.signal,
      ),
    ).rejects.toBe(reason);
    // Native verification job has not settled yet, so temp file cleanup must wait.
    expect(files.discard).not.toHaveBeenCalled();
    settleSecondJob?.();
    expect(files.discard).toHaveBeenCalledWith('file:///cache/1.xlsx');
  });

  test('keeps create_workbook verification receipt guidance scoped only to create_workbook', () => {
    const { tools } = setup();
    for (const candidate of tools) {
      if (candidate.providerName === 'create_workbook') {
        expect(candidate.description).toContain('verification.status is "passed"');
      } else {
        expect(candidate.description).not.toContain('verification.status');
      }
    }
  });
});
