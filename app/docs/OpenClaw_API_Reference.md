# OpenClaw Gateway WebSocket API 参考

所有接口均通过 WebSocket 以 JSON-RPC 风格调用。连接地址默认为 `ws://127.0.0.1:18789`。

## 通信协议基础

**请求格式**
```json
{ "id": "req-1", "method": "sessions.list", "params": { ... } }
```

**响应格式（成功）**
```json
{ "id": "req-1", "ok": true, "payload": { ... } }
```

**响应格式（失败）**
```json
{ "id": "req-1", "ok": false, "error": { "code": "INVALID_REQUEST", "message": "..." } }
```

**服务端推送事件**（无 `id`，客户端监听）
```json
{ "event": "chat", "payload": { ... } }
{ "event": "agent", "payload": { ... } }
{ "event": "cron", "payload": { ... } }
{ "event": "sessions.changed", "payload": { ... } }
```

---

## 权限范围（Scopes）

| Scope | 说明 |
|---|---|
| `operator.read` | 只读查询 |
| `operator.write` | 发送消息、触发运行 |
| `operator.admin` | 配置变更、会话管理、注入等 |
| `operator.approvals` | 执行审批 |
| `operator.pairing` | 节点/设备配对 |

`operator.admin` 拥有所有权限。`operator.write` 隐含 `operator.read`。

---

## Sessions（会话）

### `sessions.list` — 列出会话

**权限**：`operator.read`

**参数**
```ts
{
  limit?: number;              // 返回条数上限
  activeMinutes?: number;      // 仅返回最近 N 分钟内活跃的会话
  includeGlobal?: boolean;     // 是否包含 global 会话
  includeUnknown?: boolean;    // 是否包含 unknown 会话
  includeDerivedTitles?: boolean; // 读取转录文件推导标题（每会话一次文件读取）
  includeLastMessage?: boolean;   // 读取最后一条消息预览（每会话一次文件读取）
  label?: string;              // 按标签过滤
  spawnedBy?: string;          // 按 spawnedBy 过滤
  agentId?: string;            // 按 agentId 过滤
  search?: string;             // 关键词搜索
}
```

**返回**
```ts
{
  sessions: SessionRow[];      // 会话列表
  total: number;
  ts: number;
}
```

**示例**
```json
{ "method": "sessions.list", "params": { "limit": 20, "includeDerivedTitles": true } }
```

---

### `sessions.get` — 获取单个会话

**权限**：`operator.read`

**参数**
```ts
{ key: string }  // 会话 key
```

**返回**：`SessionRow`（会话详情对象）

---

### `sessions.resolve` — 解析会话 key

**权限**：`operator.read`

**参数**（至少提供一个）
```ts
{
  key?: string;
  sessionId?: string;
  label?: string;
  agentId?: string;
  spawnedBy?: string;
  includeGlobal?: boolean;
  includeUnknown?: boolean;
}
```

**返回**
```ts
{ ok: true; key: string }
```

---

### `sessions.preview` — 批量获取会话预览

**权限**：`operator.read`

**参数**
```ts
{
  keys: string[];       // 会话 key 列表，最多 64 个
  limit?: number;       // 每个会话返回的消息条数，默认 12
  maxChars?: number;    // 每条消息最大字符数，默认 240
}
```

**返回**
```ts
{
  ts: number;
  previews: Array<{
    key: string;
    status: "ok" | "empty" | "missing" | "error";
    items: PreviewItem[];
  }>;
}
```

---

### `sessions.create` — 创建会话

**权限**：`operator.write`

**参数**
```ts
{
  key?: string;              // 自定义 key，不填则自动生成
  agentId?: string;          // 指定 agent，默认使用默认 agent
  label?: string;            // 会话标签
  model?: string;            // 指定模型
  parentSessionKey?: string; // 父会话 key（用于子 agent）
  task?: string;             // 创建后立即发送的初始消息（优先于 message）
  message?: string;          // 创建后立即发送的初始消息
}
```

**返回**
```ts
{
  ok: true;
  key: string;               // 规范化后的会话 key
  sessionId: string;
  entry: SessionEntry;
  runStarted: boolean;       // 是否已触发初始消息运行
  runId?: string;            // 若 runStarted=true，返回 runId
  messageSeq?: number;
  status?: "started" | "in_flight";
}
```

---

### `sessions.send` — 向会话发送消息

**权限**：`operator.write`

