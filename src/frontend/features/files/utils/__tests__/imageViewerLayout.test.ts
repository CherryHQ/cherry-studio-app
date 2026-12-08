import { resolveFileImageViewerBottomBalanceInset } from '../imageViewerLayout';

describe('resolveFileImageViewerBottomBalanceInset', () => {
  it('balances the reported header height beyond the bottom safe area', () => {
    expect(
      resolveFileImageViewerBottomBalanceInset({
        bottomInset: 24,
        defaultHeaderRowHeight: 56,
        headerHeight: 88,
        isDocument: false,
        isInPane: false,
        returnsToSourceChat: false,
        topInset: 24,
      }),
    ).toBe(64);
  });

  it('falls back to topInset + defaultHeaderRowHeight when headerHeight is 0', () => {
    expect(
      resolveFileImageViewerBottomBalanceInset({
        bottomInset: 16,
        defaultHeaderRowHeight: 56,
        headerHeight: 0,
        isDocument: false,
        isInPane: false,
        returnsToSourceChat: false,
        topInset: 32,
      }),
    ).toBe(72);
  });

  it('returns 0 when the bottom safe area already exceeds the top bar height', () => {
    expect(
      resolveFileImageViewerBottomBalanceInset({
        bottomInset: 96,
        defaultHeaderRowHeight: 56,
        headerHeight: 80,
        isDocument: false,
        isInPane: false,
        returnsToSourceChat: false,
        topInset: 24,
      }),
    ).toBe(0);
  });

  it('uses defaultHeaderRowHeight when inside a pane', () => {
    expect(
      resolveFileImageViewerBottomBalanceInset({
        bottomInset: 20,
        defaultHeaderRowHeight: 56,
        headerHeight: 88,
        isDocument: false,
        isInPane: true,
        returnsToSourceChat: false,
        topInset: 32,
      }),
    ).toBe(36);
  });

  it('returns 0 when the footer button owns the bottom safe area', () => {
    expect(
      resolveFileImageViewerBottomBalanceInset({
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

  it('returns 0 for document-export PNG pages', () => {
    expect(
      resolveFileImageViewerBottomBalanceInset({
        bottomInset: 24,
        defaultHeaderRowHeight: 56,
        headerHeight: 88,
        isDocument: true,
        isInPane: false,
        returnsToSourceChat: false,
        topInset: 32,
      }),
    ).toBe(0);
  });
});
