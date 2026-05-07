# web-cowork-direct 模型选择接入方案

> 适用于纯 Web 项目（无 Electron / 无 SQLite），通过 OpenClaw Gateway WebSocket 接口实现模型选择与切换。

---

## 一、整体方案

```
用户选择模型
  → localStorage 持久化偏好
  → sessions.patch 切换当前 session 模型（立即生效）
  → 可选：config.patch 修改全局默认模型
```

不需要：
- SQLite
- Electron 主进程
- openclaw.json 文件生成
- 重启 gateway

---

## 二、数据结构

### 模型对象

```typescript
interface ModelOption {
  /** OpenClaw 格式的模型引用，如 "deepseek/deepseek-reasoner" */
  ref: string;
  /** 显示名称 */
  label: string;
  /** 提供商显示名 */
  provider: string;
  /** 是否支持图片输入 */
  supportsImage?: boolean;
}
```

### 模型引用格式（OpenClaw 规范）

```
{providerId}/{modelId}
```

| 示例 | 说明 |
|---|---|
| `deepseek/deepseek-reasoner` | DeepSeek Reasoner |
| `tencent/deepseek-v3.2` | 腾讯云 DeepSeek V3.2 |
| `openai/gpt-5.4` | OpenAI GPT-5.4 |
| `moonshot/kimi-k2.5` | Moonshot Kimi K2.5 |
| `zai/glm-5` | 智谱 GLM-5 |
| `qwen-portal/qwen3.5-plus` | 通义千问 3.5 Plus |

> `providerId` 是 OpenClaw gateway 侧的 provider ID，与 LobsterAI 内部的 `ProviderName` 可能不同（如 zhipu → zai，gemini → google）。

---

## 三、获取可用模型列表

### 方式一：从 gateway 动态拉取（推荐）

```typescript
// 调用 models.list 获取 gateway 当前配置的可用模型
const result = await gw.request<{ models: Array<{
  id: string;
  name: string;
  provider: string;
  contextWindow?: number;
  reasoning?: boolean;
}> }>('models.list', {});

// 转换为 ModelOption 格式
const models: ModelOption[] = result.models.map(m => ({
  ref: `${m.provider}/${m.id}`,
  label: m.name,
  provider: m.provider,
}));
```

### 方式二：静态预设列表（离线可用）

```typescript
const PRESET_MODELS: ModelOption[] = [
  { ref: 'deepseek/deepseek-reasoner', label: 'DeepSeek Reasoner', provider: 'DeepSeek' },
  { ref: 'deepseek/deepseek-chat', label: 'DeepSeek Chat', provider: 'DeepSeek' },
  { ref: 'moonshot/kimi-k2.5', label: 'Kimi K2.5', provider: 'Moonshot' },
  { ref: 'zai/glm-5', label: 'GLM-5', provider: '智谱' },
  { ref: 'qwen-portal/qwen3.5-plus', label: 'Qwen3.5 Plus', provider: '通义千问' },
  { ref: 'openai/gpt-5.4', label: 'GPT-5.4', provider: 'OpenAI' },
  { ref: 'anthropic/claude-sonnet-4-5-20250929', label: 'Claude Sonnet 4.5', provider: 'Anthropic' },
];
```

---

## 四、持久化用户偏好

用 `localStorage` 存储，不依赖后端：

```typescript
const MODEL_STORAGE_KEY = 'web_cowork_selected_model';

// 保存
export function saveSelectedModel(modelRef: string): void {
  try {
    localStorage.setItem(MODEL_STORAGE_KEY, modelRef);
  } catch {
    // 私有模式或存储满，静默忽略
  }
}

// 读取
export function loadSelectedModel(): string | null {
  try {
    return localStorage.getItem(MODEL_STORAGE_KEY);
  } catch {
    return null;
  }
}
```

---

## 五、切换模型的接口调用

### 5.1 切换当前 session 的模型（推荐）

对当前正在使用的 session 立即生效，不影响其他 session：

```typescript
const switchSessionModel = async (
  gw: GatewayState,
  sessionKey: string,
  modelRef: string,
): Promise<void> => {
  await gw.request('sessions.patch', {
    key: sessionKey,
    model: modelRef,  // 格式：provider/modelId
  });
};

// 使用示例
await switchSessionModel(gw, 'agent:main:main', 'deepseek/deepseek-reasoner');
```

### 5.2 修改全局默认模型（影响所有新 session）

```typescript
const switchGlobalModel = async (
  gw: GatewayState,
  modelRef: string,
): Promise<void> => {
  await gw.request('config.patch', {
    raw: JSON.stringify({
      agents: {
        defaults: {
          model: { primary: modelRef },
        },
      },
    }),
    note: `user switched model to ${modelRef}`,
  });
};
```

