import type { OpenxMcpBridgePayload, OpenxMcpCallPayload, OpenxMcpMode } from '../types/openx-mcp-bridge';

type OpenxMcpEnv = 'development' | 'xtest' | 'production';

type OpenxMcpRouteConfig = {
  endpoint: string;
  mode?: OpenxMcpMode;
  timeout?: number;
};

type OpenxMcpRegistryEntry = {
  mode: OpenxMcpMode;
  timeout?: number;
  environments: Record<OpenxMcpEnv, OpenxMcpRouteConfig>;
};

const normalizeOpenxMcpEnv = (): OpenxMcpEnv => {
  const raw = import.meta.env.VITE_APP_ENV?.trim().toLowerCase();
  if (raw === 'production' || raw === 'prod') {
    return 'production';
  }
  if (raw === 'xtest' || raw === 'test') {
    return 'xtest';
  }
  return 'development';
};

const OPENX_MCP_REGISTRY: Record<string, OpenxMcpRegistryEntry> = {
  'getUserProfile': {
    mode: 'tools-call',
    environments: {
      development: { endpoint: '/proxy-mcp/yxrouter/yanxue-solon-mcpserver/mcp/recommend' },
      xtest: { endpoint: 'https://xtest.cnki.net/yxrouter/yanxue-solon-mcpserver/mcp/recommend' },
      production: { endpoint: '/proxy-ix/subscribe/mcp/rec' },
    },
  },
  'getHomeRecommend': {
    mode: 'tools-call',
    environments: {
      development: { endpoint: '/proxy-mcp/yxrouter/yanxue-solon-mcpserver/mcp/recommend' },
      xtest: { endpoint: 'https://xtest.cnki.net/yxrouter/yanxue-solon-mcpserver/mcp/recommend' },
      production: { endpoint: '/proxy-ix/subscribe/mcp/rec' },
    },
  },

  searchLiteratureKnowledge: {
    mode: 'tools-call',
    environments: {
      development: { endpoint: '/proxy-mcp/yxrouter/yanxue-solon-mcpserver/mcp/knowledge' },
      xtest: { endpoint: 'https://xtest.cnki.net/yxrouter/yanxue-solon-mcpserver/mcp/knowledge' },
      production: { endpoint: '/proxy-knowledge/mcp' },
    },
  },

  paragraphsNlqueryV2: {
    mode: 'tools-call',
    environments: {
      development: { endpoint: '/proxy-mcp/yxrouter/yanxue-solon-mcpserver/mcp/knowledge' },
      xtest: { endpoint: 'https://xtest.cnki.net/yxrouter/yanxue-solon-mcpserver/mcp/knowledge' },
      production: { endpoint: '/proxy-knowledge/mcp' },
    },
  },
  layoutFullProcess: {
    mode: 'tools-call',
    environments: {
      development: { endpoint: '/proxy-mcp/yxrouter/yanxue-dt-api/mcp/layout' },
      xtest: { endpoint: 'https://xtest.cnki.net/yxrouter/yanxue-dt-api/mcp/layout' },
      production: { endpoint: '/proxy-layout/mcp' },
    },
  },
  getReviewTemplate: {
    mode: 'tools-call',
    environments: {
      development: { endpoint: '/proxy-mcp/yxrouter/yanxue-solon-mcpserver/mcp/review' },
      xtest: { endpoint: 'https://xtest.cnki.net/yxrouter/yanxue-solon-mcpserver/mcp/review' },
      production: { endpoint: '/proxy-review/mcp' },
    },
  },
};

export const resolveOpenxMcpCallPayload = (
  payload: OpenxMcpBridgePayload
): OpenxMcpCallPayload => {
  const tool = payload.tool.trim();
  const entry = OPENX_MCP_REGISTRY[tool];
  if (!entry) {
    throw new Error(`OpenX MCP tool is not whitelisted: ${tool}`);
  }

  const env = normalizeOpenxMcpEnv();
  const route = entry.environments[env];
  if (!route?.endpoint) {
    throw new Error(`OpenX MCP tool has no route for ${env}: ${tool}`);
  }

  return {
    endpoint: route.endpoint,
    mode: route.mode ?? entry.mode,
    tool,
    arguments: payload.arguments,
    timeout: route.timeout ?? entry.timeout,
  };
};

