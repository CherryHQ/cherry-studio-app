import { fnv1a32, fnv1a32HexOfJson } from '../fnv1a';

describe('fnv1a32', () => {
  it('keeps unsigned values and UTF-16 code units used by existing tool identities', () => {
    expect(fnv1a32('')).toBe(0x811c9dc5);
    expect(fnv1a32('樱桃🍒')).toBe(0x3511c263);
  });
});

describe('fnv1a32HexOfJson', () => {
  it('matches the original seed hash for a preference fixture', () => {
    const value = {
      default: {
        'app.language': null,
        'ui.theme_mode': 'system',
      },
    };

    expect(fnv1a32HexOfJson(value)).toBe('791dc0fe');
  });

  it('preserves leading zeros and JSON key order', () => {
    expect(fnv1a32HexOfJson({ value: 50 })).toBe('0d650d3b');
    expect(fnv1a32HexOfJson({ z: 1, a: 2 })).toBe('a43593ab');
    expect(fnv1a32HexOfJson({ a: 2, z: 1 })).toBe('7bc0e97b');
  });

  it('changes when seed data changes', () => {
    expect(fnv1a32HexOfJson({ value: 'system' })).not.toBe(fnv1a32HexOfJson({ value: 'dark' }));
  });
});
