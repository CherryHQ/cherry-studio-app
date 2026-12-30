import { createToolSearchTool } from '@earendil-works/pi-durable/tool-search';

// These setup phrases are often absent from the English tool descriptions. Keep
// accounting queries and Agent bindings on the ordinary ranked path.
function requestsConnection(query: string) {
  if (
    /用量|消耗|统计|费用|计费|成本|数量|额度|绑定|解绑|列表|禁用|删除|\b(?:usage|cost|binding|count|quota)\b/iu.test(
      query,
    )
  )
    return false;
  return /(?:配置|连接|接入|添加|重连).*?(?:服务商|供应商|插件|MCP)|(?:添加|获取|更新|填写|配置|更换).*?(?:令牌|\btoken\b)|重新授权|\b(?:reconnect|reauthorize|bearer token)\b/iu.test(
    query,
  );
}

// A connection form mentions providers, plugins and MCP. Including it in every
// ranked search changes the scores and can displace unrelated existing tools.
export function createPiToolSearch() {
  const search = createToolSearchTool();
  return {
    ...search,
    async execute(input, api, context) {
      const terms = input.query.split(/[\s,]+/);
      if (!terms.includes('service_connect') && requestsConnection(input.query)) {
        const agent = await api.agent(context);
        if (
          agent.deferred.some((tool) => tool.name === 'service_connect') &&
          !agent.deferred.some((tool) => terms.includes(tool.name))
        ) {
          return search.execute(
            { ...input, query: 'service_connect' },
            { ...api, agent: async () => agent },
            context,
          );
        }
      }
      if (
        terms.includes('service_connect') ||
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
