import type { TFunction } from 'i18next';

import type { InteractionAction, InteractionActionLabelKey } from '@/shared/contracts/interaction';

const actionLabels = {
  allow: 'remoteAgent.form.action.allow',
  allow_once: 'remoteAgent.form.action.allowOnce',
  allow_session: 'remoteAgent.form.action.allowSession',
  allow_always: 'remoteAgent.form.action.allowAlways',
  allow_always_target: 'remoteAgent.form.action.allowAlwaysTarget',
  allow_always_host: 'remoteAgent.form.action.allowAlwaysHost',
  deny: 'remoteAgent.form.action.deny',
  deny_always: 'remoteAgent.form.action.denyAlways',
  deny_always_host: 'remoteAgent.form.action.denyAlwaysHost',
  cancel: 'remoteAgent.form.action.cancel',
  submit: 'remoteAgent.form.action.submit',
  discuss: 'remoteAgent.form.action.discuss',
  'skip-interview': 'remoteAgent.form.action.skipInterview',
  accept: 'remoteAgent.form.action.accept',
  decline: 'remoteAgent.form.action.decline',
} as const satisfies Record<InteractionActionLabelKey, string>;

export function remoteInteractionActionLabel(action: InteractionAction, t: TFunction): string {
  if (!action.labelKey || !Object.hasOwn(actionLabels, action.labelKey)) return action.label;
  if (action.labelKey === 'allow_always_target' && !action.labelParams?.target) return action.label;
  if (
    (action.labelKey === 'allow_always_host' || action.labelKey === 'deny_always_host') &&
    !action.labelParams?.host
  )
    return action.label;
  return t(actionLabels[action.labelKey], {
    defaultValue: action.label,
    replace: action.labelParams,
  });
}
