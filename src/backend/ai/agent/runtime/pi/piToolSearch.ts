import { bundledProviders } from '@cherrystudio/provider-registry/data/providers';
import { createToolSearchTool } from '@earendil-works/pi-durable/tool-search';

// Search hints only. The current regional catalog still decides which targets can connect.
function namesService(target: string) {
  const query = target
    .trim()
    .replace(/(?:服务器?|\s+server)$/iu, '')
    .trimEnd();
  if (
    /(?:服务商|供应商|插件|飞书|钉钉|企业微信|高德|智谱|\b(?:provider|plugin|mcp|github|google|claude|notion|feishu|dingtalk|wecom|amap))$/iu.test(
      query,
    )
  )
    return true;
  const lastWord = /[a-z0-9-]+$/u.exec(query.toLowerCase())?.[0];
  return lastWord !== undefined && bundledProviders.providers.some(({ id }) => id === lastWord);
}

function requestsConnection(input: string) {
  const query = input.trim().replace(/[，。？?！!.]+$/u, '');
  // Reporting and management of existing connections must keep the ordinary ranking.
  if (
    /用量|消耗|统计|费用|花费|计费|成本|数量|总数|余额|额度|\b(?:usage|costs?|count|quota|balance)\b/iu.test(
      query,
    )
  )
    return false;
  if (
    /已绑定|解除绑定|解绑|智能体|列表|已配置|已连接|列出|查看|查询|检查|状态|禁用|停用|删除|权限|工作区|默认模型|\b(?:bindings?|bind|unbind|list|status|check|disable|remove|agent|workspace)\b/iu.test(
      query,
    )
  )
    return false;

  if (query.includes('绑定')) {
    const account = /绑定(.+)账号$/u.exec(query)?.[1];
    return !!account && namesService(account);
  }

  if (
    /重新授权|授权(?:已)?(?:过期|失效|续)|(?:api[ _-]?key|令牌|密钥)\s*(?:已)?(?:过期|失效)|^(?:重连|reconnect)$|\b(?:reauthorize|bearer token|log[ -]?in with oauth)\b/iu.test(
      query,
    )
  )
    return true;

  // "获取 token" requests a credential. "获取 token 账单" must keep usage tools.
  const credential =
    /(?:添加|获取|更新|填写|配置|设置|更换|换一个|换一下|\b(?:add|set|update|replace)\b)(.*?)(?:访问令牌|令牌|token|api[ _-]?key|(?:api[ _-]?)?密钥)$/iu.exec(
      query,
    );
  if (credential) {
    const owner = credential[1].trim().replace(/的$/u, '');
    if (!owner || /^(?:一个|an?)$/iu.test(owner) || namesService(owner)) return true;
  }
  if (/\bmcp\b/iu.test(query) && /(?:请求头|\b(?:headers?|credentials))$/iu.test(query))
    return true;

  // Match the object of the setup action. Keep "添加 GitHub issue" on ordinary search.
  const target =
    /(?:配置|连接|接入|添加|重连|连一下|登录|\b(?:connect|reconnect|set[ -]?up|sign[ -]?in|log[ -]?in|renew)\b)(.+)/iu.exec(
      query,
    )?.[1];
  if (target && namesService(target)) return true;

  const subject =
    /^(.+?)(?:好像|已经|需要)?(?:重新|已)?(?:失效|登录|重连|\b(?:setup|login|reconnect)\b)/iu.exec(
      query,
    )?.[1];
  return !!subject && namesService(subject);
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