**参数**
```ts
{
  key: string;               // 会话 key（必填）
  message: string;           // 消息内容（必填）
  thinking?: string;         // 思考提示
  attachments?: unknown[];   // 附件
  timeoutMs?: number;        // 超时毫秒数
  idempotencyKey?: string;   // 幂等 key，不填则自动生成
}
```

**返回**
```ts
{
  runId: string;
  status: "started" | "in_flight";
  messageSeq?: number;
}
```

**说明**：非阻塞，立即返回。响应通过 `chat` 事件流式推送。

---

### `sessions.steer` — 中断当前运行并发送新消息

**权限**：`operator.write`

**参数**：与 `sessions.send` 相同

**说明**：若会话有活跃运行，先中断再发送新消息。返回格式同 `sessions.send`，额外包含 `interruptedActiveRun: true`。

---

### `sessions.abort` — 中止会话运行

**权限**：`operator.write`

**参数**
```ts
{
  key: string;       // 会话 key（必填）
  runId?: string;    // 指定 runId，不填则中止该会话所有活跃运行
}
```

**返回**
```ts
{
  ok: true;
  abortedRunId: string | null;
  status: "aborted" | "no-active-run";
}
```

---

### `sessions.patch` — 修改会话配置

**权限**：`operator.admin`

**参数**
```ts
{
  key: string;                    // 会话 key（必填）
  label?: string | null;
  thinkingLevel?: string | null;
  fastMode?: boolean | null;
  verboseLevel?: string | null;
  reasoningLevel?: string | null;
  responseUsage?: "off" | "tokens" | "full" | "on" | null;
  elevatedLevel?: string | null;
  execHost?: string | null;
  execSecurity?: string | null;
  execAsk?: string | null;
  execNode?: string | null;
  model?: string | null;
  spawnedBy?: string | null;
  spawnedWorkspaceDir?: string | null;
  spawnDepth?: number | null;
  subagentRole?: "orchestrator" | "leaf" | null;
  subagentControlScope?: "children" | "none" | null;
  sendPolicy?: "allow" | "deny" | null;
  groupActivation?: "mention" | "always" | null;
}
```

**返回**：更新后的 `SessionEntry`

---

### `sessions.reset` — 重置会话（清空转录）

**权限**：`operator.admin`

**参数**
```ts
{
  key: string;
  reason?: "new" | "reset";  // 默认 "reset"
}
```

**返回**：`{ ok: true }`

---

### `sessions.delete` — 删除会话

**权限**：`operator.admin`

**参数**
```ts
{
  key: string;
  deleteTranscript?: boolean;  // 是否同时删除转录文件，默认 false
}
```

**返回**：`{ ok: true }`

---

### `sessions.compact` — 压缩会话转录

**权限**：`operator.admin`

**参数**
```ts
{
  key: string;
  maxLines?: number;  // 保留最近 N 行
}
```

**返回**：`{ ok: true; compacted: boolean }`

---

### `sessions.subscribe` / `sessions.unsubscribe` — 订阅会话变更事件

**权限**：`operator.read`

**参数**：无

**返回**：`{ subscribed: boolean }`

订阅后，服务端会推送 `sessions.changed` 事件：
```ts
{
  event: "sessions.changed";
  payload: {
    sessionKey: string;
    reason: "create" | "send" | "steer" | "abort" | "patch" | "delete" | "reset";
    ts: number;
    // ...会话快照字段
  }
}
```

---

### `sessions.messages.subscribe` / `sessions.messages.unsubscribe` — 订阅会话消息事件

**权限**：`operator.read`

**参数**
```ts
{ key: string }  // 会话 key
```

**返回**：`{ subscribed: boolean; key: string }`

---

### `sessions.usage` — 会话用量统计

**权限**：`operator.read`

**参数**
```ts
{
  key?: string;          // 指定会话，不填返回所有
  startDate?: string;    // "YYYY-MM-DD"
  endDate?: string;      // "YYYY-MM-DD"
  mode?: "utc" | "gateway" | "specific";
  utcOffset?: string;    // 如 "UTC+8"，mode=specific 时使用
  limit?: number;        // 默认 50
  includeContextWeight?: boolean;
}
```

---

## Chat（聊天）

### `chat.send` — 发送聊天消息

**权限**：`operator.write`

**参数**
```ts
{
  sessionKey: string;              // 会话 key（必填）
  message: string;                 // 消息内容（必填）
  idempotencyKey: string;          // 幂等 key（必填）
  thinking?: string;               // 思考提示
  deliver?: boolean;               // 是否投递到外部渠道
  originatingChannel?: string;     // 来源渠道
  originatingTo?: string;          // 来源目标
  originatingAccountId?: string;
  originatingThreadId?: string;
  attachments?: unknown[];
  timeoutMs?: number;
  systemInputProvenance?: object;  // 需要 admin scope
  systemProvenanceReceipt?: string;
}
```

