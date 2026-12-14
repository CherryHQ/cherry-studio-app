import { getImageBalanceInset } from '../image-balance';

describe('getImageBalanceInset', () => {
  it('balances the reported header height beyond the bottom safe area', () => {
    expect(
      getImageBalanceInset({
        bottomInset: 24,
        defaultHeaderRowHeight: 56,
        headerHeight: 88,
        isPaged: false,
        isInPane: false,
        hasFooter: false,
        topInset: 24,
      }),
    ).toBe(64);
  });

  it('falls back to topInset + defaultHeaderRowHeight when headerHeight is 0', () => {
    expect(
      getImageBalanceInset({
        bottomInset: 16,
        defaultHeaderRowHeight: 56,
        headerHeight: 0,
        isPaged: false,
        isInPane: false,
        hasFooter: false,
        topInset: 32,
      }),
    ).toBe(72);
  });

  it('returns 0 when the bottom safe area already exceeds the top bar height', () => {
    expect(
      getImageBalanceInset({
        bottomInset: 96,
        defaultHeaderRowHeight: 56,
        headerHeight: 80,
        isPaged: false,
        isInPane: false,
        hasFooter: false,
        topInset: 24,
      }),
    ).toBe(0);
  });

  it('uses defaultHeaderRowHeight when inside a pane', () => {
    expect(
      getImageBalanceInset({
        bottomInset: 20,
        defaultHeaderRowHeight: 56,
        headerHeight: 88,
        isPaged: false,
        isInPane: true,
        hasFooter: false,
        topInset: 32,
      }),
    ).toBe(36);
  });

  it('returns 0 when the footer button owns the bottom safe area', () => {
    expect(
      getImageBalanceInset({
        bottomInset: 24,
        defaultHeaderRowHeight: 56,
        headerHeight: 88,
        isPaged: false,
        isInPane: false,
        hasFooter: true,
        topInset: 32,
      }),
    ).toBe(0);
  });

  it('returns 0 for document-export PNG pages', () => {
    expect(
      getImageBalanceInset({
        bottomInset: 24,
        defaultHeaderRowHeight: 56,
        headerHeight: 88,
        isPaged: true,
        isInPane: false,
        hasFooter: false,
        topInset: 32,
      }),
    ).toBe(0);
  });
});
