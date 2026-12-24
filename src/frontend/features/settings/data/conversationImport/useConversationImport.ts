import { haptics } from '@cherrystudio/ui/haptics';
import * as DocumentPicker from 'expo-document-picker';
import { File, Paths } from 'expo-file-system';
import { useFocusEffect } from 'expo-router';
import { useCallback, useRef, useState } from 'react';
import { Keyboard, Platform } from 'react-native';

import { useBackendModule } from '@/frontend/data/BackendProvider';
import { useAsyncAction } from '@/frontend/hooks/useAsyncAction';
import { useBackupState } from '@/frontend/hooks/useBackupState';
import {
  ConversationImportError,
  type ConversationImportOptions,
  type ConversationImportProgress,
  type ConversationImportResult,
  type ConversationImportSession,
  type ConversationImportSummary,
  type ConversationSource,
} from '@/shared/contracts/conversationImport';

type Outcome =
  | { kind: 'success'; result: ConversationImportResult }
  | { kind: 'error'; error: ConversationImportError };

function removeCopies(uris: string[]) {
  for (const uri of uris) {
    if (!uri.startsWith(Paths.cache.uri)) continue;
    try {
      const copy = new File(uri);
      if (copy.exists) copy.delete();
    } catch {
      /* Picker cache cleanup cannot change a committed result. */
    }
  }
}

export function useConversationImport(initialSource: ConversationSource) {
  const importer = useBackendModule('conversationImport');
  const { state: backup } = useBackupState();
  const { isRunning, run, abort, isActive, activate, deactivate } = useAsyncAction({
    autoActivate: false,
  });
  const [source, setSource] = useState(initialSource);
  const [fromFiles, setFromFiles] = useState(initialSource !== 'deepseek');
  const [progress, setProgress] = useState<ConversationImportProgress>();
  const [outcome, setOutcome] = useState<Outcome>();
  const [preview, setPreview] = useState<Readonly<ConversationImportSummary>>();
  const session = useRef<ConversationImportSession | undefined>(undefined);
  const disabled = backup.phase !== 'idle' || isRunning;

  useFocusEffect(
    useCallback(() => {
      activate();
      return () => {
        deactivate({ release: 'settled' });
        void session.current?.dispose();
        session.current = undefined;
        setPreview(undefined);
        setProgress(undefined);
      };
    }, [activate, deactivate]),
  );

  function clear() {
    void session.current?.dispose();
    session.current = undefined;
    setPreview(undefined);
    setProgress(undefined);
    setOutcome(undefined);
  }

  function reset() {
    clear();
    setSource(initialSource);
    setFromFiles(initialSource !== 'deepseek');
  }

  function selectFiles() {
    if (disabled) return;
    Keyboard.dismiss();
    void run(async ({ signal, isCurrent }) => {
      // On Android the picker copies every stream in the UI thread's activity-result callback.
      const copyToCacheDirectory = Platform.OS !== 'android';
      let copies: string[] = [];
      let manifest = false;
      try {
        const result = await DocumentPicker.getDocumentAsync({
          type: [
            'application/zip',
            'application/x-zip-compressed',
            'application/octet-stream',
            'application/json',
            'text/json',
            'text/plain',
          ],
          multiple: true,
          copyToCacheDirectory,
        });
        if (result.canceled) return;
        if (copyToCacheDirectory) copies = result.assets.map((asset) => asset.uri);
        if (!isCurrent()) return;
        clear();
        setFromFiles(true);
        setProgress({ phase: 'reading', completed: 0, total: 100 });
        manifest =
          result.assets.length === 1 && result.assets[0].name.toLowerCase() === 'manifest.json';
        const prepared = await importer.prepareFiles(result.assets, {
          signal,
          onProgress: (value) => {
            if (isCurrent()) setProgress(value);
          },
        });
        if (!isCurrent()) {
          await prepared.dispose();
          return;
        }
        session.current = prepared;
        setPreview(prepared.preview);
        setProgress(undefined);
      } catch (error) {
        if (!isCurrent()) return;
        clear();
        setFromFiles(true);
        const failure =
          error instanceof ConversationImportError ? error : new ConversationImportError('failed');
        setOutcome({
          kind: 'error',
          error:
            manifest && ['invalid', 'empty', 'unsupported'].includes(failure.code)
              ? new ConversationImportError('manifest')
              : failure,
        });
        haptics.error();
      } finally {
        removeCopies(copies);
      }
    });
  }

  function start(url: string) {
    if (disabled) return;
    const current = session.current;
    if (fromFiles && (!current || current.preview.source !== source)) return;
    Keyboard.dismiss();
    void run(async ({ signal, isCurrent }) => {
      session.current = undefined;
      setPreview(undefined);
      setOutcome(undefined);
      setProgress(
        current
          ? { phase: 'importing', completed: 0, total: current.preview.sessions }
          : { phase: 'downloading', completed: 0, total: null },
      );
      const options: ConversationImportOptions = {
        signal,
        onProgress: (value) => {
          if (isCurrent()) setProgress(value);
        },
      };
      try {
        const result = current
          ? await current.commit(options)
          : await importer.importFromUrl(url, options);
        // Cancellation racing a completed transaction must still show the committed outcome.
        if (!isActive()) return;
        haptics.success();
        setOutcome({ kind: 'success', result });
      } catch (error) {
        if (!isCurrent()) return;
        haptics.error();
        setOutcome({
          kind: 'error',
          error:
            error instanceof ConversationImportError
              ? error
              : new ConversationImportError('failed'),
        });
      } finally {
        await current?.dispose();
      }
    });
  }

  return {
    source,
    fromFiles,
    preview,
    progress,
    outcome,
    disabled,
    busy: isRunning && !!progress && !outcome,
    selectFiles,
    start,
    reset,
    cancel: () => {
      abort();
      setProgress(undefined);
    },
    dismissError: () => {
      setOutcome(undefined);
      setProgress(undefined);
    },
    useLink: () => {
      clear();
      setSource('deepseek');
      setFromFiles(false);
    },
    acceptSource: () => {
      if (preview) setSource(preview.source);
    },
  };
}
