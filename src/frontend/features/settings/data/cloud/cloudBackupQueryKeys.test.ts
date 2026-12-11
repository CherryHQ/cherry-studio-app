import { QueryClient } from '@tanstack/react-query';

import { createAsyncActionMachine } from '@/frontend/utils/asyncAction';

import {
  CLOUD_BACKUP_SETTINGS_KEY,
  cloudBackupListKey,
  persistCloudBackupChange,
} from './cloudBackupQueryKeys';

test('isolates cached entries by revision and invalidates provider caches after a save outlives its form', async () => {
  const queryClient = new QueryClient({ defaultOptions: { queries: { gcTime: Infinity } } });
  const oldList = cloudBackupListKey('s3', 'old-destination');
  const newList = cloudBackupListKey('s3', 'new-destination');
  const webdavList = cloudBackupListKey('webdav', 'webdav-destination');
  queryClient.setQueryData(oldList, ['old.zip']);
  expect(queryClient.getQueryData(newList)).toBeUndefined();
  queryClient.setQueryData(newList, ['new.zip']);
  queryClient.setQueryData(webdavList, []);
  queryClient.setQueryData(CLOUD_BACKUP_SETTINGS_KEY, { s3: 'old-destination' });

  const action = createAsyncActionMachine();
  let finishSave!: () => void;
  const save = new Promise<void>((resolve) => {
    finishSave = resolve;
  });
  const updateForm = jest.fn();
  const running = action.run(async ({ isCurrent }) => {
    await persistCloudBackupChange(save, queryClient, 's3');
    if (isCurrent()) updateForm();
  });
  action.deactivate();
  finishSave();
  await running;

  expect(updateForm).not.toHaveBeenCalled();
  expect(queryClient.getQueryState(CLOUD_BACKUP_SETTINGS_KEY)?.isInvalidated).toBe(true);
  expect(queryClient.getQueryState(oldList)?.isInvalidated).toBe(true);
  expect(queryClient.getQueryState(newList)?.isInvalidated).toBe(true);
  expect(queryClient.getQueryState(webdavList)?.isInvalidated).toBe(false);
});

test('invalidates only the list that was changed by a successful deletion', async () => {
  const queryClient = new QueryClient({ defaultOptions: { queries: { gcTime: Infinity } } });
  const updatedList = cloudBackupListKey('webdav', 'updated');
  const otherList = cloudBackupListKey('webdav', 'other');
  queryClient.setQueryData(updatedList, []);
  queryClient.setQueryData(otherList, []);
  queryClient.setQueryData(CLOUD_BACKUP_SETTINGS_KEY, { webdav: 'other' });

  await persistCloudBackupChange(Promise.resolve(), queryClient, 'webdav', 'updated');

  expect(queryClient.getQueryState(updatedList)?.isInvalidated).toBe(true);
  expect(queryClient.getQueryState(otherList)?.isInvalidated).toBe(false);
  expect(queryClient.getQueryState(CLOUD_BACKUP_SETTINGS_KEY)?.isInvalidated).toBe(false);
});
