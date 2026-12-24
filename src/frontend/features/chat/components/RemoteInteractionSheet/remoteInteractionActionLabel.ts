import type { Translate } from '@/frontend/i18n';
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

export function remoteInteractionActionLabel(action: InteractionAction, t: Translate): string {
  if (!action.labelKey || !Object.hasOwn(actionLabels, action.labelKey)) return action.label;
  const defaultValue = action.label;
  const { target, host } = action.labelParams ?? {};
  if (action.labelKey === 'allow_always_target') {
    return target ? t(actionLabels[action.labelKey], { target, defaultValue }) : action.label;
  }
  if (action.labelKey === 'allow_always_host' || action.labelKey === 'deny_always_host') {
    return host ? t(actionLabels[action.labelKey], { host, defaultValue }) : action.label;
  }
  return t(actionLabels[action.labelKey], { defaultValue });
}
