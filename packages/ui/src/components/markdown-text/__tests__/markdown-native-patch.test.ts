import { readFileSync } from 'node:fs';

const patch = readFileSync(
  `${process.cwd()}/patches/react-native-enriched-markdown@1.2.0.patch`,
  'utf8',
);

// Source wiring only: R8-enabled builds still need device acceptance.
describe('native Markdown display math shrinking rules', () => {
  test('keeps the class and members loaded by reflection for display math', () => {
    const androidRoot = `${process.cwd()}/node_modules/react-native-enriched-markdown/android`;
    const viewCreators = readFileSync(
      `${androidRoot}/src/main/java/com/swmansion/enriched/markdown/segments/SegmentViewCreators.kt`,
      'utf8',
    );
    const mathClass = viewCreators.match(/Class\.forName\("([^"]+\.MathContainerView)"\)/)?.[1];

    expect(mathClass).toBeDefined();
    expect(readFileSync(`${androidRoot}/consumer-rules.pro`, 'utf8')).toContain(
      `-keep class ${mathClass} { *; }`,
    );
  });
});

describe('native Markdown Android math overflow patch', () => {
  const androidRoot = 'node_modules/react-native-enriched-markdown/android';
  const sourceRoot = `${androidRoot}/src/main/java/com/swmansion/enriched/markdown`;

  test('uses one display math measurement for the root and blockquotes', () => {
    const store = readFileSync(`${sourceRoot}/MeasurementStore.kt`, 'utf8');
    const quote = readFileSync(`${sourceRoot}/segments/BlockquoteContainerView.kt`, 'utf8');
    const measureMathSegmentHeights = store
      .split('internal fun measureMathSegmentHeights(')[1]
      ?.split('private fun ')[0];

    expect(measureMathSegmentHeights).toMatch(
      /mode = MathRenderMode\.Display[^]*?measureMathOnMainThread\(context, mathRequests\)/,
    );
    expect(store).toContain(
      'measureMathSegmentHeights(context, renderedSegments, style.mathStyle)',
    );
    expect(quote).toContain(
      'MeasurementStore.measureMathSegmentHeights(context, rendered, config.mathStyle)',
    );
    expect(quote).toContain('mathHeightForIndex = { index -> mathHeightByIndex[index] ?: 0f }');
    expect(quote).not.toContain('estimateMathHeight');
  });

  test('retains the Android display math view and measurement helper during shrinking', () => {
    const rules = readFileSync(`${androidRoot}/consumer-rules.pro`, 'utf8');
    expect(rules).toContain(
      '-keep class com.swmansion.enriched.markdown.segments.MathContainerView { *; }',
    );
    expect(rules).toContain(
      '-keep class com.swmansion.enriched.markdown.spans.MathMeasureHelper { *; }',
    );
  });

  test('promotes isolated paragraph and list math while preserving list structure', () => {
    const segments = readFileSync(`${sourceRoot}/segments/MarkdownSegment.kt`, 'utf8');

    expect(segments).toContain('children[index].type == NodeType.LatexMathDisplay');
    expect(segments).toContain(
      'val parts = if (preserveTaskOrder) null else splitMathChildren(child)',
    );
    expect(segments).toContain('val parts = if (preserveTaskOrder) null else splitList(child)');
    expect(segments).toContain('getAttribute("tight") == "true"');
    expect(segments).toContain('if (containsTaskItem(list)) return null');
    expect(segments).toContain('hasTaskBefore && hasTaskAfter[index]');
    expect(segments).not.toContain('hasTaskAfterInRun');
    expect(segments).toContain('node.type != NodeType.Paragraph');
    expect(segments).toContain(
      'list.attributes + ("start" to (baseStart + startIndex).toString())',
    );
    expect(segments).toContain('MarkdownASTNode(NodeType.Text, content = "\\u200B")');
  });

  test('cancels pending drawer swipes on overflowing Android math containers', () => {
    const mathContainer = readFileSync(
      `${androidRoot}/src/math/java/com/swmansion/enriched/markdown/segments/MathContainerView.kt`,
      'utf8',
    );
    expect(mathContainer).toMatch(
      /override fun dispatchTouchEvent\(event: MotionEvent\): Boolean \{\s*if \(\s*event\.actionMasked == MotionEvent\.ACTION_DOWN &&\s*\(scrollView\.canScrollHorizontally\(-1\) \|\| scrollView\.canScrollHorizontally\(1\)\)\s*\) \{[^}]*parent\?\.requestDisallowInterceptTouchEvent\(true\)\s*parent\?\.requestDisallowInterceptTouchEvent\(false\)\s*\}\s*return super\.dispatchTouchEvent\(event\)\s*\}/,
    );
  });
});