**返回**
```ts
{
  runId: string;
  status: "started" | "in_flight";
}
```

**说明**：非阻塞。响应通过 `chat` 事件流式推送（见下方事件说明）。

---

### `chat.abort` — 中止聊天运行

**权限**：`operator.write`

**参数**
```ts
{
  sessionKey: string;  // 必填
  runId?: string;      // 不填则中止该会话所有活跃运行
}
```

**返回**
```ts
{
  ok: true;
  runIds: string[];    // 被中止的 runId 列表
}
```

---

### `chat.history` — 获取聊天历史

**权限**：`operator.read`

**参数**
```ts
{
  sessionKey: string;   // 必填
  limit?: number;       // 最多 1000 条，默认全部
  maxChars?: number;    // 每条消息文本截断字符数，最大 500000
}
```

**返回**
```ts
{
  sessionKey: string;
  messages: Message[];  // 消息列表（role/content/timestamp 等）
  ts: number;
}
```

---

### `chat.inject` — 注入助手消息（不触发 agent 运行）

**权限**：`operator.admin`

**参数**
```ts
{
  sessionKey: string;   // 必填
  message: string;      // 注入的助手消息内容（必填）
  label?: string;       // 最多 100 字符
}
```

**返回**：`{ ok: true; messageId?: string }`

**说明**：将助手备注写入转录，并广播 `chat` 事件，但不触发 agent 运行，也不投递到渠道。

---

### `chat` 推送事件

订阅后，服务端推送以下格式的 `chat` 事件：

```ts
{
  event: "chat";
  payload: {
    runId: string;
    sessionKey: string;
    seq: number;
    state: "delta" | "final" | "aborted" | "error";
    message?: {
      role: "assistant";
      content: Array<{ type: "text"; text: string }>;
      timestamp: number;
    };
    errorMessage?: string;
    stopReason?: string;
  }
}
```

- `delta`：流式文本片段（含完整累积文本）
- `final`：运行完成，含最终消息
- `aborted`：运行被中止
- `error`：运行出错

---

### `agent` 推送事件

工具调用等 agent 事件通过 `agent` 事件推送：

```ts
{
  event: "agent";
  payload: {
    runId: string;
    sessionKey?: string;
    seq: number;
    stream: "assistant" | "tool" | "lifecycle";
    ts: number;
    data: {
      phase?: "start" | "end" | "error";  // lifecycle 事件
      text?: string;                       // assistant 事件
      delta?: string;
      // tool 事件
      toolName?: string;
      toolId?: string;
      result?: unknown;                    // verboseLevel=full 时才有
    }
  }
}
```

---

## Cron（定时任务）

### `cron.list` — 列出定时任务

**权限**：`operator.read`

**参数**
```ts
{
  includeDisabled?: boolean;
  limit?: number;                          // 最大 200
  offset?: number;
  query?: string;                          // 名称关键词搜索
  enabled?: "all" | "enabled" | "disabled";
  sortBy?: "nextRunAtMs" | "updatedAtMs" | "name";
  sortDir?: "asc" | "desc";
}
```

**返回**
```ts
{
  items: CronJob[];
  total: number;
  offset: number;
  limit: number;
}
```

---

### `cron.status` — 获取 cron 服务状态

**权限**：`operator.read`

**参数**：无

**返回**：`{ enabled: boolean; storePath: string; jobCount: number; ... }`

---

### `cron.add` — 创建定时任务

**权限**：`operator.admin`

**参数**
```ts
{
  name: string;                  // 任务名称（必填）
  agentId?: string | null;
  sessionKey?: string | null;
  description?: string;
  enabled?: boolean;             // 默认 true
  deleteAfterRun?: boolean;      // 运行后自动删除
  schedule: CronSchedule;        // 调度配置（必填，见下）
  sessionTarget: "main" | "isolated" | "current" | `session:${string}`;
  wakeMode: "next-heartbeat" | "now";
  payload: CronPayload;          // 任务内容（必填，见下）
  delivery?: CronDelivery;       // 投递配置
  failureAlert?: false | CronFailureAlert;
}
```

