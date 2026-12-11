/**
 * UI message parts and serialized errors — mobile-owned, still declared in `packages/universal`.
 *
 * `packages/ai-runtime` imports this module and a workspace package must not
 * import app code, so the declarations cannot move yet. App code imports this
 * path — the final home — so dissolving universal is a paste into this file
 * rather than another import migration, and until then there is exactly one
 * declaration rather than two copies that can drift.
 */
export {
  CherryFileMetaSchema,
  CherryReasoningMetaSchema,
  CherryTextMetaSchema,
  CherryToolMetaSchema,
  readCherryMeta,
  readCherryToolMetadata,
  withCherryMeta,
  VoiceConversationTurnSchema,
} from '@cherrystudio/universal/data/types/uiParts';
export type {
  CherryDataPartTypes,
  CherryFileMeta,
  CherryMetaForPartType,
  CherryReasoningMeta,
  CherryTextMeta,
  CherryToolMeta,
  CodePartData,
  CompactPartData,
  CompactionAnchorData,
  CompactionAnchorPartData,
  ErrorPartData,
  Serializable,
  SerializedError,
  TranslationPartData,
  VideoPartData,
  VoiceConversationTurn,
} from '@cherrystudio/universal/data/types/uiParts';