describe('native Markdown Android text selection patch', () => {
  test('releases parent interception only when the Markdown text view owns the lock', () => {
    const textView = readFileSync(
      'node_modules/react-native-enriched-markdown/android/src/main/java/com/swmansion/enriched/markdown/EnrichedMarkdownInternalText.kt',
      'utf8',
    );

    expect(textView).toContain('private var parentInterceptDisallowed = false');
    expect(textView).toContain('if (parentInterceptDisallowed');
    expect(textView).not.toContain('reallowParentInterceptIfLinkReleased');
  });
});

// Native-source patch guards; rendering and gestures still need device acceptance.
describe('native Markdown code-block menu patch', () => {
  test('cancels ancestor recognizers before presenting the code menu', () => {
    const codeBlockPatch = patch
      .split(
        '+++ b/android/src/main/java/com/swmansion/enriched/markdown/segments/CodeBlockContainerView.kt',
      )[1]
      ?.split('diff --git ')[0];
    expect(codeBlockPatch).toMatch(
      / if \(!dynamicProps\.enableBlockContextMenu \|\| pending\) return false\n\+    anchor\.parent\?\.requestDisallowInterceptTouchEvent\(true\)\n     ContextMenuPopup\.show\(anchor, this\)/,
    );
  });
});

describe('native Markdown table interaction patch', () => {
  test('reserves touches on the Android table grid and releases parent interception before cell dispatch', () => {
    const table = readFileSync(
      `${process.cwd()}/node_modules/react-native-enriched-markdown/android/src/main/java/com/swmansion/enriched/markdown/segments/TableContainerView.kt`,
      'utf8',
    );
    const grid = table.split('private class GridContainerView(')[1]?.split('private class ')[0];
    expect(grid).toMatch(
      /if \(event\.actionMasked == MotionEvent\.ACTION_DOWN\) \{[^}]*requestDisallowInterceptTouchEvent\(true\)\s+parent\?\.requestDisallowInterceptTouchEvent\(false\)\s*\}\s*return super\.dispatchTouchEvent\(event\)/,
    );
  });

  test('preserves the upstream iOS table copy menu and restricts gestures without duplicate delegates', () => {
    const grid = readFileSync(
      'node_modules/react-native-enriched-markdown/ios/segments/ENRMTableIOSGridView.m',
      'utf8',
    );
    expect(patch).not.toContain('-  [_gridContainer addInteraction:contextMenu];');
    expect(
      grid.match(/@interface ENRMTableIOSGridView \(\) <UIGestureRecognizerDelegate>/g),
    ).toHaveLength(1);
    expect(
      grid.match(
        /- \(BOOL\)gestureRecognizer:\(UIGestureRecognizer \*\)gestureRecognizer shouldReceiveTouch:\(UITouch \*\)touch/g,
      ),
    ).toHaveLength(1);
    const tableShouldReceive = grid
      .split(
        '- (BOOL)gestureRecognizer:(UIGestureRecognizer *)gestureRecognizer shouldReceiveTouch:',
      )[1]
      ?.split('- (void)handleLongPress:')[0];
    expect(grid).not.toContain('linkURLAtPoint:');
    expect(tableShouldReceive).toContain('ENRMTableIOSItemHit *hit = [self itemAtPoint:point];');
    expect(tableShouldReceive).toMatch(/if\s*\(!hit\s*\|\|\s*!hit\.hitsGlyph\)\s*return NO;/);
    expect(grid).toContain('NSString *url = [self linkAtPoint:point].url;');
    expect(grid).toContain('return !(self.hasLinkContextMenu && self.hasLinkContextMenu(url));');
  });

  test('adds Android copy actions for the pressed cell and its row', () => {
    const root =
      'node_modules/react-native-enriched-markdown/android/src/main/java/com/swmansion/enriched/markdown';
    const table = readFileSync(root + '/segments/TableContainerView.kt', 'utf8');
    expect(
      table.match(
        /setOnLongClickListener \{ view -> showContextMenu\(view, rowIndex, colIndex\) \}/g,
      ),
    ).toHaveLength(2);
    expect(table).toContain('rowIndex?.let { rows.getOrNull(it) }');
    expect(table).toContain('colIndex?.let { row?.getOrNull(it)?.plainText }');
    expect(table).toContain('row?.joinToString("\\t") { it.plainText }');
    expect(table).toMatch(
      /if \(!cellText\.isNullOrEmpty\(\)\) \{[^]*?dynamicProps\.copyCellLabel[^]*?ClipData\.newPlainText\("Table", cellText\)/,
    );
    expect(table).toMatch(
      /if \(!rowText\.isNullOrEmpty\(\)\) \{[^]*?dynamicProps\.copyRowLabel[^]*?ClipData\.newPlainText\("Table", rowText\)/,
    );
    expect(table).toContain('dynamicProps.copyLabel)');
    expect(table).toContain('dynamicProps.copyAsMarkdownLabel)');
    expect(table).toContain('anchor.parent?.requestDisallowInterceptTouchEvent(true)');

    const manager = readFileSync(root + '/utils/common/MarkdownViewManagerUtils.kt', 'utf8');
    const view = readFileSync(root + '/EnrichedMarkdown.kt', 'utf8');
    for (const label of ['copyCellLabel', 'copyRowLabel']) {
      expect(manager).toContain('value.getString("' + label + '")');
      expect(view).toContain('dynamicProps.' + label + ' = config.' + label);
    }
  });

  test('uses the displayed iOS cell and copies the row in table order', () => {
    const root = 'node_modules/react-native-enriched-markdown/ios';
    const table = readFileSync(root + '/segments/TableContainerView.m', 'utf8');
    expect(table).toContain(
      '_gridColumnsAreRTL = _resolvedLayoutDirection == NSWritingDirectionRightToLeft',
    );
    expect(table).toContain('cellTexts.reverseObjectEnumerator.allObjects');
    expect(table).toContain('_colWidths.reverseObjectEnumerator.allObjects');
    expect(table).toContain(
      '_gridColumnsAreRTL ? _colWidths.count - 1 - visualIndex : visualIndex',
    );
    expect(table).toContain('[self rowIndexAtGridY:location.y]');
    expect(table).toContain('[self columnIndexAtGridX:location.x]');
    expect(table).toContain('row[columnIndex].plainText');
    expect(table).toContain('ENRMTablePlainTextForRow(row)');
    expect(table).toContain('componentsJoinedByString:@"\\t"');
    expect(table).toMatch(
      /if \(cellText\.length > 0\) \{[^]*?menuCopyCellLabel[^]*?copyStringToPasteboard\(cellText\)/,
    );
    expect(table).toMatch(
      /if \(rowText\.length > 0\) \{[^]*?menuCopyRowLabel[^]*?copyStringToPasteboard\(rowText\)/,
    );
    expect(table).toContain('[actions addObjectsFromArray:@[ copyPlainText, copyMarkdown ]]');

    const view = readFileSync(root + '/EnrichedMarkdown.mm', 'utf8');
    const labels = readFileSync(root + '/segments/ENRMDynamicBlockProps.h', 'utf8');
    for (const action of ['Cell', 'Row']) {
      expect(labels).toContain('getter=menuCopy' + action + 'Label');
      expect(view).toContain('newViewProps.selectionMenuConfig.copy' + action + 'Label.c_str()');
    }
  });

  test('keeps overflowing iOS tables out of the branch that resets their scroll offset', () => {
    expect(patch).toContain(
      '-  BOOL tableOverflows = (overhang > 0 && _totalTableWidth > containerWidth);',
    );
    expect(patch).toContain('+  BOOL tableOverflows = (_totalTableWidth > containerWidth);');
  });

  test('initializes overflowing RTL iOS tables at the right edge', () => {
    expect(patch).toContain(
      '+    if (containerWidth > 0 &&\n' +
        '+        (!_hasInitializedOverflowOffset || _lastOverflowOffsetWasRTL != _gridColumnsAreRTL || insetChanged)) {\n' +
        '+      _scrollView.contentOffset = CGPointMake(_gridColumnsAreRTL ? (_totalTableWidth - containerWidth + overhang) : -overhang, 0);',
    );
  });

  test('reveals native horizontal scroll indicators for overflowing tables', () => {
    expect(patch).toContain('+  _scrollView.showsHorizontalScrollIndicator = tableOverflows;');
    expect(patch).toContain('+    [_scrollView flashScrollIndicators];');
    expect(patch).toContain('+      isScrollbarFadingEnabled = false');
  });
});

describe('Markdown table copy menu labels', () => {
  const root = 'node_modules/react-native-enriched-markdown';

  test.each(['src/native/EnrichedMarkdownText.tsx', 'lib/module/native/EnrichedMarkdownText.js'])(
    'normalizes labels before crossing into native code from %s',
    (file) => {
      const source = readFileSync(root + '/' + file, 'utf8');
      expect(source).toContain(
        "copyCellLabel: selectionMenuConfig?.copyCell?.label ?? 'Copy Cell'",
      );
      expect(source).toContain("copyRowLabel: selectionMenuConfig?.copyRow?.label ?? 'Copy Row'");
      expect(source).toContain('selectionMenuConfig: normalizedSelectionMenuConfig');
    },
  );

  test.each(['src/types/MarkdownTextProps.ts', 'lib/typescript/src/types/MarkdownTextProps.d.ts'])(
    'exposes optional public options in %s',
    (file) => {
      const source = readFileSync(root + '/' + file, 'utf8');
      expect(source).toMatch(/copyCell\?: \{\s*label\?: string;?\s*\};/);
      expect(source).toMatch(/copyRow\?: \{\s*label\?: string;?\s*\};/);
    },
  );

  test.each(['EnrichedMarkdownNativeComponent', 'EnrichedMarkdownTextNativeComponent'])(
    'ships matching native label types for %s',
    (component) => {
      for (const file of [
        'src/' + component + '.ts',
        'lib/module/' + component + '.ts',
        'lib/typescript/src/' + component + '.d.ts',
      ]) {
        const source = readFileSync(root + '/' + file, 'utf8');
        expect(source).toContain('copyCellLabel: string;');
        expect(source).toContain('copyRowLabel: string;');
      }
    },
  );

  test('keeps table copy labels out of the text-input native spec', () => {
    for (const file of [
      'src/EnrichedMarkdownTextInputNativeComponent.ts',
      'lib/module/EnrichedMarkdownTextInputNativeComponent.ts',
      'lib/typescript/src/EnrichedMarkdownTextInputNativeComponent.d.ts',
    ]) {
      const source = readFileSync(root + '/' + file, 'utf8');
      expect(source).not.toMatch(/copy(?:Cell|Row)Label/);
    }
  });

  test('passes the product translations into the shared renderer', () => {
    const product = readFileSync(
      'src/frontend/components/MarkdownText/components/MarkdownText.tsx',
      'utf8',
    );
    const shared = readFileSync(
      'packages/ui/src/components/markdown-text/components/markdown-text.tsx',
      'utf8',
    );
    for (const action of ['copyCell', 'copyRow']) {
      expect(product).toContain(action + ": t('common." + action + "')");
      expect(shared).toContain(action + '?: string');
      expect(shared).toContain('{ label: selectionMenuLabels.' + action + ' }');
    }
    expect(product).toContain('selectionMenuLabels={config.selectionMenuLabels}');
    expect(shared).toContain('selectionMenuConfig={selectionMenuConfig}');
  });
});

describe('native Markdown streaming work patch', () => {
  const streamingPatch = patch
    .split('+++ b/android/src/main/java/com/swmansion/enriched/markdown/EnrichedMarkdown.kt')[1]
    ?.split('diff --git ')[0];

  test('coalesces native work before submitting another full render', () => {
    expect(streamingPatch).toContain('+    if (renderInFlight) {');
    expect(streamingPatch).toContain('+      renderRequested = true');
    expect(streamingPatch).toContain('+      return');
    expect(streamingPatch).toContain('+          if (renderRequested) scheduleRender()');
    expect(streamingPatch).toContain('+    renderRequested = false');
  });

  test('releases the render slot when the worker throws an Error', () => {
    expect(streamingPatch).not.toMatch(/^[ +]\s+\} catch \(e: Exception\) \{$/m);
    expect(streamingPatch).toMatch(
      /\+ {6}\} catch \(e: Throwable\) \{\n(?:\+[^\n]*\n)*?\+ {6}\}\n[ +]\n\+ {6}mainHandler\.post \{\n\+ {8}renderInFlight = false\n/,
    );
  });

  test('allows repaired suffix changes within the native view generation', () => {
    expect(streamingPatch).toContain('+            job.isStreaming && streamingAnimation &&');
    expect(streamingPatch).not.toContain('currentMarkdown.startsWith(markdown)');
    expect(streamingPatch).toContain(
      '+          if (job.generation == streamingGeneration && (renderId == currentRenderId || compatibleStream)) {',
    );
    expect(streamingPatch).toContain('+    val flags: Md4cFlags,');
  });

  test('schedules and remeasures status-only finalization while invalidating old jobs', () => {
    expect(streamingPatch).toContain('+      streamingGeneration++');
    expect(streamingPatch).toContain('dirtyFlags += DirtyFlag.FORCE_HEIGHT');
    expect(streamingPatch).toContain('renderPending = true');
    expect(streamingPatch).toContain('+    val generation: Long,');
    expect(streamingPatch).toContain('+    if (forceHeight && !forcedHeight) {');
    expect(streamingPatch).toContain('+      MeasurementStore.invalidate(id)');
    expect(streamingPatch).toContain('+      requestFabricHeightRecalculation()');
    expect(streamingPatch).toContain(
      '+    state.putInt("forceHeightRecalculationCounter", ++forceHeightRecalculationCounter)',
    );
    expect(streamingPatch).toContain('+    wrapper.updateState(state)');
  });

  test('invalidates in-flight streaming jobs and recreates StyleConfig when dynamic style maps change', () => {
    const view = readFileSync(
      'node_modules/react-native-enriched-markdown/android/src/main/java/com/swmansion/enriched/markdown/EnrichedMarkdown.kt',
      'utf8',
    );
    for (const setter of ['setImageRequestHeaders', 'setImageSources', 'setLinkPillContent']) {
      const body = view.split(`fun ${setter}(`)[1]?.split('\n  fun ')[0];
      expect(body).toContain('streamingGeneration++');
      expect(body).toContain('recreateStyleConfig()');
      expect(body).not.toMatch(
        /markdownStyle\?\.(?:imageRequestHeaders|imageSourceOverrides|linkPillContent)\s*=/,
      );
    }
    expect(view).toContain('imageRequestHeaders == job.imageRequestHeaders');
    expect(view).toContain('imageSourceOverrides == job.imageSources');
    expect(view).toContain('linkPillContent == job.linkPillContent');
  });

  const root = 'node_modules/react-native-enriched-markdown';
  const ios = readFileSync(root + '/ios/EnrichedMarkdown.mm', 'utf8');
  const android = readFileSync(
    root + '/android/src/main/java/com/swmansion/enriched/markdown/EnrichedMarkdown.kt',
    'utf8',
  );

  test('keeps streaming filters without fading readable text, rows or whole blocks back in', () => {
    expect(ios).toContain('ENRMRenderableMarkdownForStreaming');
    expect(android).toContain('StreamingMarkdownFilter.renderableMarkdownForStreaming');
    for (const source of [ios, android]) {
      expect(source).not.toMatch(/TailFadeInAnimator|animateNewRows|view\.alpha = 0/);
    }
  });

  test('iOS coalesces only text changes and drains the newest input even on a parse failure', () => {
    expect(ios).toContain('_streamRenderInFlight && !(_dirtyFlags & ENRMDirtyRender)');
    expect(ios).toContain('if (renderedSegments)');
    expect(ios).toContain('[self renderMarkdownContent:self->_cachedMarkdown]');
    expect(ios).toMatch(/\[_renderCoordinator invalidate\];\s+_streamRenderInFlight = NO;/);
  });

  test('Android distinguishes failed rendering from an intentional empty document', () => {
    expect(android).toContain('if (renderableMarkdown.isEmpty())');
    expect(android).toContain(
      'renderedSegments?.let { applyRenderedSegments(it, hasPendingCodeBlock, renderId) }',
    );
  });
});

test('ships Android split measurement with the same text layout inputs as the rendered views', () => {
  const androidRoot =
    'node_modules/react-native-enriched-markdown/android/src/main/java/com/swmansion/enriched/markdown';
  const paint = readFileSync(`${androidRoot}/utils/text/extensions/TextPaintExtensions.kt`, 'utf8');
  const setup = readFileSync(`${androidRoot}/utils/text/view/TextViewSetup.kt`, 'utf8');
  const measurer = readFileSync(`${androidRoot}/segments/SegmentHeightMeasurer.kt`, 'utf8');
  const measurement = readFileSync(`${androidRoot}/MeasurementStore.kt`, 'utf8');
  const view = readFileSync(`${androidRoot}/EnrichedMarkdown.kt`, 'utf8');

  expect(paint).toContain('typefaceCache = ConcurrentHashMap<String, Typeface>()');
  expect(paint).toContain('fontWeightCache = ConcurrentHashMap<String, Int>()');
  expect(setup).toContain('internal fun wrapInsertionOrderedSpannable(');
  expect(measurer).toContain('val wrappedText = wrapInsertionOrderedSpannable(text)');
  expect(measurer).toContain('density = context.resources.displayMetrics.density');
  expect(measurement).toContain('val paint =\n      TextPaint(Paint.ANTI_ALIAS_FLAG)');
  expect(measurement).not.toMatch(/private val measure(?:Paint|Renderer)/);
  expect(measurement).toContain('wrapInsertionOrderedSpannable(text ?: "")');
  expect(measurement).toContain('style.paragraphStyle.fontSize,');
  expect(measurement).toContain('private data class SplitHeightOverride(');
  expect(view).toContain(
    'syncRenderedHeightWithFabric(alreadyForcingHeight = forcedHeight || forceHeight, postStateUpdate = false)',
  );
  expect(view).toContain(
    'syncRenderedHeightWithFabric(alreadyForcingHeight = false, postStateUpdate = true)',
  );
  expect(view).toContain('MeasurementStore.storeSplitHeight(');
  expect(view).toMatch(
    /fun setMarkdownStyle\([\s\S]*?if \(markdownStyle == newConfig\) return\n\s+styleFingerprint = MeasurementStore\.computeLayoutStyleFingerprint\(style\)\n\s+MeasurementStore\.clearSplitHeight\(id\)/,
  );
  expect(view).toMatch(
    /if \(!alreadyForcingHeight && stateWrapper == null\) return[\s\S]*?MeasurementStore\.storeSplitHeight\(/,
  );
});

test('ships the Android rich-text clipboard fallback without falling back to TextView after failure', () => {
  const androidRoot =
    'node_modules/react-native-enriched-markdown/android/src/main/java/com/swmansion/enriched/markdown';
  const selection = readFileSync(`${androidRoot}/utils/text/view/SelectionActionMode.kt`, 'utf8');
  const textView = readFileSync(
    `${androidRoot}/accessibility/AccessibleMarkdownTextView.kt`,
    'utf8',
  );

  expect(selection).toContain('SelectionCopyFormat.PLAIN -> copyWithHTML(start, end)');
  expect(selection).toContain('if (copySelection(plainText, html, clipboard::setPrimaryClip))');
  expect(selection).toContain('error is RuntimeException');
  expect(selection).toContain('notifyClipboardWriteFailed()');
  expect(selection).toContain('return SelectionCopyResult.Failed');

  const menuItem = textView
    .split('override fun onTextContextMenuItem(id: Int): Boolean {')[1]
    ?.split('override fun setText(')[0];
  expect(menuItem).toContain(
    'when (copySelectionResult(SelectionCopyFormat.PLAIN, onSelectionCopyCallback))',
  );
  expect(menuItem).toContain('SelectionCopyResult.Failed -> true');
  expect(menuItem).toContain('SelectionCopyResult.Empty -> super.onTextContextMenuItem(id)');
});

// Native-source patch guards; iOS UIKit gesture arbitration still needs rebuilt-client device acceptance.
describe('native Markdown iOS content tap arbitration patch', () => {
  const iosRoot = 'node_modules/react-native-enriched-markdown/ios';

  test('gates iOS content tap recognizers directly inside each tap-registration site', () => {
    const markdownText = readFileSync(`${iosRoot}/EnrichedMarkdownText.mm`, 'utf8');
    const markdown = readFileSync(`${iosRoot}/EnrichedMarkdown.mm`, 'utf8');
    const blockquote = readFileSync(`${iosRoot}/segments/ENRMBlockquoteContainerView.mm`, 'utf8');
    const dynamicProps = readFileSync(`${iosRoot}/segments/ENRMDynamicBlockProps.h`, 'utf8');
    const textHitTest = readFileSync(`${iosRoot}/utils/ENRMTextHitTest.m`, 'utf8');
    const linkTapUtils = readFileSync(`${iosRoot}/utils/LinkTapUtils.m`, 'utf8');
    const taskTapUtils = readFileSync(`${iosRoot}/utils/TaskListTapUtils.m`, 'utf8');
    const tableGrid = readFileSync(`${iosRoot}/segments/ENRMTableIOSGridView.m`, 'utf8');
    const tableContainer = readFileSync(`${iosRoot}/segments/TableContainerView.m`, 'utf8');
    const backgroundPressSwift = readFileSync(
      'packages/ui/ios/background-press-view.swift',
      'utf8',
    );

    const setupTextView = markdownText
      .split('- (void)setupTextView\n{')[1]
      ?.split('- (void)renderMarkdownContent:')[0];
    const createSegmentText = markdown
      .split('- (EnrichedMarkdownInternalText *)createTextViewForRenderedSegment:')[1]
      ?.split('- (TableContainerView *)createTableViewForSegment:')[0];
    const attachBlockquoteTap = blockquote
      .split('- (void)attachLinkTapToTextView:')[1]
      ?.split('- (void)handleTextTap:')[0];

    const markdownTextHelper = markdownText
      .split('- (BOOL)hasTextViewTapActionAtPoint:')[1]
      ?.split('- (facebook::react::SharedTouchEventEmitter)touchEventEmitterAtPoint:')[0];
    const markdownTextTouch = markdownText
      .split('gestureRecognizer:(UIGestureRecognizer *)gestureRecognizer shouldReceiveTouch:')[1]
      ?.split('#pragma mark -')[0];
    const markdownHelper = markdown
      .split('- (BOOL)hasTextViewTapAction:')[1]
      ?.split('- (facebook::react::SharedTouchEventEmitter)touchEventEmitterAtPoint:')[0];
    const markdownTouch = markdown
      .split('gestureRecognizer:(UIGestureRecognizer *)gestureRecognizer shouldReceiveTouch:')[1]
      ?.split('// TODO: Remove API_AVAILABLE')[0];
    const blockquoteTouch = blockquote
      .split('gestureRecognizer:(UIGestureRecognizer *)gestureRecognizer shouldReceiveTouch:')[1]
      ?.split('- (CGFloat)measureHeight:')[0];

    expect(setupTextView).toMatch(
      /tapRecognizer\.name = @"ENRMContentTap";\s*tapRecognizer\.delegate = self;/,
    );
    expect(createSegmentText).toMatch(
      /tapRecognizer\.name = @"ENRMContentTap";\s*tapRecognizer\.delegate = self;/,
    );
    expect(attachBlockquoteTap).toMatch(/tap\.name = @"ENRMContentTap";\s*tap\.delegate = self;/);

    for (const source of [markdownText, markdown, blockquote]) {
      expect(source).toContain('UIGestureRecognizerDelegate>');
    }
    for (const body of [markdownTextTouch, markdownTouch, blockquoteTouch]) {
      expect(body).toMatch(
        /if\s*\(!\[gestureRecognizer\.name isEqualToString:@"ENRMContentTap"\]\)\s*\{\s*return YES;/,
      );
    }
    expect(markdownTextHelper).toContain(
      'isPointOnTextTapAction(_textView, point, _enableTaskListItemToggle ? _config : nil, YES, _enableImagePress,',
    );
    expect(markdownTextHelper).toContain(
      '_enableCodeBlockPress && noSelection, _enableTextPress && noSelection);',
    );
    expect(markdownText).toContain('if ([self hasTextViewTapActionAtPoint:textViewPoint])');
    expect(markdownTextTouch).toContain(
      'return [self hasTextViewTapActionAtPoint:[touch locationInView:textView]];',
    );
    expect(markdownHelper).toContain(
      'isPointOnTextTapAction(textView, point, _enableTaskListItemToggle ? _config : nil, YES, _enableImagePress, NO,',
    );
    expect(markdownHelper).toContain('_enableTextPress && noSelection);');
    expect(markdown).toContain(
      'if ([self hasTextViewTapAction:textSegment.textView atPoint:segmentPoint])',
    );
    expect(markdownTouch).toContain(
      'return [self hasTextViewTapAction:textView atPoint:[touch locationInView:textView]];',
    );
    expect(blockquoteTouch).toContain(
      'isPointOnTextTapAction(textView, [touch locationInView:textView], nil, NO, allowImagePress, NO,',
    );
    expect(blockquoteTouch).toContain('allowTextPress && textView.selectedRange.length == 0);');

    expect(dynamicProps).toContain('@property (nonatomic, assign) BOOL enableImagePress;');
    expect(dynamicProps).toContain('@property (nonatomic, assign) BOOL enableTextPress;');
    expect(markdown).toContain(
      '_dynamicBlockProps.enableImagePress = newViewProps.enableImagePress;',
    );
    expect(markdown).toContain(
      '_dynamicBlockProps.enableTextPress = newViewProps.enableTextPress;',
    );
    expect(blockquoteTouch).toContain('self.dynamicProps ? self.dynamicProps.enableImagePress');
    expect(blockquoteTouch).toContain('self.dynamicProps ? self.dynamicProps.enableTextPress');

    const checkboxAttributesBody = taskTapUtils
      .split('static BOOL taskListCheckboxAttributesAtPoint(')[1]
      ?.split('BOOL isPointOnTaskListCheckbox(')[0];
    const checkboxHelperBody = taskTapUtils
      .split('BOOL isPointOnTaskListCheckbox(')[1]
      ?.split('TaskListHitTestResult taskListHitTestWithConfig(')[0];
    expect(checkboxAttributesBody).toContain('ListItemMarkerStartAttribute');
    expect(checkboxAttributesBody).toContain('paragraphRangeForRange:');
    expect(checkboxAttributesBody).toContain('lineFragmentRectForGlyphAtIndex:firstGlyph');
    expect(checkboxAttributesBody).toContain('CGFloat centerY = baselineY - capHalf;');
    expect(checkboxAttributesBody).toContain('checkboxSize > 0');
    expect(checkboxHelperBody).toContain('taskListCheckboxAttributesAtPoint(');
    expect(checkboxHelperBody).not.toContain('taskListItemFullRange(');
    expect(taskTapUtils).toContain('taskListHitTestWithConfig(textView, recognizer, config)');

    const textTapActionBody = linkTapUtils.split('BOOL isPointOnTextTapAction(')[1];
    expect(textHitTest).toContain('ENRMCharacterIndexStrictlyAtPoint(');
    expect(textHitTest).toContain('CGRectContainsPoint(glyphRect, adjusted)');
    expect(textHitTest).toContain('return ENRMCharacterIndexStrictlyAtPoint(textView, location);');
    expect(linkTapUtils).not.toContain('isPointOnInteractiveElement');
    expect(textTapActionBody).toContain(
      'isPointOnTaskListCheckbox(textView, point, taskListConfig)',
    );
    expect(textTapActionBody).toContain(
      'NSUInteger charIndex = ENRMCharacterIndexStrictlyAtPoint(textView, point);',
    );
    expect(textTapActionBody).toMatch(
      /if\s*\(charIndex == NSNotFound\)\s*return NO;[\s\S]*return includeCodeBlock && attrs\[@"codeBlockText"\] != nil;\s*\}/,
    );

    const tableHandleTap = tableGrid
      .split('- (void)handleTap:(UITapGestureRecognizer *)recognizer')[1]
      ?.split('- (BOOL)gestureRecognizer:')[0];
    const tableShouldReceive = tableGrid
      .split(
        '- (BOOL)gestureRecognizer:(UIGestureRecognizer *)gestureRecognizer shouldReceiveTouch:',
      )[1]
      ?.split('- (void)handleLongPress:')[0];
    expect(tableHandleTap).toMatch(/if\s*\(!hit\s*\|\|\s*!hit\.hitsGlyph\)\s*return;/);
    expect(tableGrid).toContain(
      'CGRect tappedGlyphFrame = [layoutManager boundingRectForGlyphRange:NSMakeRange(glyphIndex, 1)',
    );
    expect(tableGrid).toContain(
      'BOOL hitsGlyph = imageURL ? CGRectContainsPoint(frame, local) : CGRectContainsPoint(tappedGlyphFrame, local);',
    );
    expect(tableShouldReceive).toContain('if (!hit || !hit.hitsGlyph)');
    expect(tableShouldReceive).toContain('hit.kind == ENRMTableIOSItemKindImage');
    expect(tableShouldReceive).toContain('!self.isImageTapEnabled || self.isImageTapEnabled()');
    expect(tableContainer).toContain(
      'strongSelf != nil && strongSelf.dynamicProps.enableImagePress && strongSelf.onImagePress != nil',
    );

    const simultaneousBody = backgroundPressSwift
      .split('shouldRecognizeSimultaneouslyWith otherGestureRecognizer: UIGestureRecognizer')[1]
      ?.split('private func isReadOnlyTextViewSingleTap')[0];
    expect(backgroundPressSwift).toContain('shouldRequireFailureOf');
    expect(backgroundPressSwift).toContain(
      'return !isReadOnlyTextViewSingleTap(otherView, otherTap)',
    );
    expect(simultaneousBody).toContain('return isReadOnlyTextViewSingleTap(otherView, otherTap)');
    expect(backgroundPressSwift).toContain('otherTap.name != "ENRMContentTap"');
    expect(backgroundPressSwift).toContain(
      '!textView.isEditable, textView.selectedRange.length > 0',
    );
  });
});
