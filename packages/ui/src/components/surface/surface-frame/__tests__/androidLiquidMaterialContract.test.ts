import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const androidDir = resolve(
  __dirname,
  '../../../../../../../modules/liquid-material/android/src/main/java/expo/modules/liquidmaterial',
);

function readKotlin(filename: string) {
  return readFileSync(resolve(androidDir, filename), 'utf8');
}

function sliceBetween(source: string, startMarker: string, endMarker: string) {
  const start = source.indexOf(startMarker);
  expect(start).toBeGreaterThanOrEqual(0);
  const end = source.indexOf(endMarker, start + startMarker.length);
  expect(end).toBeGreaterThan(start);
  return source.slice(start, end);
}

describe('Android LiquidMaterial GPU performance contract', () => {
  test.each(['LiquidGlassSurfaceView.kt', 'LiquidEdgeBlurView.kt'])(
    '%s uses single-node rendering (no double-FBO setUseCompositingLayer) and cleans up on disable and detach',
    (filename) => {
      const source = readKotlin(filename);
      expect(source).not.toContain('setUseCompositingLayer');
      expect(source).not.toContain('cachedLayerNode');
      expect(source).toContain('RESAMPLE_THROTTLE_MS');
      expect(source).toContain('SETTLE_REFRESH_DELAY_MS');

      const effectSetter = sliceBetween(source, 'var effectEnabled: Boolean = true', 'init {');
      expect(effectSetter).toContain('cancelSettleRefresh()');
      expect(effectSetter).toContain('discardDisplayList()');
      expect(effectSetter).toContain('lastDrawMode = 0');

      const onDetached = sliceBetween(
        source,
        'override fun onDetachedFromWindow()',
        'super.onDetachedFromWindow()',
      );
      expect(onDetached).toContain('cancelSettleRefresh()');
      expect(onDetached).toContain('discardDisplayList()');
      expect(onDetached).toContain('lastDrawMode = 0');
    },
  );

  test('LiquidGlassSurfaceView throttles both AGSL and API 31 draw paths, disables frosted/tinted dispersion, and downsamples consistently', () => {
    const source = readKotlin('LiquidGlassSurfaceView.kt');
    expect(source).not.toContain('200f * 100f');
    expect(source).not.toContain('LARGE_SURFACE_DP_AREA');
    expect(source).toContain('DOWNSAMPLED_SCALE = 0.5f');
    expect(source).toContain('MIN_DOWNSAMPLE_BLUR_DP');
    expect(source).toContain('MIN_DOWNSAMPLE_DIM_DP');

    const agsl = sliceBetween(source, 'private fun drawAgslGlass(', 'private fun drawApi31Glass(');
    expect(agsl).toContain('if (lastDrawMode != 1)');
    expect(agsl).toContain('lastDrawMode = 1');
    expect(agsl).toContain('RESAMPLE_THROTTLE_MS');
    expect(agsl).toContain('scheduleSettleRefresh()');
    expect(agsl).toContain('if (materialVariant == "clear") refractionStrength * 0.22f else 0f');
    expect(agsl).toContain('canvas.drawRenderNode(node)');

    const api31Start = source.indexOf('private fun drawApi31Glass(');
    expect(api31Start).toBeGreaterThanOrEqual(0);
    const api31 = source.slice(api31Start);
    expect(api31).toContain('if (lastDrawMode != 2)');
    expect(api31).toContain('lastDrawMode = 2');
    expect(api31).toContain('RESAMPLE_THROTTLE_MS');
    expect(api31).toContain('scheduleSettleRefresh()');
    expect(api31).toContain('canvas.drawRenderNode(node)');
  });

  test('LiquidEdgeBlurView throttles both AGSL and API 31 draw paths with mode invalidation', () => {
    const source = readKotlin('LiquidEdgeBlurView.kt');

    const agsl = sliceBetween(
      source,
      'private fun drawAgslProgressiveBlur(',
      'private fun drawApi31Blur(',
    );
    expect(agsl).toContain('if (lastDrawMode != 1)');
    expect(agsl).toContain('lastDrawMode = 1');
    expect(agsl).toContain('RESAMPLE_THROTTLE_MS');
    expect(agsl).toContain('scheduleSettleRefresh()');
    expect(agsl).toContain('canvas.drawRenderNode(weak)');
    expect(agsl).toContain('canvas.drawRenderNode(strong)');

    const api31 = sliceBetween(
      source,
      'private fun drawApi31Blur(',
      'private fun recordSampleNodeScaled(',
    );
    expect(api31).toContain('if (lastDrawMode != 2)');
    expect(api31).toContain('lastDrawMode = 2');
    expect(api31).toContain('RESAMPLE_THROTTLE_MS');
    expect(api31).toContain('scheduleSettleRefresh()');
    expect(api31).toContain('canvas.drawRenderNode(node)');
  });

  test('LiquidBackdropHostView uses direct bound-consumer dispatch, shared backdrop throttling, intersection culling, and first-frame wake', () => {
    const source = readKotlin('LiquidBackdropHostView.kt');
    expect(source).toContain('computeRelativeOffset');
    expect(source).toContain('hasVisibleAlpha');
    expect(source).toContain('forEachBoundConsumer');
    expect(source).toContain('consumer.currentBackdropHost === host');
    expect(source).toContain('hostStack.removeAt(i)');
    expect(source).not.toContain('val snapshot = ArrayList<LiquidBackdropHostView>');
    expect(source).toContain('BACKDROP_NOTIFY_THROTTLE_MS');
    expect(source).toContain('BACKDROP_SETTLE_DELAY_MS');
    expect(source).toContain('backdropSettleRunnable');
    expect(source).toContain('notifyIntersectingConsumersForHost');

    const settleRunnable = sliceBetween(
      source,
      'private val backdropSettleRunnable = Runnable {',
      'internal val isRecordingBackdrop:',
    );
    expect(settleRunnable).toContain('notifyIntersectingConsumersForHost');
    expect(settleRunnable).not.toContain('notifyVisibleConsumersForHost');

    const cancelSettle = sliceBetween(
      source,
      'private fun cancelBackdropSettle()',
      'private val scrollChangedListener =',
    );
    expect(cancelSettle).toContain('hasPendingSettleRect = false');

    const scrollListener = sliceBetween(source, 'private val scrollChangedListener =', 'init {');
    expect(scrollListener).toContain('abs(sx - lastScrollX) + abs(sy - lastScrollY) < 2');
    expect(scrollListener).toContain('BACKDROP_NOTIFY_THROTTLE_MS');
    expect(scrollListener).toContain('hasIntersectingConsumersForHost');
    expect(scrollListener).toContain('recordPendingSettleRect(dirtyRect)');
    expect(scrollListener).toContain('scheduleBackdropSettle()');
    expect(scrollListener).toContain('dirtyRect.union(pendingSettleRect)');
    expect(scrollListener.indexOf('hasIntersectingConsumersForHost')).toBeLessThan(
      scrollListener.indexOf('scheduleBackdropSettle()'),
    );
    expect(scrollListener.indexOf('notifyIntersectingConsumersForHost')).toBeLessThan(
      scrollListener.indexOf('lastBackdropNotifyMs = now'),
    );
    expect(scrollListener).not.toContain('notifyVisibleConsumersForHost');

    const descendantInvalidated = sliceBetween(
      source,
      'override fun onDescendantInvalidated(child: View, target: View)',
      'override fun draw(canvas: Canvas)',
    );
    expect(descendantInvalidated).toContain('BACKDROP_NOTIFY_THROTTLE_MS');
    expect(descendantInvalidated).toContain('hasIntersectingConsumersForHost');
    expect(descendantInvalidated).toContain('recordPendingSettleRect(dirtyRect)');
    expect(descendantInvalidated).toContain('scheduleBackdropSettle()');
    expect(descendantInvalidated).toContain('dirtyRect.union(pendingSettleRect)');
    expect(descendantInvalidated.indexOf('hasIntersectingConsumersForHost')).toBeLessThan(
      descendantInvalidated.indexOf('scheduleBackdropSettle()'),
    );
    expect(descendantInvalidated).toContain('notifyIntersectingConsumersForHost');
    expect(descendantInvalidated).toContain('cancelBackdropSettle()');

    const onDetached = sliceBetween(
      source,
      'override fun onDetachedFromWindow()',
      'super.onDetachedFromWindow()',
    );
    expect(onDetached).toContain('cancelBackdropSettle()');

    const detachScroll = sliceBetween(
      source,
      'private fun detachScrollObserver()',
      'private fun resolveTrackedScrollable()',
    );
    expect(detachScroll).toContain('cancelBackdropSettle()');

    const drawStart = source.indexOf('override fun draw(canvas: Canvas)');
    expect(drawStart).toBeGreaterThanOrEqual(0);
    expect(source.slice(drawStart)).toContain('val isFirstRecording = !node.hasDisplayList()');
    expect(source.slice(drawStart)).toContain(
      'if (isFirstRecording) LiquidBackdropRegistry.notifyVisibleConsumersForHost(id, this)',
    );

    const glassSource = readKotlin('LiquidGlassSurfaceView.kt');
    expect(glassSource).toContain('isWaitingForBackdrop');
  });

  test('LiquidBackdropHostView prefers a non-ancestor explicit root host for ACTIVE_BACKDROP_ID, prevents RenderNode ancestor cycles, and releases its DisplayList when consumers drain', () => {
    const source = readKotlin('LiquidBackdropHostView.kt');

    const resolveActive = sliceBetween(
      source,
      'private fun resolveActiveHostFor(',
      'private fun resolveHostForConsumer(',
    );
    expect(resolveActive).toContain('val explicitRoot = hosts[ACTIVE_BACKDROP_ID]?.get()');
    expect(resolveActive).toContain('!isAncestorOf(explicitRoot, view)');
    expect(resolveActive).toContain('return explicitRoot');
    expect(resolveActive).toContain('!isAncestorOf(candidate, view)');
    expect(resolveActive.indexOf('hosts[ACTIVE_BACKDROP_ID]')).toBeLessThan(
      resolveActive.indexOf('hostStack.lastIndex'),
    );

    const resolveHost = sliceBetween(
      source,
      'private fun resolveHostForConsumer(',
      'internal fun refreshActiveConsumers()',
    );
    expect(resolveHost).toContain('isAncestorOf(host, consumer.consumerView)');

    const boundDispatch = sliceBetween(
      source,
      'private inline fun forEachBoundConsumer(',
      'fun hasConsumersForHost(',
    );
    expect(boundDispatch).toContain('if (consumer.currentBackdropHost === host)');
    expect(boundDispatch).toContain('if (id != ACTIVE_BACKDROP_ID)');

    const registerHost = sliceBetween(
      source,
      'fun registerHost(id: String, host: LiquidBackdropHostView)',
      'fun unregisterHost(id: String, host: LiquidBackdropHostView)',
    );
    expect(registerHost).toContain('if (id != ACTIVE_BACKDROP_ID)');
    expect(registerHost).toContain('isAncestorOf(host, consumer.consumerView)');

    const onConsumerCountChanged = sliceBetween(
      source,
      'internal fun onConsumerCountChanged()',
      'internal fun isActuallyVisibleOnScreen()',
    );
    expect(onConsumerCountChanged).toContain(
      '!LiquidBackdropRegistry.hasConsumersForHost(id, this)',
    );
    expect(onConsumerCountChanged).toContain('contentNode?.discardDisplayList()');

    const glassDraw = sliceBetween(
      readKotlin('LiquidGlassSurfaceView.kt'),
      'private fun drawGlassBackdrop(canvas: Canvas)',
      'private fun drawAgslGlass(',
    );
    expect(glassDraw).toContain('if (LiquidBackdropRegistry.isAncestorOf(host, this))');

    const edgeDraw = sliceBetween(
      readKotlin('LiquidEdgeBlurView.kt'),
      'override fun onDraw(canvas: Canvas)',
      'private fun drawAgslProgressiveBlur(',
    );
    expect(edgeDraw).toContain('LiquidBackdropRegistry.isAncestorOf(host, this)');
  });

  test('LiquidBackdropHostView preserves scaled visible bounds and LiquidGlassSurfaceView tracks ancestor translation with zero-allocation throttling', () => {
    const hostSource = readKotlin('LiquidBackdropHostView.kt');
    const targetRect = sliceBetween(
      hostSource,
      'private fun computeTargetScreenRect(target: View, out: Rect): Boolean {',
      'private fun recordPendingSettleRect(rect: Rect)',
    );
    expect(targetRect).toContain('target.getGlobalVisibleRect(out)');
    expect(targetRect).toContain('target.rootView');
    expect(targetRect).toContain('out.offset(targetLoc[0], targetLoc[1])');
    expect(targetRect).not.toContain('target.width');
    expect(targetRect).not.toContain('target.height');

    const computeOffset = sliceBetween(
      hostSource,
      'fun computeRelativeOffset(',
      'private inline fun forEachConsumer(',
    );
    expect(computeOffset).toContain('hostAncestors: ArrayList<View>');
    expect(computeOffset).toContain('finally {\n      hostAncestors.clear()\n    }');

    const glassSource = readKotlin('LiquidGlassSurfaceView.kt');
    expect(glassSource).toContain('private val hostAncestorsScratch = ArrayList<View>(16)');
    expect(glassSource).toContain(
      'private val preDrawListener = ViewTreeObserver.OnPreDrawListener',
    );
    expect(glassSource).toContain('movedSinceObserved');
    expect(glassSource).toContain('detachPreDrawObserver()');

    const effectSetter = sliceBetween(glassSource, 'var effectEnabled: Boolean = true', 'init {');
    expect(effectSetter).toContain('updatePreDrawObserver()');

    const onDetached = sliceBetween(
      glassSource,
      'override fun onDetachedFromWindow()',
      'super.onDetachedFromWindow()',
    );
    expect(onDetached).toContain('detachPreDrawObserver()');

    const onHostChanged = sliceBetween(
      glassSource,
      'override fun onBackdropHostChanged(host: LiquidBackdropHostView?)',
      'override fun onBackdropContentDirty()',
    );
    expect(onHostChanged).toContain('updatePreDrawObserver()');
  });
});
