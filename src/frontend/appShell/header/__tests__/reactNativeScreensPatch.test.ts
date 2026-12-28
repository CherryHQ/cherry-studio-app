import { readFileSync } from 'node:fs';

const androidSourceRoot = `${process.cwd()}/node_modules/react-native-screens/android/src/main/java/com/swmansion/rnscreens`;
const screenSource = readFileSync(`${androidSourceRoot}/Screen.kt`, 'utf8');
const stackSource = readFileSync(`${androidSourceRoot}/ScreenStack.kt`, 'utf8');
const headerSource = readFileSync(`${androidSourceRoot}/ScreenStackHeaderConfig.kt`, 'utf8');

describe('react-native-screens Android removal transition patch', () => {
  test('finishes retained children in reverse order and resists reentrant cleanup', () => {
    const startRemoval = screenSource
      .split('private fun startTransitionRecursive(parent: ViewGroup?) {')[1]
      ?.split('@SuppressLint("ClickableViewAccessibility")')[0];
    const endRemoval = screenSource
      .split('fun endRemovalTransition() {')[1]
      ?.split('private fun startTransitionRecursive(parent: ViewGroup?) {')[0];

    expect(screenSource).toContain(
      'private val removalTransitionViews = ArrayList<Pair<ViewGroup, View>>()',
    );
    expect(startRemoval).toContain(
      'it.startViewTransition(view)\n                        removalTransitionViews.add(it to view)',
    );
    expect(endRemoval).toContain('if (!isRemovalTransitionStarted || isEndingRemovalTransition)');
    expect(endRemoval).toContain('val viewsToFinish = removalTransitionViews.toList()');
    expect(endRemoval).toContain('removalTransitionViews.clear()');
    expect(endRemoval).toContain(
      'for ((parent, child) in viewsToFinish.asReversed()) {\n                parent.endViewTransition(child)',
    );
    expect(endRemoval).toContain('finally');
  });

  test('finishes descendants before the screen root detaches', () => {
    const endTransition = stackSource
      .split('override fun endViewTransition(view: View) {')[1]
      ?.split('internal fun onViewTransitionEnd')[0];
    const childCleanup =
      endTransition?.indexOf('view.fragment.screen.endRemovalTransition()') ?? -1;
    const rootCleanup = endTransition?.indexOf('super.endViewTransition(view)') ?? -1;

    expect(childCleanup).toBeGreaterThanOrEqual(0);
    expect(rootCleanup).toBeGreaterThan(childCleanup);
  });

  test('skips every header rebuild while an ancestor screen is being removed', () => {
    const removalGuard = headerSource
      .split('private fun isInRemovalTransition(): Boolean {')[1]
      ?.split('private val screenStack')[0];
    const update = headerSource.split('fun onUpdate() {')[1]?.split('val activity =')[0];

    expect(removalGuard).toContain('var ancestor: ViewParent? = parent');
    expect(removalGuard).toContain('ancestor is Screen && ancestor.isBeingRemoved');
    expect(removalGuard).toContain('ancestor = ancestor.parent');
    expect(update).toContain(
      'if (!isAttachedToWindow || !isTop || isDestroyed || isInRemovalTransition())',
    );
  });
});

test('iOS only configures navigation bar minimization on items that implement the setter', () => {
  const source = readFileSync(
    'node_modules/react-native-screens/ios/RNSScreenStackHeaderConfig.mm',
    'utf8',
  );
  const header = source
    .split('navctr.navigationBar.overrideUserInterfaceStyle = config.userInterfaceStyle;')[1]
    ?.split('[config configureBackItem:prevItem withPrevVC:prevVC];')[0]
    ?.replace(/\s+/g, ' ');
  const guard = 'if ([navitem respondsToSelector:@selector(setNavigationBarMinimization:)]) {';
  expect(header).toContain(`if (@available(iOS 27.0, *)) { ${guard}`);
  expect(header?.split(guard)[1]?.split('}')[0]).toContain(
    'navitem.navigationBarMinimization = minimization;',
  );
  expect(header).not.toContain('return;');
});

describe('react-native-screens iOS orientation traversal patch', () => {
  const iosSourceRoot = `${process.cwd()}/node_modules/react-native-screens/ios`;
  const uiViewControllerSource = readFileSync(
    `${iosSourceRoot}/UIViewController+RNScreens.mm`,
    'utf8',
  );
  const iosScreenSource = readFileSync(`${iosSourceRoot}/RNSScreen.mm`, 'utf8');

  test('recurses past trailing non-RNS wrapper view controllers for orientation and screen traits', () => {
    const orientationFinder = uiViewControllerSource
      .split('- (id<RNSOrientationProviding>)findChildRNSOrientationProvidingViewController')[1]
      ?.split('- (UIViewController *)findChildRNSScreensViewController')[0];
    const screensFinder = uiViewControllerSource
      .split('- (UIViewController *)findChildRNSScreensViewController')[1]
      ?.split('+ (void)load')[0];

    expect(orientationFinder).toContain('child.viewIfLoaded.window == nil');
    expect(orientationFinder).toContain('[self.childViewControllers reverseObjectEnumerator]');
    expect(orientationFinder).toContain('[child findChildRNSOrientationProvidingViewController]');
    expect(screensFinder).toContain('child.viewIfLoaded.window == nil');
    expect(screensFinder).toContain('[self.childViewControllers reverseObjectEnumerator]');
    expect(screensFinder).toContain('[child findChildRNSScreensViewController]');
  });

  test('prioritizes presented modals and stops after the active child VC inside RNSScreen', () => {
    const traitFinder = iosScreenSource
      .split(
        '- (UIViewController *)findChildVCForConfigAndTrait:(RNSWindowTrait)trait includingModals:(BOOL)includingModals',
      )[1]
      ?.split('if ([self.presentedViewController isKindOfClass:[RNSScreen class]])')[0];
    const evaluateOrientation = iosScreenSource
      .split('- (RNSOrientation)evaluateOrientation')[1]
      ?.split('if (self.screenView.iosOrientationInheritanceFixEnabled)')[0];

    expect(traitFinder).toContain('[self.childViewControllers reverseObjectEnumerator]');
    expect(traitFinder).toContain('conformsToProtocol:@protocol(RNSViewControllerDelegate)');
    expect(evaluateOrientation).toContain(
      '[self.presentedViewController respondsToSelector:@selector(evaluateOrientation)]',
    );
    expect(evaluateOrientation).toContain('[self.childViewControllers reverseObjectEnumerator]');
    expect(evaluateOrientation).toContain('break;');
  });
});
