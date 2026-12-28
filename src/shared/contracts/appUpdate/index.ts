export const APP_UPDATE_STALE_MS = 6 * 60 * 60 * 1000;

export type DomesticAppStore = 'honor' | 'xiaomi' | 'oppo' | 'vivo';
export type AppUpdateChannel = 'apk' | 'google-play' | 'app-store' | 'domestic-stores';

export type AppUpdateRelease = {
  /** Channel-qualified release identity; also used to throttle reminders. */
  id: string;
  currentVersion: string;
  /** What the distribution source published with this version, when it publishes anything. */
  notes: string | null;
} & (
  | { channel: 'apk'; latestVersion: string; downloadUrl: string; checksumUrl: string }
  /** Google Play exposes a build number, not a public version name. */
  | { channel: 'google-play'; latestVersion: null; storeUrl: string }
  | { channel: 'app-store'; latestVersion: string; storeUrl: string }
  | {
      channel: 'domestic-stores';
      store: DomesticAppStore;
      latestVersion: string | null;
      notesSource: 'gitcode' | 'github' | 'store';
    }
);

export type ApkUpdateRelease = Extract<AppUpdateRelease, { channel: 'apk' }>;

export function isMarkdownReleaseNotes(release: AppUpdateRelease): boolean {
  return (
    release.channel === 'apk' ||
    (release.channel === 'domestic-stores' &&
      (release.notesSource === 'gitcode' || release.notesSource === 'github'))
  );
}

export type AppUpdateResult =
  | ({ status: 'available' } & AppUpdateRelease)
  | { status: 'upToDate'; currentVersion: string }
  | {
      status: 'unavailable';
      reason:
        | 'unsupported'
        | 'unknownVersion'
        | 'noRelease'
        | 'nativeUnavailable'
        | 'storefrontUnavailable';
    };

export type AppUpdateFailureReason = 'download' | 'verification' | 'incompatiblePackage';

export type AppUpdateDownload =
  | { status: 'idle' }
  | {
      status: 'downloading';
      release: ApkUpdateRelease;
      receivedBytes: number;
      totalBytes: number | null;
    }
  | { status: 'verifying' | 'ready'; release: ApkUpdateRelease }
  | { status: 'failed'; release: ApkUpdateRelease; reason: AppUpdateFailureReason };

export interface AppUpdateModule {
  readonly channel: AppUpdateChannel | null;
  readonly isEnabled: boolean;
  /** The configured minimum only when the installed native version is below it. */
  checkRequiredVersion(): Promise<string | null>;
  check(signal?: AbortSignal, options?: { force?: boolean }): Promise<AppUpdateResult>;
  openStore(release: AppUpdateRelease): Promise<void>;
  /** Opens the validated official APK download URL in the system browser as a fallback. */
  openBrowserDownload(release: ApkUpdateRelease): Promise<void>;
  /** One app-owned transfer, shared by every screen. Completion never installs automatically. */
  download(release: ApkUpdateRelease): Promise<void>;
  cancelDownload(): Promise<void>;
  /** Release notes for the UI language; a failed lookup degrades to no notes. */
  releaseNotes(release: AppUpdateRelease, language: string): Promise<string | null>;
  /** Latest settled non-aborted check result in this session, shared across screens. */
  getLatestCheck(): AppUpdateResult | null;
  subscribeCheck(listener: (result: AppUpdateResult) => void): () => void;
  getDownload(): AppUpdateDownload;
  subscribeDownload(listener: () => void): () => void;
  install(): Promise<'opened' | 'permissionRequired' | 'invalidPackage'>;
  requestInstallPermission(): Promise<boolean>;
}
