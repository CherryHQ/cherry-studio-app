import { createToolSearchTool } from '@earendil-works/pi-durable/tool-search';

// A connection form mentions providers, plugins and MCP. Including it in every
// ranked search changes the scores and can displace unrelated existing tools.
export function createPiToolSearch() {
  const search = createToolSearchTool();
  return {
    ...search,
    execute(input, api, context) {
      if (
        input.query.split(/[\s,]+/).includes('service_connect') ||
        /\b(?:oauth|sign[ -]?in|log[ -]?in|authorize|api[ _-]?key|connect|setup)\b|授权|登录|密钥|接入/iu.test(
          input.query,
        )
      )
        return search.execute(input, api, context);
      return search.execute(
        input,
        {
          ...api,
          async agent(ctx) {
            const agent = await api.agent(ctx);
            return {
              ...agent,
              deferred: agent.deferred.filter((tool) => tool.name !== 'service_connect'),
            };
          },
        },
        context,
      );
    },
  } satisfies typeof search;
}
