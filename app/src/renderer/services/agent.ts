import { store } from '../store';
import {
  setAgents,
  setCurrentAgentId,
  setLoading,
  addAgent,
  updateAgent as updateAgentAction,
  removeAgent,
} from '../store/slices/agentSlice';
import { setActiveSkillIds, clearActiveSkills } from '../store/slices/skillSlice';
import { clearCurrentSession } from '../store/slices/coworkSlice';
import type { Agent, PresetAgent } from '../types/agent';
import { electronApi } from './gateway/electronApi';

/** Raw list entry: full UI shape or gateway `agents.list` item (id + workspace + model, etc.) */
type AgentsListEntry = {
  id: string;
  name?: string;
  description?: string;
  icon?: string;
  enabled?: boolean;
  isDefault?: boolean;
  source?: 'custom' | 'preset';
  skillIds?: string[];
  workspace?: string;
  model?: string | { primary?: string };
};

function parseAgentsListPayload(payload: unknown): {
  defaultId: string | undefined;
  entries: AgentsListEntry[];
} {
  if (payload == null) {
    return { defaultId: undefined, entries: [] };
  }
  if (Array.isArray(payload)) {
    return { defaultId: undefined, entries: payload as AgentsListEntry[] };
  }
  if (typeof payload === 'object' && 'agents' in payload) {
    const o = payload as {
      defaultId?: string;
      agents?: unknown;
    };
    return {
      defaultId: o.defaultId,
      entries: Array.isArray(o.agents) ? (o.agents as AgentsListEntry[]) : [],
    };
  }
  return { defaultId: undefined, entries: [] };
}

function listEntryToSummary(a: AgentsListEntry, defaultId: string | undefined) {
  const isDefault =
    a.isDefault ??
    (defaultId != null ? a.id === defaultId : a.id === 'main');
  return {
    id: a.id,
    name: (a.name?.trim() || a.id) as string,
    description: a.description ?? '',
    icon: a.icon ?? '',
    enabled: a.enabled !== false,
    isDefault,
    source: (a.source ?? 'custom') as 'custom' | 'preset',
    skillIds: a.skillIds ?? [],
  };
}

class AgentService {
  async loadAgents(): Promise<void> {
    store.dispatch(setLoading(true));
    try {
      const raw = await electronApi.agents.list();
      if (raw == null) {
        return;
      }
      const { defaultId, entries } = parseAgentsListPayload(raw);
      store.dispatch(
        setAgents(entries.map((a) => listEntryToSummary(a, defaultId)))
      );
    } catch (error) {
      console.error('Failed to load agents:', error);
    } finally {
      store.dispatch(setLoading(false));
    }
  }

  async createAgent(request: {
    name: string;
    description?: string;
    systemPrompt?: string;
    identity?: string;
    model?: string;
    icon?: string;
    skillIds?: string[];
  }): Promise<Agent | null> {
    try {
      const agent = await electronApi.agents.create(request);
      if (agent) {
        store.dispatch(addAgent({
          id: agent.id,
          name: agent.name,
          description: agent.description,
          icon: agent.icon,
          enabled: agent.enabled,
          isDefault: agent.isDefault,
          source: agent.source,
          skillIds: agent.skillIds ?? [],
        }));
        return agent;
      }
      return null;
    } catch (error) {
      console.error('Failed to create agent:', error);
      return null;
    }
  }

  async updateAgent(id: string, updates: {
    name?: string;
    description?: string;
    systemPrompt?: string;
    identity?: string;
    model?: string;
    icon?: string;
    skillIds?: string[];
    enabled?: boolean;
  }): Promise<Agent | null> {
    try {
      const agent = await electronApi.agents.update(id, updates);
      if (agent) {
        store.dispatch(updateAgentAction({
          id: agent.id,
          updates: {
            name: agent.name,
            description: agent.description,
            icon: agent.icon,
            enabled: agent.enabled,
            skillIds: agent.skillIds ?? [],
          },
        }));
        return agent;
      }
      return null;
    } catch (error) {
      console.error('Failed to update agent:', error);
      return null;
    }
  }

  async deleteAgent(id: string): Promise<boolean> {
    try {
      const wasCurrentAgent = store.getState().agent.currentAgentId === id;
      await electronApi.agents.delete(id);
      store.dispatch(removeAgent(id));
      if (wasCurrentAgent) {
        this.switchAgent('main');
        const { coworkService } = await import('./cowork');
        coworkService.loadSessions('main');
      }
      return true;
    } catch (error) {
      console.error('Failed to delete agent:', error);
      return false;
    }
  }

  async getPresets(): Promise<PresetAgent[]> {
    try {
      const presets = await electronApi.agents.presets();
      return presets ?? [];
    } catch (error) {
      console.error('Failed to get presets:', error);
      return [];
    }
  }

  async addPreset(presetId: string): Promise<Agent | null> {
    try {
      const agent = await electronApi.agents.addPreset(presetId);
      if (agent) {
        store.dispatch(addAgent({
          id: agent.id,
          name: agent.name,
          description: agent.description,
          icon: agent.icon,
          enabled: agent.enabled,
          isDefault: agent.isDefault,
          source: agent.source,
          skillIds: agent.skillIds ?? [],
        }));
        return agent;
      }
      return null;
    } catch (error) {
      console.error('Failed to add preset agent:', error);
      return null;
    }
  }

  switchAgent(agentId: string): void {
    store.dispatch(setCurrentAgentId(agentId));
    store.dispatch(clearCurrentSession());
    const agent = store.getState().agent.agents.find((a) => a.id === agentId);
    if (agent?.skillIds?.length) {
      store.dispatch(setActiveSkillIds(agent.skillIds));
    } else {
      store.dispatch(clearActiveSkills());
    }
  }
}

export const agentService = new AgentService();