**CronSchedule 类型**
```ts
// 指定时间点（ISO 8601）
{ kind: "at"; at: string }

// 固定间隔
{ kind: "every"; everyMs: number; anchorMs?: number }

// Cron 表达式
{ kind: "cron"; expr: string; tz?: string; staggerMs?: number }
```

**CronPayload 类型**
```ts
// 系统事件（触发 heartbeat）
{ kind: "systemEvent"; text: string }

// Agent 轮次（独立 agent 运行）
{
  kind: "agentTurn";
  message: string;
  model?: string;
  fallbacks?: string[];
  thinking?: string;
  timeoutSeconds?: number;
  allowUnsafeExternalContent?: boolean;
  lightContext?: boolean;
  toolsAllow?: string[];
}
```

**返回**：创建的 `CronJob` 对象

---

### `cron.update` — 更新定时任务

**权限**：`operator.admin`

**参数**
```ts
{
  id: string;       // 任务 ID（id 或 jobId 二选一）
  // 或 jobId: string;
  patch: {
    name?: string;
    enabled?: boolean;
    schedule?: CronSchedule;
    sessionTarget?: string;
    wakeMode?: string;
    payload?: Partial<CronPayload>;
    delivery?: Partial<CronDelivery>;
    failureAlert?: false | CronFailureAlert;
    // ...其他可选字段
  }
}
```

**返回**：更新后的 `CronJob` 对象

---

### `cron.remove` — 删除定时任务

**权限**：`operator.admin`

**参数**
```ts
{ id: string }   // 或 jobId: string
```

**返回**：`{ removed: boolean }`

---

### `cron.run` — 立即触发任务运行

**权限**：`operator.admin`

**参数**
```ts
{
  id: string;                    // 或 jobId: string
  mode?: "due" | "force";        // 默认 "force"
}
```

- `force`：无论是否到期，立即运行
- `due`：仅在任务已到期时运行

**返回**：`{ queued: boolean; jobId: string }`

---

### `cron.runs` — 查询任务运行历史

**权限**：`operator.read`

**参数**
```ts
{
  scope?: "job" | "all";         // 默认：有 id 时为 "job"，否则为 "all"
  id?: string;                   // 任务 ID（scope=job 时必填）
  // 或 jobId?: string;
  limit?: number;                // 最大 200
  offset?: number;
  statuses?: Array<"ok" | "error" | "skipped">;
  status?: "all" | "ok" | "error" | "skipped";
  deliveryStatuses?: Array<"delivered" | "not-delivered" | "unknown" | "not-requested">;
  deliveryStatus?: string;
  query?: string;
  sortDir?: "asc" | "desc";
}
```

**返回**
```ts
{
  items: CronRunLogEntry[];
  total: number;
  offset: number;
}
```

**CronRunLogEntry 字段**
```ts
{
  ts: number;
  jobId: string;
  jobName?: string;
  action: "finished";
  status?: "ok" | "error" | "skipped";
  error?: string;
  summary?: string;
  delivered?: boolean;
  deliveryStatus?: string;
  sessionId?: string;
  sessionKey?: string;
  runAtMs?: number;
  durationMs?: number;
  nextRunAtMs?: number;
  model?: string;
  provider?: string;
  usage?: { input_tokens?: number; output_tokens?: number; total_tokens?: number; ... };
}
```

---

### `cron` 推送事件

任务运行时服务端推送 `cron` 事件：
```ts
{
  event: "cron";
  payload: {
    action: "started" | "finished" | "skipped";
    jobId: string;
    status?: "ok" | "error" | "skipped";
    summary?: string;
    error?: string;
    durationMs?: number;
    nextRunAtMs?: number;
  }
}
```

---

## Channels（渠道）

### `channels.status` — 获取渠道状态

**权限**：`operator.read`

**参数**
```ts
{
  probe?: boolean;      // 是否主动探测渠道连接状态
  timeoutMs?: number;
}
```

**返回**
```ts
{
  ts: number;
  channelOrder: string[];
  channelLabels: Record<string, string>;
  channelMeta?: ChannelUiMeta[];
  channels: Record<string, unknown>;
  channelAccounts: Record<string, ChannelAccountSnapshot[]>;
  channelDefaultAccountId: Record<string, string>;
}
```

**ChannelAccountSnapshot 关键字段**
```ts
{
  accountId: string;
  name?: string;
  enabled?: boolean;
  linked?: boolean;
  running?: boolean;
  connected?: boolean;
  reconnectAttempts?: number;
  lastError?: string;
  healthState?: string;
  busy?: boolean;
  activeRuns?: number;
}
```

