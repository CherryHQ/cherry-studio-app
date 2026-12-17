package expo.modules.phonecontrol;

import android.os.Bundle;
import android.view.Surface;

interface IPhoneControlShell {
  int getVersion();
  int getPid();
  Bundle getCapabilities();
  int createDisplay(in Surface surface, int width, int height, int densityDpi, boolean trusted);
  boolean resizeDisplay(int displayId, in Surface surface, int width, int height, int densityDpi);
  void destroyDisplay(int displayId);
  boolean launchApp(int displayId, String packageName, String componentName);
  boolean bringToFront(String packageName);
  boolean moveTask(int taskId, int displayId);
  int topTaskId(int displayId);
  int watchMainScreen(int windowMs);
  Bundle mainScreenArrivals(long sinceUptimeMs);
  boolean injectTap(int displayId, int x, int y);
  boolean injectSwipe(int displayId, int x1, int y1, int x2, int y2, int durationMs);
  boolean injectStroke(int displayId, in int[] xs, in int[] ys, in long[] times);
  boolean injectTouchEvent(
    int displayId,
    int action,
    long downTime,
    long eventTime,
    in int[] pointerIds,
    in float[] xs,
    in float[] ys
  );
  boolean injectKey(int displayId, int keyCode);
  boolean setImePolicy(int displayId, int policy);
  boolean pokeDisplay(int displayId);
  boolean wakeDisplay(int displayId);
  boolean setAudioMuted(String packageName, boolean muted);
  Bundle grantRecommendedPermissions(String packageName, String accessibilityComponent, boolean forceRestart);
  String topPackage(int displayId);
  String topActivity(int displayId);
  int setClipText(String text);
  boolean restoreClip();
  boolean injectCtrlKey(int displayId, int keyCode);
  oneway void releaseAll();
  oneway void shutdown();
}
