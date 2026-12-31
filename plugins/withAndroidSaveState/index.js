const { AndroidConfig, withMainActivity } = require('expo/config-plugins');

const VIEW_HIERARCHY_STATE_KEY = 'android:viewHierarchyState';

const SAVE_STATE_OVERRIDE = [
  '',
  '  override fun onSaveInstanceState(outState: Bundle) {',
  '    // React Native owns the view hierarchy and MainActivity passes null to super.onCreate(null).',
  '    // Skip React view-state serialization and drop android:viewHierarchyState so large selectable',
  '    // TextViews or EditTexts outside Screen (e.g. BottomSheet/Portal overlays) cannot exceed the',
  '    // Binder transaction limit while keeping AndroidX SavedStateRegistry intact.',
  '    findViewById<ViewGroup>(android.R.id.content)?.let { content ->',
  '      for (index in 0 until content.childCount) {',
  '        content.getChildAt(index).isSaveFromParentEnabled = false',
  '      }',
  '    }',
  '    super.onSaveInstanceState(outState)',
  `    outState.remove("${VIEW_HIERARCHY_STATE_KEY}")`,
  '  }',
  '',
].join('\n');

// MainActivity already disables native view/fragment restoration via super.onCreate(null).
// Preventing React view-hierarchy state serialization avoids TransactionTooLargeException on stop.
module.exports = function withAndroidSaveState(config) {
  return withMainActivity(config, (mod) => {
    if (mod.modResults.language !== 'kt') {
      throw new Error('Android save-state guard requires the Kotlin MainActivity.');
    }

    let { contents } = mod.modResults;
    const alreadyPatched = contents.includes(SAVE_STATE_OVERRIDE);
    if (!alreadyPatched && /\boverride\s+fun\s+onSaveInstanceState\b/.test(contents)) {
      throw new Error(
        'Android save-state guard cannot patch a MainActivity that already overrides onSaveInstanceState.',
      );
    }

    contents = AndroidConfig.CodeMod.addImports(
      contents,
      ['android.os.Bundle', 'android.view.ViewGroup'],
      false,
    );
    if (!alreadyPatched) {
      contents = AndroidConfig.CodeMod.appendContentsInsideDeclarationBlock(
        contents,
        'class MainActivity',
        SAVE_STATE_OVERRIDE,
      );
    }
    mod.modResults.contents = contents;
    return mod;
  });
};
