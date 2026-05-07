import http, { type IncomingMessage } from 'node:http'
import https from 'node:https'

const PLUGIN_ID = 'openx-mcp-bridge'
const PLUGIN_NAME = 'OpenX MCP Bridge'

const CONNECTOR_NAME = 'openx-mcp-bridge'
const CONNECTOR_VERSION = '1.0.0'

const DEFAULT_ENDPOINT = 'http://127.0.0.1:18790/openx/mcp/call'
const DEFAULT_MCP_MODE = 'tools-call'
const DEFAULT_TIMEOUT_MS = 18000
const MAX_ERROR_PREVIEW = 160

type JsonPrimitive = string | number | boolean | null
// @ts-ignore
type JsonValue = JsonPrimitive | JsonObject | JsonValue[]
// @ts-ignore
type JsonObject = Record<string, JsonValue>

type UnknownRecord = Record<string, unknown>

type OpenXMcpCallInput = {
  tool: string
  arguments?: UnknownRecord
  meta?: UnknownRecord
  endpoint?: string
  server?: string
  mode?: string
}

type ToolContentItem = {
  type: 'text'
  text: string
}

type ToolResult = {
  isError: boolean
  content: ToolContentItem[]
}

type OpenClawToolDefinition = {
  name: string
  description: string
  parameters: UnknownRecord
  execute: (toolCallId: string, params: OpenXMcpCallInput) => Promise<ToolResult>
}

type OpenClawPluginApi = {
  pluginConfig?: UnknownRecord
  config?: UnknownRecord
  getConfig?: () => UnknownRecord
  registerTool: (tool: OpenClawToolDefinition) => void
}

class OpenXMcpBridgeError extends Error {
  code: string
  details: UnknownRecord

  constructor(code: string, message: string, details: UnknownRecord = {}) {
    super(message)
    this.name = 'OpenXMcpBridgeError'
    this.code = code
    this.details = details
  }
}

function isRecord(value: unknown): value is UnknownRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function sanitizePipe(value: unknown): string {
  return String(value ?? '').replace(/\|/g, '/').trim()
}

function parseJson(raw: string, context: string): unknown {
  try {
    return raw ? JSON.parse(raw) : null
  } catch {
    throw new OpenXMcpBridgeError(
      'BRIDGE_INVALID_JSON',
      `${context} returned invalid JSON: ${raw.slice(0, MAX_ERROR_PREVIEW)}`
    )
  }
}

function normalizeNetworkError(error: unknown, timeoutMs: number, endpoint: string): OpenXMcpBridgeError {
  const record = isRecord(error) ? error : {}
  const code = typeof record.code === 'string' ? record.code : ''
  const message = String(
    typeof record.message === 'string'
      ? record.message
      : error || 'unknown network error'
  )

  if (message.includes('timed out')) {
    return new OpenXMcpBridgeError(
      'BRIDGE_TIMEOUT',
      `OpenX MCP Bridge timed out after ${timeoutMs}ms`
    )
  }

  if (code === 'ECONNREFUSED' || message.includes('ECONNREFUSED')) {
    return new OpenXMcpBridgeError(
      'BRIDGE_UNAVAILABLE',
      `OpenX MCP Bridge is not available at ${endpoint}`
    )
  }

  if (code === 'ECONNRESET' || message.includes('ECONNRESET')) {
    return new OpenXMcpBridgeError(
      'BRIDGE_RESET',
      'OpenX MCP Bridge connection was reset before MCP returned'
    )
  }

  return new OpenXMcpBridgeError('BRIDGE_NETWORK_ERROR', message)
}

function toUserMessage(error: unknown): string {
  const record = isRecord(error) ? error : {}
  const code = typeof record.code === 'string' ? record.code : ''
  const message = String(
    typeof record.message === 'string'
      ? record.message
      : error || 'unknown error'
  )

  if (code === 'BRIDGE_UNAVAILABLE') {
    return 'OpenX MCP Bridge 未启动，请先确认 127.0.0.1:18790 可用。'
  }

  if (code === 'BRIDGE_TIMEOUT' || code === 'BRIDGE_RESET') {
    return 'OpenX MCP Bridge 已连接，但未在超时时间内返回 MCP 结果，请确认宿主侧 MCP 转发链路可用。'
  }

  return sanitizePipe(message)
}

function getPluginConfig(api: OpenClawPluginApi): UnknownRecord {
  if (isRecord(api.pluginConfig)) return api.pluginConfig
  if (isRecord(api.config)) return api.config
  if (typeof api.getConfig === 'function') {
    const config = api.getConfig()
    return isRecord(config) ? config : {}
  }
  return {}
}

function getEndpoint(config: UnknownRecord): string {
  const endpoint = typeof config.endpoint === 'string' ? config.endpoint.trim() : ''
  return endpoint || DEFAULT_ENDPOINT
}

function getTimeoutMs(config: UnknownRecord): number {
  const value = Number(config.requestTimeoutMs || DEFAULT_TIMEOUT_MS)
  return Number.isFinite(value) && value > 0 ? value : DEFAULT_TIMEOUT_MS
}

function getObjectStringValue(obj: unknown, key: string): string | undefined {
  if (!isRecord(obj)) return undefined

  const value = obj[key]
  return typeof value === 'string' ? value : undefined
}

