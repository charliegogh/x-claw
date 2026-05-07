import { createSlice, PayloadAction } from '@reduxjs/toolkit';
import type { AppConfig } from '../../config';
import { defaultConfig, getProviderDisplayName } from '../../config';

export interface Model {
  id: string;
  name: string;
  provider?: string; // 模型所属的提供商
  providerKey?: string; // 模型所属的提供商 key（用于唯一标识）
  supportsImage?: boolean;
  isServerModel?: boolean; // 是否为服务端套餐模型
  serverApiFormat?: string; // 服务端模型的 API 格式 ("openai" | "anthropic")
}

export function getModelIdentityKey(model: Pick<Model, 'id' | 'providerKey'>): string {
  return `${model.providerKey ?? ''}::${model.id}`;
}

export function isSameModelIdentity(
  modelA: Pick<Model, 'id' | 'providerKey'>,
  modelB: Pick<Model, 'id' | 'providerKey'>
): boolean {
  if (modelA.id !== modelB.id) {
    return false;
  }
  if (modelA.providerKey && modelB.providerKey) {
    return modelA.providerKey === modelB.providerKey;
  }
  // 兼容旧配置：缺失 providerKey 时回退到 id 匹配
  return true;
}

// 从 providers 配置中构建初始可用模型列表
export function buildModelsFromConfig(config: AppConfig): Model[] {
  const models: Model[] = [];
  const configuredProviders = config.providers;
  const configuredModelEntries = config.model.availableModels ?? [];
  const configuredModelById = new Map(configuredModelEntries.map((model) => [model.id, model]));
  const providerModelIdCounts = new Map<string, number>();

  if (configuredProviders) {
    Object.values(configuredProviders).forEach((providerConfig) => {
      if (!providerConfig.enabled || !providerConfig.models) return;
      providerConfig.models.forEach((model) => {
        providerModelIdCounts.set(model.id, (providerModelIdCounts.get(model.id) ?? 0) + 1);
      });
    });

    Object.entries(configuredProviders).forEach(([providerName, providerConfig]) => {
      if (providerConfig.enabled && providerConfig.models) {
        providerConfig.models.forEach(model => {
          const configuredModel = configuredModelById.get(model.id);
          const canReuseConfiguredLabel =
            providerModelIdCounts.get(model.id) === 1
            || (
              model.id === config.model.defaultModel
              && providerName === config.model.defaultModelProvider
            );
          models.push({
            id: model.id,
            name: canReuseConfiguredLabel && configuredModel?.name ? configuredModel.name : model.name,
            provider: getProviderDisplayName(providerName, providerConfig),
            providerKey: providerName,
            supportsImage: canReuseConfiguredLabel
              ? (configuredModel?.supportsImage ?? model.supportsImage ?? false)
              : (model.supportsImage ?? false),
          });
        });
      }
    });
  }

  if (configuredModelEntries.length > 0) {
    configuredModelEntries.forEach((configuredModel) => {
      const preferredProviderKey =
        configuredModel.id === config.model.defaultModel
          ? config.model.defaultModelProvider
          : undefined;

      const alreadyExists = models.some((model) => {
        if (model.id !== configuredModel.id) {
          return false;
        }
        if (!preferredProviderKey) {
          return true;
        }
        return !model.providerKey || model.providerKey === preferredProviderKey;
      });

      if (alreadyExists) {
        return;
      }

      const providerConfig = preferredProviderKey
        ? configuredProviders?.[preferredProviderKey]
        : undefined;

      models.push({
        id: configuredModel.id,
        name: configuredModel.name,
        providerKey: preferredProviderKey,
        provider: preferredProviderKey
          ? getProviderDisplayName(preferredProviderKey, providerConfig)
          : undefined,
        supportsImage: configuredModel.supportsImage ?? false,
      });
    });
  }

  if (models.length > 0) {
    return models;
  }
  return configuredModelEntries.length > 0
    ? configuredModelEntries.map((model) => ({ ...model }))
    : defaultConfig.model.availableModels;
}

function buildInitialModels(): Model[] {
  return buildModelsFromConfig(defaultConfig);
}

// 初始可用模型列表（会在运行时更新）
export let availableModels: Model[] = buildInitialModels();
const defaultModelProvider = defaultConfig.model.defaultModelProvider;

interface ModelState {
  selectedModel: Model;
  availableModels: Model[];
}

const initialState: ModelState = {
  // 使用 config 中的默认模型
  selectedModel: availableModels.find(
    model => model.id === defaultConfig.model.defaultModel
      && (!defaultModelProvider || model.providerKey === defaultModelProvider)
  ) || availableModels[0],
  availableModels: availableModels,
};

const modelSlice = createSlice({
  name: 'model',
  initialState,
  reducers: {
    setSelectedModel: (state, action: PayloadAction<Model>) => {
      state.selectedModel = action.payload;
    },
    setAvailableModels: (state, action: PayloadAction<Model[]>) => {
      // 保留已有的服务端模型，只更新用户自配模型（去重：移除与用户模型同 identity 的服务端模型）
      const userKeys = new Set(action.payload.map(m => getModelIdentityKey(m)));
      const serverModels = state.availableModels.filter(m => m.isServerModel && !userKeys.has(getModelIdentityKey(m)));
      state.availableModels = [...serverModels, ...action.payload];
      // 更新导出的 availableModels
      availableModels = state.availableModels;
      // 同步选中模型信息，确保名称与最新配置一致
      if (state.availableModels.length > 0) {
        const matchedModel = state.availableModels.find(m => isSameModelIdentity(m, state.selectedModel));
        if (matchedModel) {
          state.selectedModel = matchedModel;
        } else {
          // 如果当前选中的模型不在新的可用模型列表中，选择第一个可用模型
          state.selectedModel = state.availableModels[0];
        }
      }
    },
    setServerModels: (state, action: PayloadAction<Model[]>) => {
      // 服务端模型放前面，自配模型保留在后面（去重：移除与服务端同 identity 的用户模型）
      const serverKeys = new Set(action.payload.map(m => getModelIdentityKey(m)));
      const userModels = state.availableModels.filter(m => !m.isServerModel && !serverKeys.has(getModelIdentityKey(m)));
      state.availableModels = [...action.payload, ...userModels];
      availableModels = state.availableModels;
      // 同步选中模型信息（如 supportsImage 等属性可能随服务端更新）
      if (state.availableModels.length > 0) {
        const matchedModel = state.availableModels.find(m => isSameModelIdentity(m, state.selectedModel));
        if (matchedModel) {
          state.selectedModel = matchedModel;
        } else {
          state.selectedModel = state.availableModels[0];
        }
      }
    },
    clearServerModels: (state) => {
      state.availableModels = state.availableModels.filter(m => !m.isServerModel);
      availableModels = state.availableModels;
      // 如果当前选中的是服务端模型，切换到第一个可用模型
      if (state.selectedModel.isServerModel && state.availableModels.length > 0) {
        state.selectedModel = state.availableModels[0];
      }
    },
  },
});

export const { setSelectedModel, setAvailableModels, setServerModels, clearServerModels } = modelSlice.actions;
export default modelSlice.reducer; 
