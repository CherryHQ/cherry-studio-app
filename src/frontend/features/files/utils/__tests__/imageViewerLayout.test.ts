import { resolveFileImageViewerBottomPadding } from '../imageViewerLayout';

describe('resolveFileImageViewerBottomPadding', () => {
  it('matches reported header height for standalone ordinary images', () => {
    expect(
      resolveFileImageViewerBottomPadding({
        bottomInset: 24,
        defaultHeaderRowHeight: 56,
        headerHeight: 88,
        isDocument: false,
        isInPane: false,
        returnsToSourceChat: false,
        topInset: 32,
      }),
    ).toBe(88);
  });

  it('falls back to topInset + defaultHeaderRowHeight when headerHeight is 0', () => {
    expect(
      resolveFileImageViewerBottomPadding({
        bottomInset: 16,
        defaultHeaderRowHeight: 56,
        headerHeight: 0,
        isDocument: false,
        isInPane: false,
        returnsToSourceChat: false,
        topInset: 32,
      }),
    ).toBe(88);
  });

  it('keeps bottomInset when bottomInset exceeds top bar height', () => {
    expect(
      resolveFileImageViewerBottomPadding({
        bottomInset: 96,
        defaultHeaderRowHeight: 56,
        headerHeight: 80,
        isDocument: false,
        isInPane: false,
        returnsToSourceChat: false,
        topInset: 24,
      }),
    ).toBe(96);
  });

  it('uses defaultHeaderRowHeight when inside a pane', () => {
    expect(
      resolveFileImageViewerBottomPadding({
        bottomInset: 20,
        defaultHeaderRowHeight: 56,
        headerHeight: 0,
        isDocument: false,
        isInPane: true,
        returnsToSourceChat: false,
        topInset: 0,
      }),
    ).toBe(56);
  });

  it('returns 0 when the footer button owns the bottom safe area', () => {
    expect(
      resolveFileImageViewerBottomPadding({
        bottomInset: 24,
        defaultHeaderRowHeight: 56,
        headerHeight: 88,
        isDocument: false,
        isInPane: false,
        returnsToSourceChat: true,
        topInset: 32,
      }),
    ).toBe(0);
  });

  it('preserves bottomInset only for document-export PNG pages', () => {
    expect(
      resolveFileImageViewerBottomPadding({
        bottomInset: 24,
        defaultHeaderRowHeight: 56,
        headerHeight: 88,
        isDocument: true,
        isInPane: false,
        returnsToSourceChat: false,
        topInset: 32,
      }),
    ).toBe(24);
  });
});