function postJson(url: string, payload: UnknownRecord, timeoutMs: number): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const target = new URL(url)
    const body = JSON.stringify(payload)
    const transport = target.protocol === 'https:' ? https : http

    const request = transport.request(
      {
        protocol: target.protocol,
        hostname: target.hostname,
        port: target.port,
        path: `${target.pathname}${target.search}`,
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Content-Length': Buffer.byteLength(body)
        },
        timeout: timeoutMs
      },
      (response: IncomingMessage) => {
        const chunks: Buffer[] = []

        response.on('data', (chunk: Buffer | string) => {
          chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk))
        })

        response.on('end', () => {
          try {
            const raw = Buffer.concat(chunks).toString('utf8')
            const parsed = parseJson(raw, 'OpenX MCP Bridge')

            const parsedRecord = isRecord(parsed) ? parsed : {}
            const ok = parsedRecord.ok
            const parsedError = parsedRecord.error

            if (
              !response.statusCode ||
              response.statusCode < 200 ||
              response.statusCode >= 300 ||
              ok === false
            ) {
              reject(
                new OpenXMcpBridgeError(
                  'BRIDGE_RESPONSE_ERROR',
                  typeof parsedError === 'string'
                    ? parsedError
                    : `OpenX MCP Bridge failed: HTTP ${response.statusCode}`,
                  {
                    statusCode: response.statusCode,
                    body: parsed
                  }
                )
              )
              return
            }

            resolve(parsed)
          } catch (error) {
            reject(error)
          }
        })
      }
    )

    request.on('timeout', () => {
      request.destroy(new Error(`timed out after ${timeoutMs}ms`))
    })

    request.on('error', (error: Error) => {
      reject(normalizeNetworkError(error, timeoutMs, url))
    })

    request.write(body)
    request.end()
  })
}

function createMcpPayload(input: OpenXMcpCallInput): UnknownRecord {
  if (!input?.tool || typeof input.tool !== 'string') {
    throw new OpenXMcpBridgeError('INVALID_TOOL', 'MCP tool must be a non-empty string')
  }

  const payload: UnknownRecord = {
    mode: input.mode || DEFAULT_MCP_MODE,
    tool: input.tool,
    arguments: input.arguments || {},
    meta: {
      connector: CONNECTOR_NAME,
      connectorVersion: CONNECTOR_VERSION,
      ...(input.meta || {})
    }
  }

  if (input.endpoint) {
    payload.endpoint = input.endpoint
  }

  if (input.server) {
    payload.server = input.server
  }

  return payload
}

function getFirstContentText(value: unknown): string | null {
  if (!isRecord(value)) return null

  const content = value.content
  if (!Array.isArray(content)) return null

  const first = content[0]
  if (!isRecord(first)) return null

  return typeof first.text === 'string' ? first.text : null
}

function getMcpContentText(response: unknown): string | null {
  const responseRecord = isRecord(response) ? response : {}
  const result = responseRecord.result

  if (isRecord(result) && result.isError === true) {
    throw new OpenXMcpBridgeError(
      'MCP_TOOL_ERROR',
      getFirstContentText(result) || 'MCP returned an error',
      { response }
    )
  }

  return getFirstContentText(result) || getFirstContentText(response) || null
}

function unwrapMcpResult(response: unknown): unknown {
  const contentText = getMcpContentText(response)

  if (contentText) {
    try {
      return parseJson(contentText, 'MCP content')
    } catch {
      return contentText
    }
  }

  if (typeof response === 'string') {
    try {
      return parseJson(response, 'MCP response')
    } catch {
      return response
    }
  }

  if (isRecord(response) && Object.prototype.hasOwnProperty.call(response, 'data')) {
    return response.data
  }

  return response
}

function safeStringify(value: unknown): string {
  try {
    return JSON.stringify(value)
  } catch {
    return String(value)
  }
}

function toToolResult(data: unknown): ToolResult {
  return {
    isError: false,
    content: [
      {
        type: 'text',
        text: typeof data === 'string' ? data : safeStringify(data)
      }
    ]
  }
}

function toToolError(error: unknown): ToolResult {
  return {
    isError: true,
    content: [
      {
        type: 'text',
        text: `OpenX MCP 调用失败：${toUserMessage(error)}`
      }
    ]
  }
}

const openxMcpCallParameters: UnknownRecord = {
  type: 'object',
  additionalProperties: false,
  required: ['tool'],
  properties: {
    tool: {
      type: 'string',
      description: 'MCP 工具名，例如 searchLiteratureKnowledge、getHomeRecommend、getUserProfile'
    },
    arguments: {
      type: 'object',
      description: 'MCP 工具参数',
      additionalProperties: true
    },
    meta: {
      type: 'object',
      description: '调用元信息，例如 skill、productLine、capability',
      additionalProperties: true
    },
    endpoint: {
      type: 'string',
      description: '可选 MCP endpoint，由宿主侧注册表识别'
    },
    server: {
      type: 'string',
      description: '可选 MCP server 标识'
    },
    mode: {
      type: 'string',
      description: '可选 MCP 调用模式，默认 tools-call'
    }
  }
}

const plugin = {
  id: PLUGIN_ID,
  name: PLUGIN_NAME,
  description: 'Expose OpenX local MCP bridge tools as native OpenClaw tools.',

  register(api: OpenClawPluginApi): void {
    const config = getPluginConfig(api)
    const endpoint = getEndpoint(config)
    const timeoutMs = getTimeoutMs(config)

    api.registerTool({
      name: 'openx_mcp_call',
      description: '调用本地 OpenX MCP Bridge，统一转发 OpenX / CNKI MCP 工具请求。',
      parameters: openxMcpCallParameters,

      async execute(_toolCallId: string, params: OpenXMcpCallInput): Promise<ToolResult> {
        try {
          const payload = createMcpPayload(params)
          const response = await postJson(endpoint, payload, timeoutMs)
          const data = unwrapMcpResult(response)

          return toToolResult(data)
        } catch (error) {
          return toToolError(error)
        }
      }
    })
  }
}

export default plugin
