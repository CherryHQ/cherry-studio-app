import { readFileSync } from 'node:fs';

describe('react-native-enriched-markdown iOS patch', () => {
  test('keeps native inline icon bytes in the public, normalized, and generated prop contracts', () => {
    const patch = readFileSync(
      `${process.cwd()}/patches/react-native-enriched-markdown@1.2.0.patch`,
      'utf8',
    );
    expect(patch).toContain('icon?: string;');
    expect(patch).toContain("icon: override.icon ?? ''");
    expect(patch).toContain('iconTint: boolean;');
    expect(patch).toContain('newVariant.icon != oldVariant.icon');
    expect(patch).toContain('variant.getString("icon")');
  });

  test.each([
    'src/EnrichedMarkdownTextInputNativeComponent.ts',
    'lib/module/EnrichedMarkdownTextInputNativeComponent.ts',
    'lib/typescript/src/EnrichedMarkdownTextInputNativeComponent.d.ts',
  ])('ships inline icon fields in %s for React Native codegen', (specPath) => {
    const spec = readFileSync(
      `${process.cwd()}/node_modules/react-native-enriched-markdown/${specPath}`,
      'utf8',
    );
    expect(spec).toContain('icon: string;');
    expect(spec).toContain('iconTint: boolean;');
  });

  test('limits attachments to the leading object character and clears their old formatting', () => {
    const patch = readFileSync(
      `${process.cwd()}/patches/react-native-enriched-markdown@1.2.0.patch`,
      'utf8',
    );
    expect(patch).toContain('[storage.string characterAtIndex:iconIndex] == 0xFFFC');
    expect(patch).toContain('value:attachment range:NSMakeRange(iconIndex, 1)');
    expect(patch).toContain(
      'ENRMRemoveAttributeIfPresent(textStorage, NSAttachmentAttributeName, scopeRange, changed);',
    );
    expect(patch).toContain("spannable[range.start] != '\\uFFFC'");
    expect(patch).toContain('if (span is InputLinkIconSpan) range.start + 1 else range.end');
    expect(patch).toContain('InputLinkIconSpan::class.java');
  });
  test('updates placeholder visibility while text is composing', () => {
    const patch = readFileSync(
      `${process.cwd()}/patches/react-native-enriched-markdown@1.2.0.patch`,
      'utf8',
    );

    expect(patch).toContain(
      'if (_editSession.isComposing) {\n+    [self updatePlaceholderVisibility];\n     return;',
    );
  });

  // Upstream 1.1.1+ ships both list-marker fixes the patch used to carry.
  test('relies on upstream grapheme-cluster anchors and emoji-safe list marker metrics', () => {
    const patch = readFileSync(
      `${process.cwd()}/patches/react-native-enriched-markdown@1.2.0.patch`,
      'utf8',
    );
    const ios = `${process.cwd()}/node_modules/react-native-enriched-markdown/ios`;

    expect(patch).not.toContain('a/ios/renderer/ListItemRenderer.m');
    expect(patch).not.toContain('a/ios/utils/ListMarkerDrawer.m');
    expect(readFileSync(`${ios}/renderer/ListItemRenderer.m`, 'utf8')).toContain(
      'const NSRange anchorRange = [string rangeOfComposedCharacterSequenceAtIndex:anchorLocation];',
    );
    expect(readFileSync(`${ios}/utils/ListMarkerDrawer.m`, 'utf8')).toContain(
      'if (!font || [font.fontName isEqualToString:kAppleColorEmojiFontName])',
    );
  });
});