---

### `channels.logout` — 登出渠道账号

**权限**：`operator.admin`

**参数**
```ts
{
  channel: string;      // 渠道名称（必填）
  accountId?: string;   // 不填则登出默认账号
}
```

**返回**：`{ ok: true }`

---

### `web.login.start` — 启动 Web 登录（扫码）

**权限**：`operator.admin`

**参数**
```ts
{
  force?: boolean;
  timeoutMs?: number;
  verbose?: boolean;
  accountId?: string;
}
```

**返回**：`{ qrCode?: string; status: string; ... }`

---

### `web.login.wait` — 等待 Web 登录完成

**权限**：`operator.admin`

**参数**
```ts
{
  timeoutMs?: number;
  accountId?: string;
}
```

**返回**：`{ ok: boolean; status: string }`

---

## Nodes（节点）

### `node.list` — 列出已连接节点

**权限**：`operator.read`

**参数**：无

**返回**
```ts
{
  nodes: Array<{
    nodeId: string;
    displayName?: string;
    platform?: string;
    version?: string;
    caps?: string[];
    commands?: string[];
    connectedAt?: number;
  }>;
}
```

---

### `node.describe` — 获取节点详情

**权限**：`operator.read`

**参数**
```ts
{ nodeId: string }
```

**返回**：节点详情对象（含能力、命令列表等）

---

### `node.invoke` — 调用节点命令

**权限**：`operator.write`

**参数**
```ts
{
  nodeId: string;          // 必填
  command: string;         // 必填
  params?: unknown;        // 命令参数
  timeoutMs?: number;
  idempotencyKey: string;  // 必填
}
```

**返回**：命令执行结果（异步，通过 `agent` 事件返回）

---

### `node.pending.enqueue` — 向节点推送待处理工作

**权限**：`operator.write`

**参数**
```ts
{
  nodeId: string;
  type: "status.request" | "location.request";
  priority?: "normal" | "high";
  expiresInMs?: number;   // 1000 ~ 86400000
  wake?: boolean;         // 是否唤醒节点
}
```

**返回**
```ts
{
  nodeId: string;
  revision: number;
  queued: NodePendingDrainItem;
  wakeTriggered: boolean;
}
```

---

## Logs（日志）

### `logs.tail` — 实时跟踪 Gateway 日志

**权限**：`operator.read`

**参数**
```ts
{
  cursor?: number;    // 上次读取位置（字节偏移），首次不填
  limit?: number;     // 最多 5000 行
  maxBytes?: number;  // 最多 1000000 字节
}
```

**返回**
```ts
{
  file: string;       // 日志文件路径
  cursor: number;     // 新的读取位置
  size: number;       // 文件总大小
  lines: string[];    // 日志行
  truncated?: boolean;
  reset?: boolean;    // 文件被轮转，cursor 已重置
}
```

**用法**：轮询时将上次返回的 `cursor` 传入下次请求，实现增量读取。

---

## Config（配置）

### `config.get` — 获取配置

**权限**：`operator.read`（通过 `config.` 前缀路由到 `operator.admin`）

**参数**：无（或指定路径）

**返回**：当前 `~/.openclaw/openclaw.json` 内容

---

### `config.patch` — 修改配置

**权限**：`operator.admin`

**参数**
```ts
{
  patch: Record<string, unknown>;  // 要合并的配置片段
  baseHash?: string;               // 防并发覆盖的基础哈希
}
```

**返回**：`{ ok: true; hash: string }`

---

### `config.apply` — 应用配置并重启

**权限**：`operator.admin`

**说明**：应用当前配置变更并触发 Gateway 重启。受控制平面写入速率限制（3次/60秒）。

---

### `config.schema.lookup` — 查询配置 Schema

**权限**：`operator.read`

**参数**：`{ path?: string }`

**返回**：JSON Schema 片段

---

## Skills（技能）

### `skills.status` — 获取技能状态

**权限**：`operator.read`

**参数**：无

**返回**：已安装技能列表及其状态

---

### `skills.install` — 安装技能

**权限**：`operator.admin`

**参数**：`{ id: string; ... }`

---

### `skills.update` — 更新技能 API Key

**权限**：`operator.admin`

**参数**：`{ id: string; apiKey: string }`

---

## Agents（Agent 管理）

### `agents.list` — 列出所有 Agent

**权限**：`operator.read`

**参数**：无

