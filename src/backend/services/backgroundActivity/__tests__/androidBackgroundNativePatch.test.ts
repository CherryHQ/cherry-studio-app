import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

const root = dirname(require.resolve('react-native-background-actions/package.json'));
const source = (name: string) =>
  readFileSync(join(root, 'android/src/main/java/com/asterinet/react/bgactions', name), 'utf8');
const service = source('RNBackgroundActionsTask.java');

test('foreground promotion can build a fresh anchor when Android cannot enumerate active cards', () => {
  const anchor = service.slice(
    service.indexOf('private Notification anchorNotification()'),
    service.indexOf('private void emitProtection('),
  );
  expect(anchor).toMatch(
    /try \{\s*active = .*\.getActiveNotifications\(\);\s*\} catch \(RuntimeException/,
  );
  expect(anchor).toMatch(
    /catch \(RuntimeException[^}]+return buildNotification\(this, currentOptions\);/,
  );
  expect(anchor).toContain('entry.getId() == currentOptions.getNotificationId()');
  expect(anchor).toContain('return notification;');
});
const moduleSource = source('BackgroundActionsModule.java');

// Upgrade guards for the installed native implementation; these do not replace
// device acceptance of Android's service admission and notification delivery.
test('native admission stays foreground across visibility changes and removes its observer on destruction', () => {
  expect(service).toContain('getCurrentState().isAtLeast(Lifecycle.State.STARTED)');
  expect(service).toContain('getLifecycle().addObserver(this)');
  expect(service).toContain('getLifecycle().removeObserver(this)');
  expect(service).toMatch(/void onStop\([^)]*\)\s*\{[\s\S]*?updateForeground\(\)/);
  expect(service).not.toMatch(/if \(isAppVisible\(\)\)/);
  expect(service).toContain('currentOptions.getNotificationId()');
  expect(service).toContain('ServiceCompat.STOP_FOREGROUND_DETACH');
  expect(moduleSource).not.toContain('startForegroundService(');
});

test('a finished result survives service teardown and identity handoff', () => {
  // Android cancels the foreground notification inside stopService() and when
  // startForeground() switches identity; detaching must happen first.
  const stop = moduleSource.slice(moduleSource.indexOf('public void stop('));
  expect(stop.indexOf('RNBackgroundActionsTask.prepareStop()')).toBeGreaterThan(-1);
  expect(stop.indexOf('RNBackgroundActionsTask.prepareStop()')).toBeLessThan(
    stop.indexOf('reactContext.stopService('),
  );
  const promotion = service.slice(service.indexOf('private void updateForeground()'));
  expect(promotion.indexOf('detachFinishedResult();')).toBeGreaterThan(-1);
  expect(promotion.indexOf('detachFinishedResult();')).toBeLessThan(
    promotion.indexOf('ServiceCompat.startForeground('),
  );
  // Detaching resets Android's foreground allowance; a hidden app could not re-promote.
  const deferred = promotion.indexOf('else if (foreground && !anchorOngoing && !isAppVisible())');
  expect(deferred).toBeGreaterThan(-1);
  expect(deferred).toBeLessThan(promotion.indexOf('detachFinishedResult();'));
  expect(service).toContain('final boolean retainResult = !anchorOngoing;');
});

test('updates cannot revive a stopped service or launch another headless task', () => {
  expect(moduleSource).not.toContain('.notify(');
  expect(moduleSource).toContain('RNBackgroundActionsTask.updateNotification(bgOptions)');
  expect(service).toContain('if (instance == null || instance.taskName == null)');
  expect(service).toContain('super.onStartCommand(intent, flags, startId)');
  expect(service).not.toContain('START_REDELIVER_INTENT');
});

test('ongoing notification updates stay silent and route taps to the existing application', () => {
  expect(service).toContain('.setOnlyAlertOnce(true)');
  expect(service).toContain('.setSilent(true)');
  expect(service).toContain('notificationIntent.setPackage(context.getPackageName())');
  expect(service).toContain('Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP');
});

test('service updates preserve promoted task content until its ongoing state changes', () => {
  const sameAnchor = service.slice(
    service.indexOf('if (foreground && notificationId == nextId)'),
    service.indexOf('else if (foreground && !anchorOngoing'),
  );
  expect(sameAnchor).toMatch(
    /if \(anchorOngoing != currentOptions\.isOngoing\(\)\)\s*\{\s*getSystemService\(NotificationManager\.class\)\.notify/,
  );
  expect(service).toContain('nextId, anchorNotification(),');
  expect(service).toContain('getActiveNotifications()');
  expect(service).toContain('entry.getId() == currentOptions.getNotificationId()');
});

test('native decisions stay scoped to a current card and do not foreground or restart model work', () => {
  const receiver = readFileSync(
    join(
      process.cwd(),
      'modules/system-integration/android/src/main/java/expo/modules/systemintegration/BackgroundTaskActions.kt',
    ),
    'utf8',
  );
  const manifest = readFileSync(
    join(process.cwd(), 'modules/system-integration/android/src/main/AndroidManifest.xml'),
    'utf8',
  );
  expect(manifest).toMatch(/BackgroundTaskActionReceiver" android:exported="false"/);
  expect(receiver).toContain('notification.extras?.getString("actionToken") != token');
  expect(receiver).toContain('RemoteInput.getResultsFromIntent(intent)');
  expect(receiver).not.toContain('startActivity');
  expect(receiver).not.toContain('startService');
});

test('native destruction reports the admitted task name instead of changing notification options', () => {
  expect(service).toContain('taskName = extras.getString("taskName")');
  const destroy = service
    .split('void onDestroy()')[1]
    ?.split('HeadlessJsTaskConfig getTaskConfig')[0];
  expect(destroy).toContain('event.putString("taskName", taskName)');
  expect(destroy).toContain('event.putString("reason", stopReason)');
  expect(destroy).toContain('.emit("stopped", event)');
});

test('a refused foreground promotion keeps the started service and its task', () => {
  const promotion = service.slice(
    service.indexOf('private void updateForeground()'),
    service.indexOf('public void onTimeout('),
  );
  expect(promotion).toContain('ForegroundServiceStartNotAllowedException');
  expect(promotion).not.toContain('stopSelf');
});

test('only a denied wake lock turns Headless JS admission into a failed start', () => {
  const start = service
    .split('public int onStartCommand(')[1]
    ?.split('return START_NOT_STICKY;\n    }')[0];
  expect(start).toMatch(
    /super\.onStartCommand\(intent, flags, startId\);\s*} catch \(SecurityException denied\)/,
  );
  expect(start).toMatch(
    /!denied\.getMessage\(\)\.contains\(android\.Manifest\.permission\.WAKE_LOCK\)\) \{\s*throw denied;/,
  );
  expect(start).toMatch(/stopReason = "start-denied";\s*stopSelf\(startId\);/);
});

test('both system timeouts exit foreground synchronously, block re-promotion, and stop the service', () => {
  const callbacks = service.slice(
    service.indexOf('public void onTimeout(int startId)'),
    service.indexOf('private void createNotificationChannel('),
  );
  expect(callbacks).toContain('timedOut = true;');
  expect(callbacks).toContain('stopReason = "timeout";');
  expect(callbacks).toContain('currentOptions = null;');
  expect(callbacks).toContain('if (instance == this) instance = null;');
  expect(callbacks).toContain('ProcessLifecycleOwner.get().getLifecycle().removeObserver(this);');
  expect(callbacks).toMatch(/exitForeground\(\);\s*} finally \{\s*stopSelf\(\);/);
  expect(callbacks).toMatch(/onTimeout\(int startId, int fgsType\) \{\s*onTimeout\(startId\);/);
  expect(callbacks).not.toContain('detachFinishedResult(');
  expect(callbacks).not.toContain('emitProtection(');

  const exitForeground = service.slice(
    service.indexOf('private void exitForeground()'),
    service.indexOf('static void prepareStop()'),
  );
  expect(exitForeground).toContain('final boolean retainResult = !anchorOngoing;');
  expect(exitForeground).toContain('foreground = false;');
  expect(exitForeground).toContain('ServiceCompat.stopForeground(');
  expect(exitForeground).toContain('ServiceCompat.STOP_FOREGROUND_DETACH');
  expect(exitForeground).toContain('ServiceCompat.STOP_FOREGROUND_REMOVE');

  const updateForeground = service.slice(
    service.indexOf('private void updateForeground()'),
    service.indexOf('private Notification anchorNotification()'),
  );
  expect(updateForeground).toContain('if (timedOut || currentOptions == null) return;');

  const updateNotification = service.slice(
    service.indexOf('static void updateNotification('),
    service.indexOf('private void updateForeground()'),
  );
  expect(updateNotification).toContain('if (instance.timedOut ||');

  const startCommand = service.slice(
    service.indexOf('public int onStartCommand('),
    service.indexOf('private void detachFinishedResult()'),
  );
  expect(startCommand).toMatch(
    /if \(timedOut\) \{\s*stopSelf\(\);[\s\S]*?return START_NOT_STICKY;/,
  );
  expect(startCommand.indexOf('if (timedOut)')).toBeLessThan(
    startCommand.indexOf('updateForeground();'),
  );
});

test('the service channel takes a fixed name instead of task content', () => {
  const js = readFileSync(join(root, 'src/index.js'), 'utf8');
  expect(js).toContain('channelName: options.channelName');
  expect(service).toContain('createNotificationChannel(currentOptions.getChannelName())');
  expect(service).not.toContain('channel.setDescription(');
});

test('notification identity is forwarded by JS and checked against the admitted native generation', () => {
  const js = readFileSync(join(root, 'src/index.js'), 'utf8');
  expect(js).toContain('notificationId: options.notificationId');
  expect(js).toContain('taskOngoing: options.taskOngoing');
  expect(js).toContain('taskName: this._currentOptions.taskName');
  expect(service).toContain('instance.taskName.equals(options.getExtras().getString("taskName"))');
});

test('native task identities survive restart and cold acknowledgement only removes terminal notices', () => {
  const notifications = readFileSync(
    join(
      __dirname,
      '../../../../../modules/system-integration/android/src/main/java/expo/modules/systemintegration/BackgroundExecution.kt',
    ),
    'utf8',
  );
  expect(notifications).toContain('getSharedPreferences("background-task-notifications"');
  expect(notifications).toContain('putInt(key, id).putInt("next-id", id + 1).commit()');
  expect(notifications).toContain(
    'it.id == id && it.notification.extras?.getBoolean("terminal") == true',
  );
  expect(notifications).toContain('includeCompleted: Boolean = false');
  expect(notifications).toMatch(
    /val extras = entry\.notification\.extras\s*if \(extras\?\.getString\("owner"\) == OWNER &&\s*\(includeCompleted \|\| !extras\.getBoolean\("terminal"\)\)\)/,
  );
});

test('silent terminal updates retain only an explicitly requested, active terminal attention channel', () => {
  const bridge = readFileSync(
    join(
      process.cwd(),
      'modules/system-integration/android/src/main/java/expo/modules/systemintegration/BackgroundExecution.kt',
    ),
    'utf8',
  );
  const show = bridge.slice(bridge.indexOf('fun show('), bridge.indexOf('private fun replyKey('));
  const activeAttention = show.slice(
    show.indexOf('val hasActiveAttention ='),
    show.indexOf('val preserveAttention ='),
  );
  expect(bridge).toContain('private val terminalAttentionIds = ConcurrentHashMap.newKeySet<Int>()');
  expect(show).toContain(
    'val preserveAttentionRequested = options?.get("preserveAttention") == true',
  );
  expect(activeAttention).toContain(
    'terminalAttentionIds.contains(id) || activeNotificationsOrEmpty(manager).any',
  );
  expect(activeAttention).toContain('it.id == id');
  expect(activeAttention).toContain('it.notification.channelId == ATTENTION_CHANNEL');
  expect(activeAttention).toContain('it.notification.extras?.getBoolean("terminal") == true');
  expect(show).toContain(
    'val preserveAttention = !alert && !ongoing && preserveAttentionRequested && hasActiveAttention',
  );
  expect(show).toContain(
    'if (alert || silentAttentionChannel != null || preserveAttention) ATTENTION_CHANNEL else RUNNING_CHANNEL',
  );
  expect(show).toContain('if (channelId == ATTENTION_CHANNEL) NotificationManager.IMPORTANCE_HIGH');
  expect(show).toContain('.setSilent(!alert).setOnlyAlertOnce(!alert)');
  expect(show).toMatch(/if \(!preserveAttention\) \{\s*manager\.createNotificationChannel\(/);
  expect(show.match(/manager\.createNotificationChannel\(/g)).toHaveLength(1);
  expect(show).toMatch(
    /manager\.notify\(id, builder\.build\(\)\)\s*if \(!ongoing && channelId == ATTENTION_CHANNEL\) terminalAttentionIds\.add\(id\)\s*else terminalAttentionIds\.remove\(id\)/,
  );

  const cancel = bridge.slice(
    bridge.indexOf('private fun cancelNotification('),
    bridge.indexOf('private fun actionIntent('),
  );
  const dismissCompleted = bridge.slice(
    bridge.indexOf('fun dismissCompleted('),
    bridge.indexOf('fun clearOrphans('),
  );
  expect(cancel).toMatch(/manager\.cancel\(id\)\s*terminalAttentionIds\.remove\(id\)/);
  expect(dismissCompleted).toMatch(/manager\.cancel\(id\)\s*terminalAttentionIds\.remove\(id\)/);
});

test('Android 16 text replies use an ordinary notice and retire with the owning card', () => {
  const notifications = readFileSync(
    join(
      process.cwd(),
      'modules/system-integration/android/src/main/java/expo/modules/systemintegration/BackgroundExecution.kt',
    ),
    'utf8',
  );
  // Promoted Live Updates hide RemoteInput; ordinary actions remain on the chip.
  expect(notifications).toContain('if (Build.VERSION.SDK_INT < 36) builder.addAction(replyAction)');
  expect(notifications).toContain('putBoolean("android.requestPromotedOngoing", false)');
  expect(notifications).toContain('builder.clearActions()');
  expect(notifications).toContain('.setSilent(true).setOnlyAlertOnce(true)');
  expect(notifications).toContain('else dismissReply(context, id)');
  expect(notifications).toMatch(
    /fun dismiss\(context: Context, id: Int\) \{\s*dismissReply\(context, id\)/,
  );
  // A direct-reply notice must be updated before cancellation, or Android can
  // keep its obsolete input alive through a system lifetime extension.
  const retirement = notifications.slice(
    notifications.indexOf('private fun cancelNotification('),
    notifications.indexOf('private fun actionIntent('),
  );
  expect(retirement).toContain('Notification.Builder.recoverBuilder(context, current)');
  expect(retirement).toContain('.setActions().setRemoteInputHistory(null)');
  expect(retirement).toContain('remove("actionToken")');
  expect(retirement.indexOf('manager.notify(id, retired)')).toBeGreaterThan(-1);
  expect(retirement.indexOf('manager.notify(id, retired)')).toBeLessThan(
    retirement.indexOf('manager.cancel(id)'),
  );
  expect(retirement).toMatch(
    /val currentExtras = current\?\.extras\s*if \(current != null && currentExtras != null &&/,
  );
  expect(retirement).toMatch(
    /try\s*\{\s*val retired = Notification\.Builder\.recoverBuilder\(context, current\)[\s\S]*?manager\.notify\(id, retired\)\s*\}\s*catch \(_: RuntimeException\)/,
  );
});

test('notification lookups and broadcast action validation tolerate OEM manager failures without swallowing Errors', () => {
  const androidRoot = join(
    process.cwd(),
    'modules/system-integration/android/src/main/java/expo/modules/systemintegration',
  );
  const bridge = readFileSync(join(androidRoot, 'BackgroundExecution.kt'), 'utf8');
  const actions = readFileSync(join(androidRoot, 'BackgroundTaskActions.kt'), 'utf8');

  expect(bridge).toMatch(
    /internal fun activeNotificationsOrEmpty\(manager: NotificationManager\): Array<out StatusBarNotification> =\s*try\s*\{\s*manager\.activeNotifications\.orEmpty\(\)\s*\}\s*catch \(_: RuntimeException\)\s*\{\s*emptyArray<StatusBarNotification>\(\)\s*\}/,
  );
  expect(bridge.replace('manager.activeNotifications.orEmpty()', '')).not.toContain(
    '.activeNotifications',
  );
  expect(bridge).not.toMatch(/notification\.extras\.(?:getBoolean|getString)/);

  const clearOrphans = bridge.slice(bridge.indexOf('fun clearOrphans('));
  expect(clearOrphans).toMatch(
    /try\s*\{\s*cancelNotification\(context, entry\.id\)\s*\}\s*catch \(_: RuntimeException\)/,
  );

  expect(actions).toContain(
    'val manager = context.getSystemService(NotificationManager::class.java) ?: return',
  );
  expect(actions).toContain('BackgroundExecution.activeNotificationsOrEmpty(manager)');
  expect(actions).toContain('if (notification.extras?.getString("actionToken") != token) return');
  expect(actions).not.toMatch(/\.activeNotifications\b/);
});

test('connection cards remain ordinary ongoing notifications with immutable background disconnect actions', () => {
  const bridge = readFileSync(
    join(
      process.cwd(),
      'modules/system-integration/android/src/main/java/expo/modules/systemintegration/BackgroundExecution.kt',
    ),
    'utf8',
  );
  expect(bridge).toContain('val promoted = ongoing && actions?.get("promoted") != false');
  expect(bridge).toContain('putBoolean("android.requestPromotedOngoing", promoted)');
  expect(bridge).toContain('if (promoted) putString("android.shortCriticalText"');
  expect(bridge).toContain(
    'if (mutable) PendingIntent.FLAG_MUTABLE else PendingIntent.FLAG_IMMUTABLE',
  );
});

test('task and connection notices stay a flat list labelled in the header line', () => {
  const bridge = readFileSync(
    join(
      process.cwd(),
      'modules/system-integration/android/src/main/java/expo/modules/systemintegration/BackgroundExecution.kt',
    ),
    'utf8',
  );
  expect(bridge).not.toContain('setGroup(');
  expect(bridge).toContain('(options?.get("subText") as? String)?.let { builder.setSubText(it) }');
  expect(bridge).toContain('if (options?.get("connection") == true) builder.setShowWhen(false)');
  expect(bridge).toContain('actionIntent(context, id, token, button["id"]');
});

test('the service and the notification bridge draw one brand color on one channel', () => {
  const bridge = readFileSync(
    join(
      process.cwd(),
      'modules/system-integration/android/src/main/java/expo/modules/systemintegration/BackgroundExecution.kt',
    ),
    'utf8',
  );
  const runtime = readFileSync(join(__dirname, '../AndroidBackgroundActivityRuntime.ts'), 'utf8');
  const brand = bridge.match(/BRAND_COLOR = 0xFF([0-9A-F]{6})\.toInt\(\)/)?.[1];
  expect(brand).toBeDefined();
  expect(runtime).toContain(`color: '#${brand}'`);
  const channel = service.match(/CHANNEL_ID = "([^"]+)"/)?.[1];
  expect(channel).toBeDefined();
  expect(bridge).toContain(`RUNNING_CHANNEL = "${channel}"`);
});
