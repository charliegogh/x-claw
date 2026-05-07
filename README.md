# 小研助手前端业务

## 技术栈

- React 18
- TypeScript
- Vite
- Redux Toolkit / React Redux
- Tailwind CSS
- react-markdown / remark-gfm / remark-math / rehype-katex
- Mermaid
- openx-js-sdk
- OpenClaw Gateway WebSocket transport
- pnpm workspace

可以，整理成下面这版更顺一点，直接放 README 里即可：

## 拉取项目

本项目包含 `server` 子仓库，拉取主仓代码后，需要同步初始化子模块。

### 初始化子仓库

在项目根目录执行：

```bash
git submodule update --init --recursive
````

如果是首次拉取项目，也可以直接使用：

```bash
git clone --recurse-submodules <主仓库地址>
```

### 更新 server 子仓库

如果需要单独更新 `server` 子仓库：

```bash
cd server
git pull
cd ..
```

如果主仓需要记录新的 `server` 提交版本，还需要在主仓提交一次：

```bash
git add server
git commit -m "chore: update server submodule"
git push
```

> 说明：`server` 是独立维护的子仓库，主仓只记录当前引用的 `server` 提交版本。

## server skills 维护

`server` 中的 skills 由独立分支维护。新增或调整业务 Skill 时，建议基于业务能力新建分支。

### 分支命名规范

推荐格式：

```bash
skills/<skill-name>/<version>
```

示例：

```bash
skills/cnki-ai-search/0.0.1
```

### 新建分支

进入 `server` 子仓库：

```bash
cd server
```

基于当前最新代码创建业务 skills 分支：

```bash
git checkout -b skills/cnki-ai-search/0.0.1
```

提交变更：

```bash
git add .
git commit -m "feat: add cnki ai search skill"
git push origin skills/cnki-ai-search/0.0.1
```

### 维护说明

* 一个业务 Skill 建议对应一个独立分支；
* 分支名使用小写字母、数字和短横线；
* 版本号建议使用语义化版本，例如 `0.0.1`、`0.1.0`；
* `server` 子仓库代码变更需要在 `server` 仓库内单独提交；
* 主仓如需锁定新的 `server` 版本，需要回到主仓提交一次 `server` 子模块引用。


## 目录结构

```text
x-claw/
├── app/                  # 小研助手主前端应用
│   ├── src/renderer/
│   │   ├── components/   # 页面、业务组件、弹窗、侧边栏、Markdown 渲染等
│   │   ├── services/     # OpenX、OpenClaw、MCP、认证、配置、主题、更新等服务
│   │   ├── store/        # Redux store 与业务 slice
│   │   ├── types/        # 前端类型定义
│   │   └── utils/        # 通用工具函数
│   └── package.json
├── auth/                 # 登录授权子应用，供主应用 iframe 嵌入
├── sdk/                  # 宿主通信 bridge 与事件协议
├── skills/               # 内置或本地技能资源
├── server/               # openClaw gatway 服务
├── extensions/           # openClaw 外置插件
├── package.json          # workspace 脚本入口
└── pnpm-workspace.yaml
```

## 环境变量

根目录提供多套 Vite 环境配置：

```text
.env
.env.development
.env.xtest
```

常用变量：

| 变量 | 说明 |
| --- | --- |
| `VITE_APP_ID` | 当前应用在 OpenX 平台中的应用标识 |
| `VITE_APP_ENV` | 运行环境，支持 `development`、`xtest`、`production` |
| `VITE_AUTH_IFRAME_URL` | 登录授权页 iframe 地址 |

示例：

```env
VITE_APP_ID='X_CLAW_RELEASE'
VITE_APP_ENV='development'
VITE_AUTH_IFRAME_URL='http://127.0.0.1:99/account/login'
```


## 开发环境

要求：

- Node.js >= 20
- pnpm

安装依赖：

```bash
pnpm install
```

启动主应用：

```bash
pnpm dev:claw
```

启动登录应用：

```bash
pnpm dev:auth
```

启动 openxClaw 服务应用：

```bash
pnpm dev:server
```

同时启动所有应用：

```bash
pnpm dev:all
```

## 依赖管理约定

本项目以根目录 pnpm workspace 为准。依赖安装和升级应在根目录执行，避免在子目录混用 npm lock 或单独维护依赖树。

推荐：

```bash
pnpm install
pnpm --filter app add <package>
pnpm --filter auth add <package>
```

不推荐：

```bash
cd app
npm install
```

这样容易造成 lockfile、node_modules 与实际运行版本不一致。

## 开发注意事项

- OpenX 相关请求应优先通过 `openx-js-sdk`，不要在业务侧手动拼接 token、JWT 或 MCP 请求结构。
- MCP 能力调用应通过 `openx.mcp.call` 或 OpenClaw Gateway bridge，避免绕开统一鉴权链路。
- OpenClaw Gateway 模式下未登录必须先完成 OpenX 登录。
- 遇到 OpenX `5014` 应视为登录失效，前端需要清理登录态并重新拉起登录弹窗。
- Markdown 渲染应尽量遵循标准 Markdown 语义，避免通过大范围字符串替换破坏列表、标题和强调语法。
- 子应用与主应用通信应通过 `sdk/bridge` 统一事件，不直接耦合 DOM 或全局变量。

