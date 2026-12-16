import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const source = readFileSync(
  join(__dirname, '../android/src/main/java/expo/modules/storebilling/StoreBillingModule.kt'),
  'utf8',
);

test('serializes BillingClient teardown onto the main looper alongside launchBillingFlow', () => {
  const onDestroy = source.split('OnDestroy {')[1]?.split('private fun closeClientOnMain(')[0];
  expect(onDestroy).toBeDefined();
  expect(onDestroy).toMatch(
    /\+\+connectionAttempt[\s\S]*?val clientToClose = billingClient\s*billingClient = null\s*productsById\.clear\(\)\s*if \(clientToClose != null\) closeClientOnMain\(clientToClose\)/,
  );
  expect(onDestroy).not.toContain('billingClient?.endConnection()');

  const closeHelper = source
    .split('private fun closeClientOnMain(')[1]
    ?.split('private fun ensureConnected(')[0];
  expect(closeHelper).toMatch(
    /mainHandler\.post\s*\{\s*try\s*\{\s*client\.endConnection\(\)\s*\}\s*catch \(_: Exception\)/,
  );
  expect(closeHelper).not.toContain('runCatching');
});

test('discards a wedged BillingClient on synchronous startConnection failure and ignores stale callbacks', () => {
  const connectBlock = source
    .split('private fun ensureConnected(')[1]
    ?.split('private fun settleConnection(')[0];
  expect(connectBlock).toBeDefined();

  // Both listener callbacks must verify attempt and client identity before touching pendingPurchase or queues.
  const setupBlock = connectBlock
    ?.split('override fun onBillingSetupFinished')[1]
    ?.split('override fun onBillingServiceDisconnected')[0];
  expect(setupBlock).toMatch(
    /workerHandler\.post\s*\{\s*if \(destroyed \|\| attempt != connectionAttempt \|\| billingClient !== client\) return@post/,
  );

  const disconnectBlock = connectBlock
    ?.split('override fun onBillingServiceDisconnected')[1]
    ?.split('} catch (_: Exception)')[0];
  expect(disconnectBlock).toMatch(
    /workerHandler\.post\s*\{\s*if \(destroyed \|\| attempt != connectionAttempt \|\| billingClient !== client\) return@post\s*pendingPurchase\?\.let \{ failPurchase\(it, "ERR_PLAY_UNAVAILABLE"\) \}\s*settleConnection\(null, "ERR_PLAY_UNAVAILABLE"\)/,
  );

  // Synchronous startConnection() failure must invalidate the attempt, drop the wedged client, close it on main, and reject waiters.
  expect(connectBlock).toMatch(
    /\}\s*catch \(_: Exception\)\s*\{[\s\S]*?if \(attempt == connectionAttempt && billingClient === client\)\s*\{\s*\+\+connectionAttempt\s*billingClient = null\s*productsById\.clear\(\)\s*\}\s*closeClientOnMain\(client\)\s*settleConnection\(null, "ERR_PLAY_UNAVAILABLE"\)\s*\}/,
  );
});

test('guards synchronous launchBillingFlow exceptions on the main thread', () => {
  const launchBlock = source
    .split('private fun launchPurchase(')[1]
    ?.split('private fun schedulePendingPurchaseRecovery(')[0];
  expect(launchBlock).toMatch(
    /val code = try\s*\{\s*client\.launchBillingFlow\(activity, params\)\.responseCode\s*\} catch \(_: Exception\)\s*\{\s*workerHandler\.post \{ failPurchase\(pending, "ERR_PLAY_UNAVAILABLE"\) \}\s*return@Runnable\s*\}/,
  );
});
