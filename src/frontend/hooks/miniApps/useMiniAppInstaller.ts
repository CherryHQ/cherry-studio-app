import { useToast } from '@cherrystudio/ui/components';
import { useRouter } from 'expo-router';
import { useCallback, useState } from 'react';

import { miniAppHref } from '@/frontend/appShell/navigation/miniAppRoute';
import type { MiniAppInstallConfirmOptions } from '@/frontend/components/MiniApp';
import { useBackendModule } from '@/frontend/data';
import { useAsyncAction } from '@/frontend/hooks/useAsyncAction';
import type { MiniAppInstallOptions, MiniAppModule } from '@/shared/contracts/miniApps';
import { isMiniAppError, type MiniAppPreview } from '@/shared/miniApp';

type FileSource = { kind: 'file'; uri: string; filename?: string; fileEntryId?: string };
type Source =
  | FileSource
  | { kind: 'url'; url: string }
  | { kind: 'html'; html: string; title: string };
type Input = Source | (() => Promise<FileSource | null>);
type Review = { source: Source; preview: MiniAppPreview };
type Labels = {
  (
    key:
      | 'miniApps.error.loadFailed'
      | 'miniApps.error.installFailed'
      | 'miniApps.install.success'
      | 'miniApps.error.actionFailed',
  ): string;
  (key: 'miniApps.install.updated', options: { version: string }): string;
};

function previewSource(api: MiniAppModule, source: Source, signal: AbortSignal) {
  switch (source.kind) {
    case 'file':
      return api.previewFromFile({ uri: source.uri, filename: source.filename, signal });
    case 'url':
      return api.previewFromUrl({ url: source.url, signal });
    case 'html':
      return api.previewFromHtml({ html: source.html, title: source.title });
  }
}

function installSource(api: MiniAppModule, source: Source, options: MiniAppInstallOptions) {
  switch (source.kind) {
    case 'file':
      return api.installFromFile(
        { uri: source.uri, filename: source.filename, fileEntryId: source.fileEntryId },
        options,
      );
    case 'url':
      return api.installFromUrl({ url: source.url }, options);
    case 'html': {
      if (!('manifest' in options.reviewed))
        throw new Error('HTML installation requires a preview');
      return api.installFromHtml(
        { html: source.html, title: source.title, id: options.reviewed.manifest.id },
        options,
      );
    }
  }
}

// Keep the reviewed source with the preview. Re-rendering a viewer must never replace
// the HTML, URL or file identity the user just authorized.
export function useMiniAppInstaller(t: Labels) {
  const api = useBackendModule('miniApps');
  const router = useRouter();
  const { toast } = useToast();
  const { run, kind, getState } = useAsyncAction<'inspect' | 'install'>();
  const [review, setReview] = useState<Review | null>(null);
  const [error, setError] = useState<string | null>(null);
  const openRunner = useCallback(
    (id: string, pinned = false) => router.push(miniAppHref(id, pinned)),
    [router],
  );
  const loadPreview = useCallback(
    (source: Source, signal: AbortSignal) => previewSource(api, source, signal),
    [api],
  );

  const inspect = useCallback(
    async (
      input: Input,
      options?: { preview?: MiniAppPreview; onError?: (message: string) => void },
    ) => {
      const outcome = await run(
        async ({ signal }) => {
          const source = typeof input === 'function' ? await input() : input;
          signal.throwIfAborted();
          if (!source) return null;
          const preview = options?.preview ?? (await loadPreview(source, signal));
          return { source, preview };
        },
        { kind: 'inspect' },
      );
      if (outcome.status === 'completed' && outcome.value) {
        setError(null);
        setReview(outcome.value);
        return true;
      }
      if (outcome.status === 'failed') {
        const message = isMiniAppError(outcome.error)
          ? outcome.error.message
          : t('miniApps.error.loadFailed');
        if (options?.onError) options.onError(message);
        else toast.show({ label: message, variant: 'danger' });
      }
      return false;
    },
    [run, loadPreview, t, toast],
  );

  async function install(input: Input, options: MiniAppInstallOptions, openAfterInstall: boolean) {
    const outcome = await run(
      async ({ signal }) => {
        setError(null);
        const source = typeof input === 'function' ? await input() : input;
        signal.throwIfAborted();
        if (!source) return null;
        return installSource(api, source, { ...options, signal });
      },
      { kind: 'install' },
    );
    const updating = 'updateAppId' in options.reviewed;
    if (outcome.status === 'failed') {
      const message = isMiniAppError(outcome.error)
        ? outcome.error.message
        : t('miniApps.error.installFailed');
      if (updating) toast.show({ label: message, variant: 'danger' });
      else setError(message);
      return;
    }
    if (outcome.status !== 'completed' || !outcome.value) return;
    const installed = outcome.value;
    setReview(null);
    toast.show({
      label: updating
        ? t('miniApps.install.updated', { version: installed.manifest.version })
        : t('miniApps.install.success'),
      variant: 'success',
    });
    if (openAfterInstall) {
      try {
        openRunner(installed.id);
      } catch {
        toast.show({ label: t('miniApps.error.actionFailed'), variant: 'danger' });
      }
    }
  }
  const installing = kind === 'install';
  return {
    inspect,
    openRunner,
    filePreviewOptions: (source: FileSource, id: string) => ({
      queryKey: ['mini-apps', 'file-preview', id, source.uri] as const,
      queryFn: ({ signal }: { signal: AbortSignal }) => loadPreview(source, signal),
      networkMode: 'always' as const,
      retry: false as const,
    }),
    installing,
    loadingPreview: kind === 'inspect',
    update: (input: FileSource | (() => Promise<FileSource | null>), appId: string) =>
      install(input, { reviewed: { updateAppId: appId } }, false),
    sheetProps: {
      preview: review?.preview ?? null,
      open: review !== null,
      installing,
      error,
      onClose: () => {
        if (getState().status === 'idle') setReview(null);
      },
      onConfirm: ({ openAfterInstall, ...options }: MiniAppInstallConfirmOptions) => {
        if (!review || options.reviewed !== review.preview) return;
        return install(review.source, options, openAfterInstall);
      },
    },
  };
}
