import type { Translate } from '../translation';

function checkCalls(t: Translate, id: string, key: string) {
  t(`plugins.catalog.${id}.name`);
  // @ts-expect-error a dynamic ID cannot make up a new field
  t(`plugins.catalog.${id}.bogus`);
  // @ts-expect-error unbounded strings are not translation keys
  t(key);
  t('common.cancel');
  t('cloud.remainingPercent', { percent: '50%' });
  // @ts-expect-error percentage labels need the sign and spacing from the app locale
  t('remoteAgent.uploadProgress', { percent: 50 });
  t('chat.sources.count', { count: 2 });
  // @ts-expect-error the catalog defines all permitted keys
  t('common.missingLabel');
  // @ts-expect-error interpolated text requires values
  t('cloud.remainingPercent');
  // @ts-expect-error interpolation names are part of the contract
  t('cloud.remainingPercent', { value: '50%' });
  // @ts-expect-error plural categories are selected by the runtime
  t('chat.sources.count_other', { count: 2 });
  // @ts-expect-error plural selection requires a numeric count
  t('chat.sources.count', { count: '2' });
  // @ts-expect-error all values are required
  t('chat.subagent.progress', { count: 2 });
}

it('exercises translation signatures during type checking only', () => {
  expect(typeof checkCalls).toBe('function');
});
