import {
  CLOUD_AUTO_MODEL_ID,
  cloudModelUnavailable,
  isCloudAmdModel,
  supportsCloudModelUse,
  toCloudAutoCatalogModel,
  type CloudAmdStatus,
  type CloudModel,
  type CloudState,
  type CloudUnavailableReason,
} from '@/shared/contracts/cloud';
import { cloudUseForModel, type ModelSelectionPurpose } from '@/shared/utils/modelPurpose';

export type CloudModelOffer = {
  model: CloudModel;
  isAmd: boolean;
  amdStatus?: CloudAmdStatus;
  canViewUsage: boolean;
  reason: CloudUnavailableReason | undefined;
};

/** Browse the full directory, or its compatible models for a specific use. */
export function getCloudModelOffers(state: CloudState, selection?: ModelSelectionPurpose) {
  const offers = new Map<string, CloudModelOffer>();
  const amdStatus = state.amd?.phase === 'ready' ? state.amd.status : undefined;
  if (state.autoPolicy?.enabled) {
    const autoModel = toCloudAutoCatalogModel(state.autoPolicy, state.phase !== 'signed_out');
    const use = selection && cloudUseForModel(selection, CLOUD_AUTO_MODEL_ID);
    if (!use || supportsCloudModelUse(autoModel, use)) {
      const purpose = use ?? (supportsCloudModelUse(autoModel, 'agent') ? 'agent' : 'general');
      offers.set(CLOUD_AUTO_MODEL_ID, {
        model: autoModel,
        isAmd: false,
        canViewUsage: false,
        reason: cloudModelUnavailable(state, CLOUD_AUTO_MODEL_ID, purpose),
      });
    }
  }
  for (const model of state.models) {
    if (model.id === CLOUD_AUTO_MODEL_ID) continue;
    const use = selection && cloudUseForModel(selection, model.id);
    if (use && !supportsCloudModelUse(model, use)) continue;
    const purpose = use ?? (supportsCloudModelUse(model, 'agent') ? 'agent' : 'general');
    const reason = cloudModelUnavailable(state, model.id, purpose);
    const isAmd = isCloudAmdModel(model);
    offers.set(model.id, {
      model,
      isAmd,
      amdStatus: isAmd ? amdStatus : undefined,
      canViewUsage:
        !reason &&
        isAmd &&
        Boolean(model.activation_endpoint) &&
        state.amd?.phase !== 'unsupported',
      reason,
    });
  }
  return offers;
}

/** Notices for taps that did not already open login or activation. */
export function getCloudModelTapNotice(offer: CloudModelOffer | undefined) {
  switch (offer ? offer.reason : 'unavailable') {
    case 'signed_out':
    case 'unavailable':
      return 'chat.errorPart.reason.providerUnavailable';
    case 'account_disabled':
      return 'cloud.accountDisabled';
    case 'not_entitled':
      return 'cloud.notEntitled';
    case 'subscription_required':
      return 'cloud.planRequired';
    default:
      return undefined;
  }
}
