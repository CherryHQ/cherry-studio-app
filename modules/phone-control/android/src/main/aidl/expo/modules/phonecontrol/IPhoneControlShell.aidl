package expo.modules.phonecontrol;

import android.os.Bundle;
import android.view.Surface;

interface IPhoneControlShell {
  int getVersion();
  Bundle getCapabilities();
  int createDisplay(in Surface surface, int width, int height, int densityDpi, boolean trusted);
  void destroyDisplay(int displayId);
  boolean launchApp(int displayId, String packageName, String componentName);
  boolean bringToFront(String packageName);
  boolean injectTap(int displayId, int x, int y);
  boolean injectSwipe(int displayId, int x1, int y1, int x2, int y2, int durationMs);
  boolean injectKey(int displayId, int keyCode);
  boolean setImePolicy(int displayId, int policy);
  boolean pokeDisplay(int displayId);
  Bundle grantRecommendedPermissions(String packageName, String accessibilityComponent);
  String topPackage(int displayId);
  String topActivity(int displayId);
  int setClipText(String text);
  boolean restoreClip();
  boolean injectCtrlKey(int displayId, int keyCode);
  oneway void shutdown();
}
