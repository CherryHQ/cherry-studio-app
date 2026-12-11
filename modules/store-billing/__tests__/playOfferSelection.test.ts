import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const source = readFileSync(
  join(__dirname, '../android/src/main/java/expo/modules/storebilling/StoreBillingModule.kt'),
  'utf8',
);

test('rejects stale Play offer tokens instead of substituting a different offer', () => {
  expect(source).toMatch(
    /if \(offerToken != null\) return matches\.firstOrNull \{ it\.offerToken == offerToken \}\s+return/,
  );
  expect(source).toMatch(
    /val offer = resolveOffer\(details, basePlanId, offerToken\)\s+\?: return failPurchase\(pending, "ERR_OFFER_NOT_FOUND"\)/,
  );
});

test('quotes the base plan first and uses the final pricing phase', () => {
  expect(source).toContain(
    'return matches.firstOrNull { it.offerId == null } ?: matches.firstOrNull()',
  );
  expect(source).toContain('offer.pricingPhases.pricingPhaseList.lastOrNull()');
});
