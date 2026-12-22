import { readFileSync } from 'node:fs';

const patch = readFileSync('patches/react-native-enriched-markdown@1.2.0.patch', 'utf8');
const filePatch = (file: string) => patch.split(`+++ b/${file}\n`)[1]?.split('diff --git ')[0];

// Source guards cannot replace TalkBack acceptance on API 27 and API 28+ devices.
// enrichedMarkdownAtomicLinks.test.ts pins the shared patch hash.
describe('Android API 27 screen-reader compatibility patch', () => {
  test('uses AndroidX for the API 28 screen-reader property on math blocks', () => {
    const source = filePatch(
      'android/src/math/java/com/swmansion/enriched/markdown/segments/MathContainerView.kt',
    );
    expect(source).toMatch(/^-\s+isScreenReaderFocusable = true$/m);
    expect(source).toMatch(/^\+\s+ViewCompat\.setScreenReaderFocusable\(this, true\)$/m);
  });

  // Upstream 1.2.0 ships AndroidX ViewCompat on table row overlays directly.
  test('relies on upstream AndroidX screen-reader focusability on table row overlays', () => {
    const table = readFileSync(
      'node_modules/react-native-enriched-markdown/android/src/main/java/com/swmansion/enriched/markdown/segments/TableContainerView.kt',
      'utf8',
    );
    expect(table).toContain('ViewCompat.setScreenReaderFocusable(this, true)');
    expect(table).not.toContain('isScreenReaderFocusable = true');
  });
});
