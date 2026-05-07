# web-cowork-direct：去 Electron 化改造清单

目标：在 **直连 OpenClaw Gateway（`isOpenClawGatewayMode() === true`）** 的运行模式下，**不再触发任何 `electronApi.*` 调用**。能替代的改为 **Gateway WS RPC / 浏览器能力**；不能替代的在 Web 模式下 **禁用 UI + 提示不可用**。

> 说明：下面按“调用点”列出需要改造的文件与方法（来自全局检索 `electronApi.`）。`services/im.ts`、`services/cowork.ts` 的 gateway 直连改造已做过；`components/Settings.tsx` 也已做过第一轮保护（autoLaunch/preventSleep/exportLogs/copilot/openExternal 等）。

---

## A. 高优先级（Web 模式会直接报错/影响主流程）

### 1) `app/src/renderer/App.tsx`
- **Electron 调用点**
  - `electronApi.enterprise.getConfig()`
  - `electronApi.store.get('privacy_agreed')`
  - `electronApi.githubCopilot.onTokenUpdated(...)`
  - `electronApi.networkStatus.send('online'|'offline')`
  - `electronApi.appInfo.getVersion()`
  - `electronApi.shell.openExternal(updateInfo.url)`
  - `electronApi.appUpdate.*`（download/install/cancel + progress 订阅）
  - `electronApi.ipcRenderer.on(...)`（app:openSettings / app:newTask）
- **Web 直连替代建议**
  - **enterprise/store/ipc/networkStatus/appUpdate**：Web 模式下禁用或改为浏览器本地存储/事件；升级更新流程通常不支持。
  - **shell.openExternal**：改为 `window.open(url, '_blank', 'noopener,noreferrer')`。
  - **appInfo.getVersion**：Web 模式显示 `'web'` 或从构建变量注入。

### 2) `app/src/renderer/components/window/WindowTitleBar.tsx`
- **Electron 调用点**：`electronApi.window.*`（窗口控制）
- **Web 直连替代建议**：Web 模式下隐藏 TitleBar 或禁用所有按钮（无窗口控制能力）。

### 3) `app/src/renderer/components/MarkdownContent.tsx`
- **Electron 调用点**
  - `electronApi.shell.openExternal(url)`
  - `electronApi.shell.openPath(filePath)`
  - `electronApi.shell.showItemInFolder(path)`
- **Web 直连替代建议**
  - 外链：`window.open`
  - 本地路径：Web 无法打开/定位文件，禁用并提示。

### 4) `app/src/renderer/services/appUpdate.ts`
- **Electron 调用点**：`electronApi.api.fetch(...)`
- **Web 直连替代建议**：改用 `fetch` 或 Gateway 提供的 HTTP 代理（若需要统一鉴权/跨域）。

---

## B. 中优先级（功能可降级/可替代，但需统一策略）

### 5) `app/src/renderer/components/LoginButton.tsx`
- **Electron 调用点**：`electronApi.shell.openExternal(getPortalProfileUrl())`
- **Web 直连替代建议**：`window.open(...)`。

### 6) `app/src/renderer/components/Sidebar.tsx` / `CoworkView.tsx` / `AgentsView.tsx` / `SkillsView.tsx` / `ScheduledTasksView.tsx` / `McpView.tsx`
- **Electron 调用点**：多处只用 `electronApi.platform === ...` 判断平台
- **Web 直连替代建议**：用 `navigator.platform`/`userAgent`/CSS class，或在 `electronApi.platform` 为 `'web'` 时不走 Electron 分支（最小改动：统一写 `const isMac = electronApi.platform === 'darwin'` 这类可保留，只要 `electronApi.platform` 在 Web 环境存在且为 `'web'`）。

### 7) `app/src/renderer/components/PrivacyDialog.tsx`
- **Electron 调用点**：`electronApi.shell.openExternal(PRIVACY_URL)`
- **Web 直连替代建议**：`window.open(...)`。

---

## C. IM 相关（尽量全部走 `services/im.ts` 的 Gateway 直连层）

### 8) `app/src/renderer/components/im/IMSettings.tsx`
- **Electron 调用点**
  - `electronApi.shell.openExternal(guideUrl)`（可替代）
  - `electronApi.feishu.install.qrcode/poll`（安装/扫码流程，Electron 专有）
  - `electronApi.im.weixinQrLoginStart/weixinQrLoginWait`（微信扫码登录，Electron 专有）
- **Web 直连替代建议**
  - 外链：`window.open`
  - Feishu/Weixin 扫码：需要 Gateway 提供同等 RPC；否则 Web 模式隐藏该功能块/禁用按钮并提示。

