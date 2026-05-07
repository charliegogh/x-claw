### SDK 架构说明

## 分层结构

1. `event-bridge.ts`
   负责传输层能力：包括 `postMessage` 通信、请求与响应的匹配机制、超时处理以及事件监听与分发。

2. `sdk.ts`
   负责对外的 SDK 门面（Facade）：包括单例管理、实例工厂创建，以及对外暴露的稳定方法接口。

3. `bridge.ts`
   提供向后兼容的默认单例导出，保证历史使用方式不受影响。

4. `index.ts`
   包级统一导出（barrel），供外部使用方统一引入。

## 设计原则

* 传输层（Transport）与 SDK 门面（Facade）职责清晰分离
* 支持默认单例与自定义实例并存
* 保持已有用法兼容（如 `import bridge from './bridge'` 仍可正常使用）
* 支持通过 `BridgeOptions` 配置 iframe 选择器、超时时间及目标源（origin）等参数