**返回**
```ts
{
  defaultId: string;
  mainKey: string;
  scope: "per-sender" | "global";
  agents: Array<{
    id: string;
    name?: string;
    identity?: { name?: string; theme?: string; emoji?: string; avatar?: string; avatarUrl?: string };
    workspace?: string;
    model?: { primary?: string; fallbacks?: string[] };
  }>;
}
```

---

### `agents.update` — 更新 Agent 配置（含持久化模型）

**权限**：`operator.admin`

**参数**
```ts
{
  agentId: string;    // 必填
  name?: string;      // 更新 Agent 名称
  workspace?: string; // 更新工作目录
  model?: string;     // 持久化默认模型（写入 openclaw.json）
  avatar?: string;    // 更新头像
}
```

**返回**：`{ ok: true; agentId: string }`

**说明**：`model` 字段会写入 `~/.openclaw/openclaw.json` 的 `agents.list[].model` 配置，**永久生效**，重启后依然有效。这是修改 Agent 全局默认模型的正确方式。

---

### `agents.create` — 创建新 Agent

**权限**：`operator.admin`

**参数**
```ts
{
  name: string;       // 必填
  workspace: string;  // 工作目录（必填）
  emoji?: string;
  avatar?: string;
}
```

**返回**：`{ ok: true; agentId: string; name: string; workspace: string }`

---

### `agents.delete` — 删除 Agent

**权限**：`operator.admin`

**参数**
```ts
{
  agentId: string;
  deleteFiles?: boolean;  // 是否同时删除工作目录文件
}
```

**返回**：`{ ok: true; agentId: string; removedBindings: number }`

---

## 模型保存方式汇总

OpenClaw 有三个层级可以保存模型选择，优先级从高到低：

### 1. 会话级（临时，仅对该会话生效）

通过 `sessions.patch` 的 `model` 字段：

```json
{
  "method": "sessions.patch",
  "params": {
    "key": "agent:default:main",
    "model": "anthropic/claude-opus-4-5"
  }
}
```

- 写入会话 store（`sessions.json`）的 `modelOverride` / `providerOverride` 字段
- 传 `null` 可清除覆盖，恢复 Agent 默认模型
- 需要 `operator.admin` scope

---

### 2. Agent 级（持久化，该 Agent 所有新会话生效）

通过 `agents.update` 的 `model` 字段：

```json
{
  "method": "agents.update",
  "params": {
    "agentId": "default",
    "model": "anthropic/claude-opus-4-5"
  }
}
```

- 写入 `~/.openclaw/openclaw.json` 的 `agents.list[].model`
- 重启后依然有效
- 需要 `operator.admin` scope

---

### 3. 全局默认级（通过 config.patch）

通过 `config.patch` 修改 `agents.defaults.model`：

```json
{
  "method": "config.patch",
  "params": {
    "patch": {
      "agents": {
        "defaults": {
          "model": "anthropic/claude-opus-4-5"
        }
      }
    }
  }
}
```

- 影响所有未单独配置模型的 Agent
- 需要 `operator.admin` scope
- 受控制平面写入速率限制（3次/60秒）

---

### 查询可用模型

在保存前先用 `models.list` 获取合法的模型 ID：

```json
{ "method": "models.list", "params": {} }
```

**返回**
```ts
{
  models: Array<{
    id: string;       // 传给 model 字段的值，格式通常为 "provider/model-name"
    name: string;     // 显示名称
    provider: string;
    contextWindow?: number;
    reasoning?: boolean;
  }>
}
```

---

## System（系统）

### `health` — 健康检查

**权限**：无需认证

**参数**：无

**返回**：`{ ok: true; version: string; uptime: number }`

---

### `status` — 获取 Gateway 状态快照

**权限**：`operator.read`

**参数**：无

**返回**：包含模型、会话、渠道等状态的完整快照

---

### `system-presence` — 获取在线实例列表

**权限**：`operator.read`

**参数**：无

**返回**：`{ instances: PresenceEntry[] }`

---

### `models.list` — 列出可用模型

**权限**：`operator.read`

**参数**：无

**返回**：`{ models: ModelEntry[]; providers: string[] }`

---

## 错误码

| 错误码 | 说明 |
|---|---|
| `INVALID_REQUEST` | 参数校验失败或方法不存在 |
| `UNAVAILABLE` | 服务暂时不可用（如速率限制） |
| `UNAUTHORIZED` | 缺少必要 scope |
| `NOT_FOUND` | 资源不存在 |

速率限制响应额外包含：
```ts
{
  retryable: true;
  retryAfterMs: number;
  details: { method: string; limit: string }
}
```
