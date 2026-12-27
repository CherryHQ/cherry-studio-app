import * as z from 'zod';

import { FileEntryIdSchema, SafeNameSchema } from '../file';
import { VideoInputSchema, VideoRequestSchema } from '../video';
import { VideoClipSchema, VideoLayoutSchema, type VideoClip } from '../videoEditing';

export const BOARD_EXTENSION = 'cherryboard';
export const BOARD_MEDIA_TYPE = 'application/vnd.cherrystudio.video-board+json';

const point = { x: z.number(), y: z.number() };
const position = { ...point, id: z.uuid() };
export type BoardClip = VideoClip;
const sequenceItem = z.union([VideoClipSchema, z.strictObject({ id: z.uuid(), nodeId: z.uuid() })]);
export type BoardSequenceItem = z.infer<typeof sequenceItem>;

const source = VideoInputSchema.extend({ nodeId: z.uuid().optional() });
export type BoardInput = z.infer<typeof source>;
const recipeSchema = VideoRequestSchema.extend({
  uniqueModelId: VideoRequestSchema.shape.uniqueModelId.optional(),
  prompt: z.string(),
  textId: z.uuid().optional(),
  inputs: z.array(source),
  shots: z.array(z.strictObject({ id: z.uuid(), prompt: z.string(), seconds: z.int().positive() })),
});
export type VideoRecipe = z.infer<typeof recipeSchema>;

const nodeSchema = z.discriminatedUnion('kind', [
  z.strictObject({ ...position, kind: z.literal('text'), text: z.string() }),
  z.strictObject({
    ...position,
    kind: z.literal('asset'),
    fileId: FileEntryIdSchema,
    media: z.enum(['image', 'audio', 'video']),
    creationId: z.string().min(1).optional(),
  }),
  z.strictObject({
    ...position,
    kind: z.literal('video'),
    recipe: recipeSchema,
    idea: z.string().optional(),
    seriesId: z.uuid(),
    run: z
      .strictObject({ intentId: z.uuid(), jobId: z.uuid(), outputId: FileEntryIdSchema.optional() })
      .optional(),
  }),
]);

export type BoardNode = z.infer<typeof nodeSchema>;
export type BoardVideo = Extract<BoardNode, { kind: 'video' }>;
export type BoardAsset = Extract<BoardNode, { kind: 'asset' }>;
export type AssetKind = BoardAsset['media'];

export function inputKind(role: BoardInput['role']): AssetKind {
  return role === 'sourceVideo' ? 'video' : role === 'referenceAudio' ? 'audio' : 'image';
}

export const VideoBoardSchema = z
  .strictObject({
    version: z.literal(1),
    title: SafeNameSchema,
    focus: z.uuid().nullable(),
    viewport: z.strictObject({ ...point, zoom: z.number().positive() }).optional(),
    nodes: z.array(nodeSchema),
    sequence: z.array(sequenceItem),
    layout: VideoLayoutSchema.optional(),
  })
  .superRefine((board, ctx) => {
    const nodes = new Map(board.nodes.map((node) => [node.id, node]));
    const invalid = (message: string) => ctx.addIssue({ code: 'custom', message });
    if (nodes.size !== board.nodes.length) invalid('Duplicate node');
    if (board.focus && !nodes.has(board.focus)) invalid('Unknown selection');
    if (new Set(board.sequence.map((clip) => clip.id)).size !== board.sequence.length)
      invalid('Duplicate clip');

    const planned = new Set<string>();
    for (const item of board.sequence) {
      if (!('nodeId' in item)) continue;
      if (nodes.get(item.nodeId)?.kind !== 'video' || planned.has(item.nodeId))
        invalid('Invalid storyboard link');
      planned.add(item.nodeId);
    }

    const dependencies = new Map<string, Set<string>>();
    const children = new Map<string, string[]>();
    for (const node of board.nodes) {
      const incoming = new Set<string>();
      dependencies.set(node.id, incoming);
      if (node.kind !== 'video') continue;
      const { recipe } = node;
      if (recipe.textId && nodes.get(recipe.textId)?.kind !== 'text') invalid('Unknown text node');
      if (new Set(recipe.shots.map((shot) => shot.id)).size !== recipe.shots.length)
        invalid('Duplicate shot');
      const roles = new Set<string>();
      const references = new Set<string>();
      for (const input of recipe.inputs) {
        if (input.role !== 'referenceImage' && roles.has(input.role))
          invalid('Duplicate input role');
        roles.add(input.role);
        if (input.role === 'referenceImage') {
          if (references.has(input.fileId)) invalid('Duplicate reference image');
          references.add(input.fileId);
        }
        if (!input.nodeId) continue;
        const origin = nodes.get(input.nodeId);
        const file =
          origin?.kind === 'asset'
            ? origin.fileId
            : origin?.kind === 'video'
              ? origin.run?.outputId
              : undefined;
        const media = origin?.kind === 'asset' ? origin.media : 'video';
        if (!origin || media !== inputKind(input.role) || file !== input.fileId)
          invalid('Mismatched source');
        incoming.add(input.nodeId);
      }
      for (const parent of incoming) {
        const group = children.get(parent) ?? [];
        group.push(node.id);
        children.set(parent, group);
      }
    }
    // Imported documents can contain arbitrarily deep chains. Avoid recursive traversal.
    const roots = [...dependencies].filter(([, parents]) => !parents.size).map(([id]) => id);
    for (const id of roots) {
      for (const child of children.get(id) ?? []) {
        const parents = dependencies.get(child)!;
        parents.delete(id);
        if (!parents.size) roots.push(child);
      }
    }
    if (roots.length !== nodes.size) invalid('Cyclic lineage');
  });
export type VideoBoard = z.infer<typeof VideoBoardSchema>;