> **注意**：`config.patch` 需要 `operator.admin` scope，`sessions.patch` 也需要 `operator.admin` scope。当前 `web-cowork-direct` 连接时已包含该 scope。

---

## 六、与现有代码对齐的落地方案（推荐）

当前项目已经具备：

- `app/src/renderer/components/ModelSelector.tsx`：下拉选择 UI，支持 **controlled** 模式（传 `value` / `onChange`）或 **Redux** 模式（默认）。
- `app/src/renderer/store/slices/modelSlice.ts`：存 `availableModels` / `selectedModel`，并提供 `setServerModels` / `setSelectedModel` 等 action。
- `app/src/renderer/services/cowork.ts`（`OpenClawGatewayCoworkService`）：通过 `await this.client.request(...)` 与 OpenClaw Gateway 交互（已经在用 `sessions.patch` 写 label）。

因此 `#web-cowork-direct` 的模型选择不需要新建 Context/Provider，也不需要新建另一个 ModelSelector 组件。推荐做法：

1. **Gateway 连接成功后**（`onHelloOk`）：调用 `models.list`，把结果映射成 Redux `Model[]`，并 `dispatch(setServerModels(models))`。
2. **从 localStorage 恢复上次选择**：读取 `MODEL_STORAGE_KEY` 的 `provider/modelId`，在 `availableModels` 里找匹配项，`dispatch(setSelectedModel(found))`。
3. **用户切换模型时**：写 localStorage + 调 `sessions.patch({ key: sessionKey, model: modelRef })` 立即切换当前 session。

---

## 七、OpenClaw RPC 接口调用（按现有 `client.request` 风格）

### 7.1 获取模型列表（models.list）

```ts
const result = await this.client.request<{
  models: Array<{ id: string; name: string; provider: string; reasoning?: boolean }>;
}>('models.list', {});
```

### 7.2 切换当前会话模型（sessions.patch）

```ts
await this.client.request('sessions.patch', {
  key: sessionKey,
  model: modelRef, // "providerId/modelId"
});
```

---

## 八、Redux 模型数据结构（现有 `modelSlice.Model`）

建议在 `#web-cowork-direct` 下约定：

- `Model.id`：gateway 返回的 `id`（modelId）
- `Model.name`：gateway 返回的 `name`
- `Model.providerKey`：gateway 返回的 `provider`（OpenClaw providerId）
- `Model.provider`：用于展示，可直接等于 providerId（或做显示名映射）
- `Model.isServerModel`：`true`（表示来自 gateway 的“服务端可用模型”）

这样 modelRef 可稳定拼接为：

```ts
const modelRef = `${model.providerKey ?? ''}/${model.id}`;
```

---

## 九、UI 接入点（CoworkPromptInput）

当前 Cowork 输入框已经在渲染 `ModelSelector`。推荐用 controlled 模式，把“选中模型后的副作用”（localStorage + `sessions.patch`）放在 Cowork 组件/Service 层，而不是塞进 UI 组件里。

示例（伪码）：

```tsx
<ModelSelector
  dropdownDirection="up"
  value={selectedModel}
  onChange={(model) => {
    if (!model) return;
    saveSelectedModel(toOpenClawModelRef(model));
    dispatch(setSelectedModel(model));
    void coworkService.patchSessionModel(currentSessionKey, toOpenClawModelRef(model));
  }}
/>
```

---

## 十、完整文件改动清单（与当前仓库一致）

- `app/src/renderer/services/cowork.ts`
  - **新增**：`refreshGatewayModels()`（在 `onHelloOk` 调用 `models.list` → `dispatch(setServerModels(...))`）
  - **新增**：`patchSessionModel(sessionKey, modelRef)`（封装 `sessions.patch`）
- `app/src/renderer/components/cowork/CoworkPromptInput.tsx`
  - **修改**：`ModelSelector` 改为 controlled；`onChange` 里写 localStorage + 调 `coworkService.patchSessionModel(...)`

---

## 十一、注意事项（Web-Cowork-Direct）

1. **`models.list` 返回的是 gateway 已配置的模型**，如果 gateway 没有配置某个 provider，该 provider 的模型不会出现在列表里。

2. **`sessions.patch` 的 `model` 字段格式必须是 `provider/modelId`**，不能只传 modelId。

3. **`agent:main:main` 是全局共享 session**，切换模型会影响所有使用该 session 的客户端。如果需要隔离，应使用独立 session（`sessions.create` 创建新 session）。

4. **`config.patch` 修改全局默认模型**会触发 gateway 热重载，新建的 session 才会使用新模型，已有 session 不受影响（除非也 patch）。

5. **`models.list` 需要 gateway 连接成功后才能调用**，推荐在 `OpenClawGatewayCoworkService.connectGateway → onHelloOk` 里调用一次并写入 Redux。
