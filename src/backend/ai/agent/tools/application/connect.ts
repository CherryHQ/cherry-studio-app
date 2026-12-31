import { ServiceChoiceSchema } from '@/shared/contracts/serviceSetup';

import { appTool, type ApplicationContext } from './tool';

export function createConnectionTools({ services, sessionId }: ApplicationContext) {
  const setup = services.serviceSetup;
  if (!setup) return [];
  return [
    appTool(
      'service_connect',
      'Connect or sign in to a model provider, bundled plugin or remote MCP server in Cherry. Omit target to discover IDs. Use a preset/plugin ID or saved MCP ID / public HTTPS endpoint. Optional model_id adds only that provider model. The app handles OAuth and private input. Never ask for or pass keys, headers, codes or tokens. Does not change defaults or Agent bindings.',
      ServiceChoiceSchema,
      (choice, signal) => setup.receipt(choice, signal),
      {
        confirm: (choice) => !!choice.target,
        preview: (choice) => setup.plan(choice, sessionId),
      },
    ),
  ];
}
