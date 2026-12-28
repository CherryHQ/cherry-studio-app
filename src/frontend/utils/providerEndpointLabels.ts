import { ENDPOINT_TYPE } from '@cherrystudio/provider-registry';

import type { TextKey, Translate } from '@/frontend/i18n';
import type { EndpointType } from '@/shared/data/types/model';

export const providerModelAddEndpointOptions = [
  { id: ENDPOINT_TYPE.OPENAI_CHAT_COMPLETIONS, labelKey: 'endpoint_type.openai' },
  { id: ENDPOINT_TYPE.OPENAI_RESPONSES, labelKey: 'endpoint_type.openai-response' },
  { id: ENDPOINT_TYPE.ANTHROPIC_MESSAGES, labelKey: 'endpoint_type.anthropic' },
  { id: ENDPOINT_TYPE.GOOGLE_GENERATE_CONTENT, labelKey: 'endpoint_type.gemini' },
  { id: ENDPOINT_TYPE.OPENAI_IMAGE_GENERATION, labelKey: 'endpoint_type.image-generation' },
  { id: ENDPOINT_TYPE.OPENAI_IMAGE_EDIT, labelKey: 'endpoint_type.image-edit' },
] as const satisfies readonly { id: EndpointType; labelKey: TextKey }[];

export function getProviderModelEndpointLabel(endpointType: EndpointType, t: Translate): string {
  const option = providerModelAddEndpointOptions.find((item) => item.id === endpointType);
  return option ? t(option.labelKey) : endpointType;
}
