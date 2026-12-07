/**
 * MCP Server entity types.
 *
 * MOBILE SYNC DIVERGENCE: desktop's `McpServer` describes a launcher for four
 * transports plus a registry install lifecycle. Mobile connects to remote
 * Streamable HTTP endpoints or bundled in-process plugins and installs no code.
 * Plugin credentials belong to a separate device-local authorization store.
 */

import * as z from 'zod';

/** Durable identities survive app upgrades/downgrades; availability is a runtime registry concern. */
export const BuiltInMcpIdSchema = z
  .string()
  .min(1)
  .max(128)
  .regex(/^[a-z][a-z0-9]*(?:[-_.][a-z0-9]+)*$/);

/**
 * Shared server identity and tool availability as stored on device.
 *
 * `endpointUrl` is the complete MCP endpoint (e.g. `https://example.com/mcp`).
 * `headers` carries user-configured HTTP authentication and routing metadata.
 * Protocol version, server info and the tool list are connection results, not
 * configuration, and so are absent here by design.
 *
 * `disabledTools` holds raw tool names exactly as the server reports them.
 * Desktop's rule vocabulary also admits minted ids and server wildcards, but
 * neither end has ever written one, and mobile's row cannot sync to desktop's
 * anyway, so a name is the whole rule here.
 */
const McpServerBaseSchema = z.strictObject({
  id: z.uuidv4(),
  name: z.string().min(1),
  isEnabled: z.boolean(),
  disabledTools: z.array(z.string()),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});

/** Opaque device-local grant reference; tokens never enter connection records. */
export const McpOAuthReferenceSchema = z.strictObject({
  authorizationId: z.uuidv4(),
  /** Public client ID or metadata URL explicitly configured by the user. */
  clientId: z.string().trim().min(1).optional(),
});

export const RemoteMcpServerSchema = McpServerBaseSchema.extend({
  origin: z.literal('remote').optional(),
  endpointUrl: z.url(),
  headers: z.record(z.string(), z.string()).optional(),
  oauth: McpOAuthReferenceSchema.optional(),
  /** Delivered and owned by the enterprise server. */
  isManaged: z.boolean().optional(),
});

export const BuiltInMcpServerSchema = McpServerBaseSchema.extend({
  origin: z.literal('builtin'),
  builtinId: BuiltInMcpIdSchema,
  authorizationId: z.uuidv4(),
  endpointUrl: z.null(),
  headers: z.never().optional(),
});

export const McpServerSchema = z.union([RemoteMcpServerSchema, BuiltInMcpServerSchema]);
export type McpServer = z.infer<typeof McpServerSchema>;

export type RemoteMcpServer = z.infer<typeof RemoteMcpServerSchema>;
