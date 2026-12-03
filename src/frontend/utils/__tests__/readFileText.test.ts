import { decodeFileText, FILE_VIEWER_MAX_BYTES, readFileText } from '../readFileText';

const mockRead = jest.fn();
const mockReadSync = jest.fn();
const mockClose = jest.fn();
const mockOpen = jest.fn();
jest.mock('expo-file-system', () => ({
  File: jest.fn(() => ({ open: (mode: string) => mockOpen(mode) })),
  FileMode: { ReadOnly: 'r' },
}));

beforeEach(() => {
  jest.clearAllMocks();
  mockOpen.mockReturnValue({ close: mockClose, readBytes: mockRead, readBytesSync: mockReadSync });
});

it('yields, reads bounded bytes asynchronously and closes the read-only handle', async () => {
  mockRead.mockResolvedValue(new TextEncoder().encode('hello'));
  const reading = readFileText('file:///note.txt');
  expect(mockOpen).not.toHaveBeenCalled();
  await expect(reading).resolves.toEqual({ isTruncated: false, text: 'hello' });
  expect(mockOpen).toHaveBeenCalledWith('r');
  expect(mockRead).toHaveBeenCalledWith(FILE_VIEWER_MAX_BYTES + 1);
  expect(mockReadSync).not.toHaveBeenCalled();
  expect(mockClose).toHaveBeenCalledTimes(1);
});

it('closes the handle if the asynchronous read fails', async () => {
  mockRead.mockRejectedValueOnce(new Error('unreadable'));
  await expect(readFileText('file:///note.txt')).rejects.toThrow('unreadable');
  expect(mockReadSync).not.toHaveBeenCalled();
  expect(mockClose).toHaveBeenCalledTimes(1);
});

it('removes a UTF-8 BOM, preserves Unicode and allows an empty file', () => {
  expect(decodeFileText(new TextEncoder().encode('\uFEFF你好 🌸'))).toEqual({
    isTruncated: false,
    text: '你好 🌸',
  });
  expect(decodeFileText(new Uint8Array())).toEqual({ isTruncated: false, text: '' });
});

it('replaces invalid UTF-8 and rejects NUL-bearing binary content', () => {
  expect(decodeFileText(new Uint8Array([0xff])).text).toBe('\uFFFD');
  expect(() => decodeFileText(new Uint8Array([65, 0, 66]))).toThrow('Binary content');
});

it('only marks files beyond the limit as truncated and never splits a character', () => {
  const exact = new Uint8Array(FILE_VIEWER_MAX_BYTES).fill(65);
  expect(decodeFileText(exact).isTruncated).toBe(false);
  const larger = new Uint8Array(FILE_VIEWER_MAX_BYTES + 2).fill(65);
  larger.set(new TextEncoder().encode('中'), FILE_VIEWER_MAX_BYTES - 1);
  const result = decodeFileText(larger);
  expect(result.isTruncated).toBe(true);
  expect(result.text).toBe('A'.repeat(FILE_VIEWER_MAX_BYTES - 1));
});
