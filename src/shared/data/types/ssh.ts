import * as z from 'zod';

const text = (max: number) =>
  z
    .string()
    .max(max)
    .refine((value) => !value.includes('\0'));
export const DEFAULT_SSH_AI_PERMISSIONS = { read: true, writeAndExecute: false };
const SshAiPermissionsSchema = z.strictObject({ read: z.boolean(), writeAndExecute: z.boolean() });

export const SshProfileFieldsSchema = z.object({
  isEnabled: z.boolean().default(true),
  aiPermissions: SshAiPermissionsSchema.default(DEFAULT_SSH_AI_PERMISSIONS),
  name: text(100).trim().min(1),
  host: text(253)
    .trim()
    .min(1)
    .refine((value) => !/[\s/@]/.test(value)),
  port: z.number().int().min(1).max(65535),
  username: text(256).trim().min(1),
  authMethod: z.enum(['password', 'privateKey', 'none']),
  /** '.' keeps the SSH account's default directory; otherwise an absolute POSIX path. */
  remoteDirectory: text(4096)
    .trim()
    .refine((value) => value === '.' || value.startsWith('/'))
    .default('.'),
});
export type SshProfileFields = z.infer<typeof SshProfileFieldsSchema>;
export const SshReferenceSchema = z.object({ id: z.uuid(), revision: z.uuid() });
export type SshReference = z.infer<typeof SshReferenceSchema>;
/** Display-only message span; connection selection and authorization remain session-owned. */
export const SshTextReferenceSchema = z.strictObject({
  type: z.literal('ssh'),
  label: z.string().min(1),
  offset: z.number().int().nonnegative(),
});
export type SshTextReference = z.infer<typeof SshTextReferenceSchema>;
export type SshProfile = SshProfileFields &
  SshReference & {
    fingerprint: string | null;
  };
const createSshCredentialSchema = () =>
  z.discriminatedUnion('authMethod', [
    z.object({ authMethod: z.literal('password'), password: text(65536).min(1) }),
    z.object({
      authMethod: z.literal('privateKey'),
      privateKey: text(65536).min(1),
      passphrase: text(65536).optional(),
    }),
  ]);
let sshCredentialSchema: ReturnType<typeof createSshCredentialSchema> | undefined;
export const getSshCredentialSchema = () => (sshCredentialSchema ??= createSshCredentialSchema());
export type SshCredential = z.infer<ReturnType<typeof getSshCredentialSchema>>;

export const SaveSshProfileSchema = z
  .object({
    profile: SshProfileFieldsSchema.extend({ aiPermissions: SshAiPermissionsSchema.optional() }),
    previous: SshReferenceSchema.optional(),
    credential: z.lazy(getSshCredentialSchema).optional(),
  })
  .refine(({ profile, credential }) => profile.authMethod !== 'none' || credential === undefined, {
    path: ['credential'],
  });
export type SaveSshProfile = z.input<typeof SaveSshProfileSchema>;
export const SshCommandSchema = text(32768).min(1);
export const SshCommandInputSchema = z.strictObject({
  command: SshCommandSchema,
  cwd: text(4096).optional(),
  stdin: text(262144).optional(),
  timeout_seconds: z.number().int().min(1).max(600).optional(),
});
export type SshCommandInput = z.infer<typeof SshCommandInputSchema>;
export const SshFilePathSchema = text(4096).min(1);
export const SshFileRequestSchema = z.discriminatedUnion('operation', [
  z.strictObject({ operation: z.literal('list'), path: SshFilePathSchema }),
  z.strictObject({ operation: z.literal('read'), path: SshFilePathSchema }),
  z.strictObject({
    operation: z.literal('write'),
    path: SshFilePathSchema,
    content: text(262144),
    overwrite: z.boolean(),
  }),
]);
export type SshFileRequest = z.infer<typeof SshFileRequestSchema>;
export type SshFileEntry = {
  name: string;
  type: 'directory' | 'file' | 'symlink' | 'other';
  size: number | null;
  modifiedAt: number | null;
};
export type SshFileResult = {
  state: 'not-started' | 'completed' | 'unknown';
  path: string;
  entries: SshFileEntry[];
  content: string;
  bytes: number;
  truncated: boolean;
  error?: SshErrorCode;
  diagnostics?: SshDiagnostics;
};
export type SshTransferProgress = { transferred: number; total: number | null };
export type SshAuthenticationRequest = {
  id: string;
  destination: string;
  name: string;
  instruction: string;
  prompts: { text: string; echo: boolean }[];
  expiresAt: number;
};
export type SshDiagnostics = {
  phase: 'connect' | 'handshake' | 'authentication' | 'command' | 'sftp' | 'transfer';
  code: number;
  hostKeyType: number;
  keyExchange: string;
  cipher: string;
  authenticationMethods: string;
  reused: boolean;
};

export const SshErrorCodeSchema = z.enum([
  'ai-permission',
  'disabled',
  'unavailable',
  'invalid-input',
  'busy',
  'cancelled',
  'timeout',
  'resolve',
  'connection',
  'handshake',
  'host-key',
  'authentication',
  'channel',
  'command',
  'changed',
  'credential',
  'storage',
  'sftp',
  'not-found',
  'permission',
  'file-exists',
  'file-too-large',
  'binary-file',
  'path',
  'local-file',
  'authentication-required',
]);
export type SshErrorCode = z.infer<typeof SshErrorCodeSchema>;
export class SshError extends Error {
  constructor(readonly code: SshErrorCode) {
    super(`SSH: ${code}`);
    this.name = 'SshError';
  }
}

/** A failed download retains whether remote execution may already have started. */
export class SshDownloadError extends SshError {
  constructor(
    code: SshErrorCode,
    readonly state: 'not-started' | 'unknown',
  ) {
    super(code);
    this.name = 'SshDownloadError';
  }
}

export type SshCommandResult = {
  state: 'not-started' | 'exited' | 'unknown';
  stdout: string;
  stderr: string;
  /** Bytes received before truncation; null when the native bridge lost the final result. */
  stdoutBytes: number | null;
  stderrBytes: number | null;
  exitCode: number | null;
  truncated: boolean;
  error?: SshErrorCode;
  diagnostics?: SshDiagnostics;
};
export type SshOutput = { stream: 'stdout' | 'stderr'; text: string };

/** A live conversation binding, optionally inherited from the Agent. */
export type SshTarget = {
  selectionId: string;
  profile: SshProfile;
  defaultAgentId?: string;
};