describe('react-native-enriched-markdown Android input patch', () => {
  const inputRoot = `${process.cwd()}/node_modules/react-native-enriched-markdown/android/src/main/java/com/swmansion/enriched/markdown/input`;
  const input = readFileSync(`${inputRoot}/EnrichedMarkdownTextInputView.kt`, 'utf8');

  // Installed-source upgrade guards. Jest cannot execute Android Editor's reentrant
  // selection callbacks; these do not establish recovery on a device.
  test('APP-A and Play 0.7.0 touch guards consume only known Editor and ArrowKeyMovementMethod crashes', () => {
    const touch = input
      .split('override fun onTouchEvent(ev: MotionEvent): Boolean {')[1]
      ?.split('override fun performClick()')[0];

    expect(touch).toMatch(
      /return try\s*\{\s*super\.onTouchEvent\(ev\)\s*\} catch \(e: NullPointerException\)/,
    );
    expect(touch).toMatch(
      /val top = e\.stackTrace\.firstOrNull\(\) \?: throw e\s*val isEditorClass =\s*top\.className == "android\.widget\.Editor" \|\| top\.className\.startsWith\("android\.widget\.Editor\\\$"\)\s*if \(!isEditorClass \|\|\s*\(top\.methodName != "updateCursorPosition" && top\.methodName != "selectCurrentWordAndStartDrag"\)\s*\)\s*\{\s*throw e\s*\}/,
    );
    expect(touch).toMatch(
      /\} catch \(e: IndexOutOfBoundsException\)\s*\{\s*val stackTrace = e\.stackTrace\s*val top = stackTrace\.firstOrNull\(\) \?: throw e/,
    );
    expect(touch).toContain('top.className == "android.text.SpannableStringBuilder"');
    expect(touch).toContain('top.methodName == "checkRange"');
    expect(touch).toContain(
      'it.className == "android.text.Selection" && it.methodName == "setSelection"',
    );
    expect(touch).toContain(
      'frame.className == "android.text.method.ArrowKeyMovementMethod" && frame.methodName == "onTouchEvent"',
    );
    expect(touch).toContain('arrowKeyIndex > selectionIndex');
    expect(touch).toContain(
      'frame.className in editableClasses || frame.className == "androidx.emoji2.text.SpannableBuilder"',
    );
    expect(touch).toMatch(
      /if \(!isArrowKeyInvalidSelection\)\s*\{\s*throw e\s*\}\s*Log\.w\(TAG, "Framework selection offset unavailable during touch", e\)\s*\/\/[^\n]+\s*true\s*\}/,
    );
    expect(touch).toMatch(
      /Log\.w\(TAG, "Framework cursor layout unavailable during touch", e\)\s*\/\/[^\n]+\s*true/,
    );
  });

  test('APP-R and APP-G consume only the two known framework long-press null pointers', () => {
    const longPress = input
      .split('override fun performLongClick(): Boolean =')[1]
      ?.split('override fun scrollTo(')[0];

    expect(longPress).toMatch(
      /try\s*\{\s*super\.performLongClick\(\)\s*\} catch \(e: NullPointerException\)/,
    );
    expect(longPress).toMatch(
      /val top = e\.stackTrace\.firstOrNull\(\)\s*(?:\/\/[^\n]*\n\s*)*if \(top == null \|\| !top\.className\.startsWith\("android.widget.Editor"\) \|\|\s*\(top\.methodName != "performLongClick" && top\.methodName != "selectCurrentWordAndStartDrag"\)\s*\)\s*\{\s*throw e\s*\}/,
    );
    // A handled long press must not dispatch an extra click on ACTION_UP.
    expect(longPress).toMatch(/Log\.w\([^\n]+\)\s*true\s*\}/);
  });

  test('re-measures the field once via upstream applyFormatting after an insert that suppresses the text watcher', () => {
    const replaceRange = input
      .split('private inline fun replaceTextInRange(')[1]
      ?.split('fun applyFormatting()')[0];
    const applyFormatting = input
      .split('fun applyFormatting() {')[1]
      ?.split('private fun updateMinimumFontMetrics()')[0];
    const applyFormattingAndEmit = input
      .split('private fun applyFormattingAndEmit() {')[1]
      ?.split('private fun emitSelectionIfChanged()')[0];

    expect(replaceRange).toContain('applyFormattingAndEmit()');
    expect(replaceRange).not.toContain('layoutManager.invalidateLayout()');
    expect(applyFormattingAndEmit).toContain('applyFormatting()');
    expect(applyFormatting).toContain('layoutManager.invalidateLayout()');
  });

  test('measures an immutable snapshot instead of the live Editable', () => {
    const measurement = readFileSync(`${inputRoot}/layout/InputMeasurementStore.kt`, 'utf8');
    expect(measurement).toContain('val textSnapshot = text?.let { SpannedString(it) }');
    expect(measurement).toContain('text = textSnapshot,');
    expect(measurement).toContain('val size = measure(cachedWidth, input)');
    expect(measurement).toContain(
      'data.replace(id, value, value.copy(cachedWidth = width, cachedSize = size))',
    );
  });
});
