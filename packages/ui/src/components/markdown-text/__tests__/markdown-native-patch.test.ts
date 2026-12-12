import { readFileSync } from 'node:fs';

const patch = readFileSync(
  `${process.cwd()}/patches/react-native-enriched-markdown@1.1.1.patch`,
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
  test('cancels ancestor recognizers before either code target presents its menu', () => {
    const codeBlockPatch = patch
      .split(
        '+++ b/android/src/main/java/com/swmansion/enriched/markdown/segments/CodeBlockContainerView.kt',
      )[1]
      ?.split('diff --git ')[0];
    expect(codeBlockPatch).toMatch(
      /\+    if \(!dynamicProps\.enableBlockContextMenu \|\| pending \|\| codeBlockStyle\.externalControls\) return false\n(?:\+[^\n]*\n)*\+    anchor\.parent\?\.requestDisallowInterceptTouchEvent\(true\)\n     ContextMenuPopup\.show\(anchor, this\)/,
    );
  });
});

describe('standalone code-block controls patch', () => {
  test('removes the native header from both platforms without changing code extent', () => {
    expect(patch).toContain(
      '+    copyButton.visibility = if (codeBlockStyle.externalControls) View.GONE else View.VISIBLE',
    );
    expect(patch).toContain('+      if (style.externalControls) return 0');
    expect(patch).toContain('+    _copyButton.hidden = [config codeBlockExternalControls];');
    expect(patch).toContain(
      '+  return [_config codeBlockExternalControls] ? 0 : [self contentInset] + _headerLabelLineHeight;',
    );
    expect(patch).toContain('+  CGFloat headerH = [config codeBlockExternalControls]');
  });

  test('disables native menu and accessibility copy actions when the caller owns copying', () => {
    expect(patch).toContain(
      '+    if (!dynamicProps.enableBlockContextMenu || pending || codeBlockStyle.externalControls) return false',
    );
    expect(patch).toContain(
      '+  if (!self.dynamicProps.enableBlockContextMenu || _pending || [_config codeBlockExternalControls]) {',
    );
    expect(patch).toContain(
      '+  if (_pending || [_config codeBlockExternalControls] || self.dynamicProps.menuCopyLabel.length == 0) {',
    );
  });

  // A backing store the size of the whole code is dropped by Core Animation once it is too
  // large, so complete tool output would render blank.
  test('draws iOS code text only around the visible scroll window', () => {
    expect(patch).toContain('+@interface ENRMCodeBlockCanvasView : UIView');
    expect(patch).toContain('+  [self.owner drawCodeInRect:rect canvasOrigin:self.frame.origin];');
    expect(patch).toContain('+  _scrollView.delegate = self;');
    expect(patch).toContain('+  _codeContentView.visibleRect = scrollView.bounds;');
    expect(patch).toContain('+  [self drawCodeInRect:rect canvasOrigin:CGPointZero];');
  });

  // Android compiles generated Props with RN_SERIALIZABLE_STATE, so a field serialized by
  // another struct's toDynamic breaks the native build.
  test('serializes the generated prop only from code-block structs', () => {
    const hunks = patch
      .split(/^(?=@@ )/m)
      .filter((hunk) => hunk.includes('+    result["externalControls"] = externalControls;'));
    expect(hunks).toHaveLength(4);
    for (const hunk of hunks) {
      expect(hunk.split('\n')[0]).toMatch(
        / struct EnrichedMarkdown(?:Text)?MarkdownStyleCodeBlockStruct \{$/,
      );
    }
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

  test('preserves the upstream iOS table copy menu and restricts link gestures to links', () => {
    expect(patch).not.toContain('-  [_gridContainer addInteraction:contextMenu];');
    expect(patch).toContain('+  return [self linkURLAtPoint:[touch locationInView:self]] != nil;');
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

  test.each([
    'ios/generated/ReactCodegen/EnrichedMarkdownTextSpec',
    'android/generated/jni/react/renderer/components/EnrichedMarkdownTextSpec',
  ])('bridges both renderer configs and keeps the editor config separate in %s', (directory) => {
    const props = readFileSync(root + '/' + directory + '/Props.h', 'utf8');
    for (const component of ['EnrichedMarkdown', 'EnrichedMarkdownText']) {
      const config = props
        .split('struct ' + component + 'SelectionMenuConfigStruct {')[1]
        ?.split('static inline std::string toString')[0];
      for (const label of ['copyCellLabel', 'copyRowLabel']) {
        expect(config).toContain('std::string ' + label + '{};');
        expect(config).toContain('result["' + label + '"] = ' + label + ';');
        expect(config).toContain(
          'fromRawValue(context, tmp_' + label + '->second, result.' + label + ');',
        );
      }
    }
    const editor = props
      .split('struct EnrichedMarkdownTextInputSelectionMenuConfigStruct {')[1]
      ?.split('static inline std::string toString')[0];
    expect(editor).toBeDefined();
    expect(editor).not.toMatch(/copy(?:Cell|Row)Label/);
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

describe('native Markdown code-block height patch', () => {
  test('caps both iOS measurement paths at 192 points', () => {
    expect(patch).toContain('+static const CGFloat kENRMCodeBlockMaxHeight = 192;');
    expect(patch).toContain(
      '+  return MIN(_codeSize.height + inset * 2 + [self headerHeight], kENRMCodeBlockMaxHeight);',
    );
    expect(patch).toContain(
      '+  return MIN(codeHeight + inset * 2 + headerH, kENRMCodeBlockMaxHeight);',
    );
  });

  test('preserves the full iOS code extent inside the capped scroll viewport', () => {
    expect(patch).toContain(
      '+  CGFloat contentHeight = MAX(_codeSize.height + inset * 2 - borderW, frame.size.height);',
    );
    expect(patch).toContain(
      '+  _scrollView.contentSize = CGSizeMake(contentWidth, contentHeight);',
    );
    expect(patch).toContain(
      '+  _scrollView.scrollEnabled = contentWidth > frame.size.width || contentHeight > frame.size.height;',
    );
  });

  test('caps Android layout and shadow measurement with the same density-aware limit', () => {
    expect(patch).toContain('+    private const val MAX_HEIGHT_DP = 192f');
    expect(patch).toContain(
      '+      (MAX_HEIGHT_DP * context.resources.displayMetrics.density).toInt()',
    );
    expect(patch).toContain(
      '+      MeasureSpec.makeMeasureSpec((maxHeight - headerH).coerceAtLeast(0), MeasureSpec.AT_MOST),',
    );
    expect(patch).toContain(
      '+    setMeasuredDimension(measuredWidth, (headerH + verticalScrollView.measuredHeight).coerceAtMost(maxHeight))',
    );
    expect(patch).toContain(
      '+      return (layout.height.toFloat() + inset * 2 + headerH).coerceAtMost(maxHeightPx(context).toFloat())',
    );
  });

  test('nests Android horizontal code scrolling inside a vertical native viewport', () => {
    expect(patch).toContain('+    object : ScrollView(context) {');
    expect(patch).toContain(
      '+      addView(scrollView, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.WRAP_CONTENT))',
    );
    expect(patch).toContain('+          parent?.requestDisallowInterceptTouchEvent(true)');
    expect(patch).toContain('+          parent?.requestDisallowInterceptTouchEvent(false)');
  });
});

describe('native Markdown code-block divider patch', () => {
  test('keeps the iOS divider above the code viewport', () => {
    expect(patch).toContain(
      '+    CGRect dividerRect = CGRectMake(borderWidth, headerH - 1, self.bounds.size.width - borderWidth * 2, 1);',
    );
  });

  test('keeps the full Android divider stroke above the code viewport', () => {
    expect(patch).toContain('+    val y = headerH - dividerPaint.strokeWidth / 2f');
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
    expect(streamingPatch).toContain('+    disposed = true');
  });

  test('releases the render slot when the worker throws an Error', () => {
    expect(streamingPatch).not.toMatch(/^[ +]\s+\} catch \(e: Exception\) \{$/m);
    expect(streamingPatch).toMatch(
      /\+ {6}\} catch \(e: Throwable\) \{\n(?:\+[^\n]*\n)*?\+ {6}\}\n[ +]\n(?:-[^\n]*\n)*\+ {6}mainHandler\.post \{\n\+ {8}renderInFlight = false\n/,
    );
  });

  test('allows repaired suffix changes within the native view generation', () => {
    expect(streamingPatch).toContain('+            isStreaming && streamingAnimation &&');
    expect(streamingPatch).not.toContain('currentMarkdown.startsWith(markdown)');
    expect(streamingPatch).toContain(
      '+          if (generation == streamingGeneration && (renderId == currentRenderId || compatibleStream)) {',
    );
    expect(streamingPatch).toContain('+    val flags = md4cFlags');
  });

  test('schedules and remeasures status-only finalization while invalidating old jobs', () => {
    expect(streamingPatch).toContain('+      streamingGeneration++');
    expect(streamingPatch).toContain('+      dirtyFlags += DirtyFlag.FORCE_HEIGHT');
    expect(streamingPatch).toContain('+      renderPending = true');
    expect(streamingPatch).toContain('+    val generation = streamingGeneration');
    expect(streamingPatch).toContain('+    if (forceHeight) {');
    expect(streamingPatch).toContain('+      MeasurementStore.invalidate(id)');
    expect(streamingPatch).toContain(
      '+        state.putInt("forceHeightRecalculationCounter", ++forceHeightRecalculationCounter)',
    );
    expect(streamingPatch).toContain('+        wrapper.updateState(state)');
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
  const measurement = readFileSync(`${androidRoot}/MeasurementStore.kt`, 'utf8');
  const view = readFileSync(`${androidRoot}/EnrichedMarkdown.kt`, 'utf8');

  expect(paint).toContain('typefaceCache = ConcurrentHashMap<String, Typeface>()');
  expect(paint).toContain('fontWeightCache = ConcurrentHashMap<String, Int>()');
  expect(setup).toContain('internal fun wrapInsertionOrderedSpannable(');
  expect(measurement).toContain('val paint =\n      TextPaint(Paint.ANTI_ALIAS_FLAG)');
  expect(measurement).not.toMatch(/private val measure(?:Paint|Renderer)/);
  expect(measurement).toContain('val wrappedText = wrapInsertionOrderedSpannable(text)');
  expect(measurement).toContain('style.paragraphStyle.fontSize, widthPx, id)');
  expect(measurement).toContain('private data class SplitHeightOverride(');
  expect(view).toContain('syncRenderedHeightWithFabric(alreadyForcingHeight = forceHeight');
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

test('ships the Android rich-text clipboard fallback in the selected-text copy action', () => {
  const selection = readFileSync(
    'node_modules/react-native-enriched-markdown/android/src/main/java/com/swmansion/enriched/markdown/utils/text/view/SelectionActionMode.kt',
    'utf8',
  );
  expect(selection).toContain('if (textView.copyWithHTML())');
  expect(selection).toContain('return copySelection(plainText, html, clipboard::setPrimaryClip)');
});