### 9) `app/src/renderer/components/im/FeishuInstanceSettings.tsx`
- **Electron 调用点**
  - `electronApi.shell.openExternal(guideUrl)`（可替代）
  - `electronApi.im.approvePairingCode(...)`（应改为 `imService.approvePairingCode`）
  - `electronApi.feishu.install.qrcode/poll`（Electron 专有）
- **Web 直连替代建议**
  - 把 pairing 操作全部改为调用 `imService.*`（已支持 gateway 直连）
  - 扫码安装：同上

### 10) `app/src/renderer/components/im/DingTalkInstanceSettings.tsx`
- **Electron 调用点**
  - `electronApi.shell.openExternal(guideUrl)`（可替代）
  - `electronApi.im.approvePairingCode(...)`（应改为 `imService.approvePairingCode`）
- **Web 直连替代建议**
  - 外链：`window.open`
  - pairing：改 `imService`

### 11) `app/src/renderer/components/im/QQInstanceSettings.tsx`
- **Electron 调用点**：`electronApi.shell.openExternal(...)`
- **Web 直连替代建议**：`window.open`

---

## D. Cowork / Agent / Tasks / MCP（需要补 Gateway 直连 API 或降级）

### 12) `app/src/renderer/services/cowork.ts`
- **Electron 调用点**：大量 `electronApi.cowork.*` / `electronApi.openclaw.engine.*` / `electronApi.getApiConfig` 等
- **现状**
  - 已经有 `OpenClawGatewayCoworkService` 走 WS
  - 仍保留 `ElectronCoworkService`（类型联合）
- **Web-only 目标**
  - 若要彻底去 Electron：可考虑在 web 构建里不打包 ElectronCoworkService，或在调用方都走 `isOpenClawGatewayMode()` 分支。

### 13) `app/src/renderer/services/agent.ts`
- **Electron 调用点**：`electronApi.agents.*`
- **Web 直连替代建议**：需要 Gateway 提供 `agents.*` RPC；否则 Web 模式禁用 Agent 管理入口。

### 14) `app/src/renderer/components/agent/AgentSettingsPanel.tsx`
- **Electron 调用点**：`electronApi.agents.get(...)`
- **Web 直连替代建议**：同上（改为 gateway 或禁用）。

### 15) `app/src/renderer/services/scheduledTask.ts` + `components/scheduledTasks/RunSessionModal.tsx`
- **Electron 调用点**：`electronApi.scheduledTasks.*` / `electronApi.cowork.getSession(...)`
- **Web 直连替代建议**：需要 Gateway 提供 scheduledTasks RPC；否则 Web 模式隐藏/禁用任务功能。

### 16) `app/src/renderer/services/mcp.ts`
- **Electron 调用点**：`electronApi.mcp.*` + bridge 事件
- **Web 直连替代建议**：需要 Gateway 提供 mcp 管理 RPC；否则 Web 模式禁用 MCP 页面。

### 17) `app/src/renderer/components/skills/SkillsManager.tsx`
- **Electron 调用点**：`electronApi.dialog.selectFile/selectDirectory`、`electronApi.shell.openExternal`
- **Web 直连替代建议**
  - 文件选择：用 `<input type="file">` / File System Access API（浏览器支持度要评估）
  - 外链：`window.open`

---

## E. Auth（部分已按 gateway mode 分支处理，但仍需确认 Web-only 不触发 electron）

### 18) `app/src/renderer/services/auth.ts`
- **Electron 调用点**：`electronApi.auth.*` / `electronApi.api.fetch` / `electronApi.window.onStateChanged` / `electronApi.auth.getModels`
- **现状**：已有多处 `isOpenClawGatewayMode()` 分支
- **待确认/补齐**
  - 确保 gateway mode 下不走 `electronApi.api.fetch`（应改为 `fetch` 或 gateway 代理）
  - 服务端模型 `getModels`：web-cowork-direct 下通常由 `models.list` 提供（已在 cowork.ts 做了）。

---

## 执行顺序建议

1. **核心启动链路**：`App.tsx`、`WindowTitleBar.tsx`、`MarkdownContent.tsx`（先保证 Web 模式不报错、能跑起来）
2. **设置/外链/日志**：`Settings.tsx`（已做一轮，继续清剩余 electronApi.api.fetch / github copilot 等）
3. **IM 面板**：把实例组件里所有直接 `electronApi.im.*` 改为 `imService.*`；扫码类功能做 Web 降级或补 gateway RPC
4. **可选功能模块**：scheduledTasks / mcp / agents / skills manager 逐个决定“gateway 接口化”还是“Web 下禁用”

