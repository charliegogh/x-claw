import React, { useEffect, useState, useCallback } from 'react';
import Modal from './common/Modal';
import { useSelector } from 'react-redux';
import { RootState } from '../store';
import { coworkService } from '../services/cowork';
import { i18nService } from '../services/i18n';
import { electronApi } from '../services/gateway/electronApi';
import CoworkSessionList from './cowork/CoworkSessionList';
import CoworkSearchModal from './cowork/CoworkSearchModal';
import LoginButton from './LoginButton';
import ComposeIcon from './icons/ComposeIcon';
// import ConnectorIcon from './icons/ConnectorIcon';
import SearchIcon from './icons/SearchIcon';
import ClockIcon from './icons/ClockIcon';
import _PuzzleIcon from './icons/PuzzleIcon';
// import SidebarToggleIcon from './icons/SidebarToggleIcon';
import TrashIcon from './icons/TrashIcon';
import { ExclamationTriangleIcon } from '@heroicons/react/24/outline';
// import UserGroupIcon from './icons/UserGroupIcon';

interface SidebarProps {
  onShowSettings: () => void;
  onShowLogin?: () => void;
  activeView: 'cowork' | 'skills' | 'scheduledTasks' | 'mcp' | 'agents';
  onShowSkills: () => void;
  onShowCowork: () => void;
  onShowScheduledTasks: () => void;
  onShowMcp: () => void;
  onShowAgents: () => void;
  onNewChat: () => void;
  isCollapsed: boolean;
  onToggleCollapse: () => void;
  updateBadge?: React.ReactNode;
  hideLogin?: boolean;
}

const Sidebar: React.FC<SidebarProps> = ({
  onShowSettings,
  onShowLogin,
  activeView,
  onShowSkills: _onShowSkills,
  onShowCowork,
  onShowScheduledTasks,
  // onShowMcp,
  // onShowAgents,
  onNewChat,
  isCollapsed,
  onToggleCollapse,
  updateBadge,
  hideLogin,
}) => {
  const currentAgentId = useSelector((state: RootState) => state.agent.currentAgentId);
  const sessions = useSelector((state: RootState) => state.cowork.sessions);

  // 恢复原始过滤逻辑：只过滤主会话 agent:main:main
  // IM session 暂时不过滤（由用户决定后续是否需要）
  const filteredSessions = sessions.filter((s) => 
    (!s.agentId || s.agentId === currentAgentId) &&
    s.sessionKey !== 'agent:main:main' &&
    s.id !== 'agent:main:main'
  );

  const currentSessionId = useSelector((state: RootState) => state.cowork.currentSessionId);
  const [isSearchOpen, setIsSearchOpen] = useState(false);
  const [isBatchMode, setIsBatchMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [showBatchDeleteConfirm, setShowBatchDeleteConfirm] = useState(false);
  const sessionsLoading = false;
  const isMac = electronApi.platform === 'darwin';

  useEffect(() => {
    const handleSearch = () => {
      onShowCowork();
      setIsSearchOpen(true);
    };
    window.addEventListener('cowork:shortcut:search', handleSearch);
    return () => {
      window.removeEventListener('cowork:shortcut:search', handleSearch);
    };
  }, [onShowCowork]);

  useEffect(() => {
    if (!isCollapsed) return;
    setIsSearchOpen(false);
    setIsBatchMode(false);
    setSelectedIds(new Set());
    setShowBatchDeleteConfirm(false);
  }, [isCollapsed]);

  const handleSelectSession = async (sessionId: string) => {
    onShowCowork();
    // loadSession now internally looks up sessionKey from Redux state (set by loadSessions)
    // and calls chat.history(sessionKey) if available in Gateway mode.
    await coworkService.loadSession(sessionId);
  };

  const handleDeleteSession = async (sessionId: string) => {
    await coworkService.deleteSession(sessionId);
  };

  const handleTogglePin = async (sessionId: string, pinned: boolean) => {
    await coworkService.setSessionPinned(sessionId, pinned);
  };

  const handleRenameSession = async (sessionId: string, title: string) => {
    await coworkService.renameSession(sessionId, title);
  };

  const handleEnterBatchMode = useCallback((sessionId: string) => {
    setIsBatchMode(true);
    setSelectedIds(new Set([sessionId]));
  }, []);

  const handleExitBatchMode = useCallback(() => {
    setIsBatchMode(false);
    setSelectedIds(new Set());
    setShowBatchDeleteConfirm(false);
  }, []);

  const handleToggleSelection = useCallback((sessionId: string) => {
    setSelectedIds(prev => {
      const next = new Set(prev);
      if (next.has(sessionId)) {
        next.delete(sessionId);
      } else {
        next.add(sessionId);
      }
      return next;
    });
  }, []);

  const handleSelectAll = useCallback(() => {
    setSelectedIds(prev => {
      if (prev.size === filteredSessions.length) {
        return new Set();
      }
      return new Set(filteredSessions.map(s => s.id));
    });
  }, [filteredSessions]);

  const handleBatchDeleteClick = useCallback(() => {
    if (selectedIds.size === 0) return;
    setShowBatchDeleteConfirm(true);
  }, [selectedIds.size]);

  const handleBatchDelete = useCallback(async () => {
    if (selectedIds.size === 0) return;
    const ids = Array.from(selectedIds);
    
    window.dispatchEvent(new CustomEvent('app:showToast', { 
      detail: `正在删除 ${ids.length} 个任务记录...` 
    }));

    const success = await coworkService.deleteSessions(ids);
    handleExitBatchMode();

    if (success) {
      window.dispatchEvent(new CustomEvent('app:showToast', { 
        detail: `已删除 ${ids.length} 个任务记录` 
      }));
    }
  }, [selectedIds, handleExitBatchMode]);

  return (
    <aside
      className={`shrink-0 flex flex-col sidebar-transition overflow-hidden bg-[#F0F0F9] ${
        isCollapsed ? 'w-0' : 'w-60'
      }`}
    >
      {/* Logo 区 */}
      <div className="pt-3 pb-3">
        <div className="draggable sidebar-header-drag flex items-center justify-between px-3 pb-[20.5px]">
          <div className={`non-draggable flex items-center gap-2.5 ${isMac ? 'pl-[68px]' : ''}`}>
            <svg xmlns="http://www.w3.org/2000/svg" width="36" height="36" viewBox="0 0 36 36" fill="none" className="flex-shrink-0"><g clipPath="url(#clip0_55_1551)"><path d="M28.0879 0H7.91209C3.54236 0 0 3.54236 0 7.91209V28.0879C0 32.4576 3.54236 36 7.91209 36H28.0879C32.4576 36 36 32.4576 36 28.0879V7.91209C36 3.54236 32.4576 0 28.0879 0Z" fill="url(#logo_grad)"/><path d="M19.7421 20.9329V22.3896C19.7421 22.5986 19.9102 22.7519 20.1202 22.7519H20.1273H20.1343C20.3443 22.7519 20.5125 22.5917 20.5125 22.3896V20.7446C20.5125 20.6192 20.5756 20.5007 20.6875 20.4311L30.7729 13.9979L31.2701 13.6912C31.5433 13.5239 31.4873 13.1127 31.1791 13.0221L26.9978 11.7815C26.8999 11.7536 26.8018 11.7675 26.7108 11.8163L25.198 12.6597C24.9108 12.82 24.9599 13.2521 25.2821 13.3427L25.5481 13.3845C25.8353 13.4682 25.8563 13.6703 25.5412 13.8794L20.3793 16.737C20.2814 16.7858 20.1693 16.7998 20.0714 16.7579L12.7455 14.0885C12.4373 13.97 12.4233 13.5448 12.7174 13.4054L18.4815 10.8893C18.5655 10.8475 18.6706 10.8405 18.7546 10.8754L19.9032 11.2727C19.9942 11.3005 20.0993 11.2936 20.1904 11.2517L21.7452 10.4781C22.0462 10.3247 22.0043 9.88564 21.6821 9.79505L17.592 8.50562L17.578 8.51258L17.564 8.50562L13.2987 10.3666H13.2917L4.7753 13.9421C4.47415 14.0676 4.47415 14.4997 4.7753 14.6252L19.504 20.5913C19.6511 20.6471 19.7421 20.7866 19.7421 20.9329Z" fill="white"/><path d="M19.3919 27.4705C19.3499 27.5262 19.3079 27.5889 19.2798 27.6655C19.1608 27.9723 19.2588 28.2998 19.3569 28.5926C19.4269 28.8155 19.4759 29.0456 19.4689 29.2825C19.4689 29.401 19.4479 29.5195 19.4269 29.638C19.4129 29.7147 19.3989 29.7913 19.3079 29.868C20.1483 29.6241 21.1567 28.6274 20.8976 27.6865C20.7156 27.0104 19.7842 26.9756 19.3919 27.4705Z" fill="white"/><path d="M9.68481 17.5037V21.2814C9.75486 23.3583 14.0201 25.3587 18.3623 25.3587C18.3763 25.3587 18.3833 25.3587 18.3973 25.3587V21.0304L9.68481 17.5037Z" fill="white"/><path d="M19.2519 26.7177C19.6651 26.188 20.5965 26.1601 20.9538 26.7317V19.6572C20.9538 19.2181 20.5965 18.8557 20.1483 18.8557H20.0292C19.5881 18.8557 19.2239 19.2112 19.2239 19.6572V26.7525C19.2379 26.7387 19.2379 26.7246 19.2519 26.7177Z" fill="white"/><path d="M21.7802 20.7096V24.9891C23.5871 24.0832 26.3185 21.9085 26.3605 20.8629V17.7893L21.7802 20.7096Z" fill="white"/></g><defs><linearGradient id="logo_grad" x1="0" y1="0" x2="36" y2="36" gradientUnits="userSpaceOnUse"><stop offset="0%" stopColor="#8E56FF"/><stop offset="50%" stopColor="#1595F0"/><stop offset="100%" stopColor="#565EFF"/></linearGradient><clipPath id="clip0_55_1551"><rect width="36" height="36" fill="white"/></clipPath></defs></svg>
            <span className="text-[22px] font-bold leading-[1.6] text-[#0F0F0F]">小研助手</span>
            {updateBadge}
          </div>
          <button
            type="button"
            onClick={onToggleCollapse}
            className="non-draggable h-8 w-8 inline-flex items-center justify-center rounded-lg hover:bg-black/5 transition-colors"
            aria-label={isCollapsed ? i18nService.t('expand') : i18nService.t('collapse')}
          >
            <svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 20 20" fill="none"><path fillRule="evenodd" clipRule="evenodd" d="M16.667 1.66699C17.5834 1.66717 18.3328 2.4166 18.333 3.33301V16.667C18.3328 17.5834 17.5834 18.3328 16.667 18.333H3.33301C2.4166 18.3328 1.66717 17.5834 1.66699 16.667V3.33301C1.66717 2.4166 2.4166 1.66717 3.33301 1.66699H16.667ZM3.33301 3.16699C3.2416 3.16717 3.16717 3.2416 3.16699 3.33301V16.667C3.16717 16.7584 3.2416 16.8328 3.33301 16.833H6.49121C6.63281 16.833 6.74989 16.7168 6.75 16.5752V3.4248C6.74989 3.28323 6.63281 3.16699 6.49121 3.16699H3.33301ZM8.50879 3.16699C8.36719 3.16699 8.25011 3.28323 8.25 3.4248V16.5752C8.25011 16.7168 8.36719 16.833 8.50879 16.833H16.667C16.7584 16.8328 16.8328 16.7584 16.833 16.667V3.33301C16.8328 3.2416 16.7584 3.16717 16.667 3.16699H8.50879ZM13.6416 6.13379C13.9333 5.84212 14.4085 5.84212 14.7002 6.13379L14.708 6.1416C14.9997 6.43327 14.9997 6.90853 14.708 7.2002L11.8496 10.0586L14.6504 12.8584C14.9419 13.1501 14.942 13.6254 14.6504 13.917C14.5005 14.0586 14.3087 14.1337 14.1172 14.1338C13.9255 14.1338 13.733 14.067 13.583 13.917L10.25 10.583C9.95862 10.2914 9.95863 9.817 10.25 9.52539L13.6416 6.13379Z" fill="#6F7582"/></svg>
          </button>
        </div>

        {/* 导航菜单 */}
        <div className="px-3 space-y-1">
          {/* 新建任务：白色卡片样式 */}
          <button
            type="button"
            onClick={onNewChat}
            className="w-full inline-flex items-center justify-center gap-2 rounded-lg px-3 py-2 text-sm font-medium transition-colors bg-transparent border border-[#C1C3C9] text-[#1E232E] hover:border-[#7D64F7] hover:text-[#7D64F7] hover:bg-[#EBEEFF]/60"
          >
            <ComposeIcon className="h-4 w-4" />
            {i18nService.t('newChat')}
          </button>

          {/* 搜索任务 */}
          <button
            type="button"
            onClick={() => {
              onShowCowork();
              setIsSearchOpen(true);
            }}
            className="w-full inline-flex items-center gap-2 rounded-lg px-3 py-2 text-sm font-medium text-[#5B6171] hover:text-[#1E232E] transition-colors"
          >
            <SearchIcon className="h-4 w-4" />
            {i18nService.t('search')}
          </button>

          {/* 定时任务 */}
          <button
            type="button"
            onClick={() => {
              setIsSearchOpen(false);
              onShowScheduledTasks();
            }}
            className={`w-full inline-flex items-center gap-2 rounded-lg px-3 py-2 text-sm font-medium transition-colors ${
              activeView === 'scheduledTasks'
                ? 'text-[#5C3DF5]'
                : 'text-[#5B6171] hover:text-[#1E232E]'
            }`}
          >
            <ClockIcon className="h-4 w-4" />
            {i18nService.t('scheduledTasks')}
          </button>

          {/* 任务记录标题 */}
          <div className="pt-2 pb-1 px-3 flex items-center gap-2">
            <svg xmlns="http://www.w3.org/2000/svg" className="h-4 w-4 text-[#5B6171]" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z" />
            </svg>
            <span className="text-sm font-medium text-[#5B6171]">{i18nService.t('coworkHistory')}</span>
          </div>
        </div>
      </div>
      <div className="flex-1 overflow-y-auto px-2.5 pb-4">
        {/* <SidebarAgentList
          onShowCowork={onShowCowork}
          onSessionsLoadingChange={setSessionsLoading}
        /> */}
        <CoworkSessionList
          sessions={filteredSessions}
          isLoading={sessionsLoading}
          currentSessionId={currentSessionId}
          isBatchMode={isBatchMode}
          selectedIds={selectedIds}
          onSelectSession={handleSelectSession}
          onDeleteSession={handleDeleteSession}
          onTogglePin={handleTogglePin}
          onRenameSession={handleRenameSession}
          onToggleSelection={handleToggleSelection}
          onEnterBatchMode={handleEnterBatchMode}
        />
      </div>
      <CoworkSearchModal
        isOpen={isSearchOpen}
        onClose={() => setIsSearchOpen(false)}
        sessions={filteredSessions}
        currentSessionId={currentSessionId}
        onSelectSession={handleSelectSession}
        onDeleteSession={handleDeleteSession}
        onTogglePin={handleTogglePin}
        onRenameSession={handleRenameSession}
      />
      {isBatchMode ? (
        <div className="px-3 pb-3 pt-1 flex items-center justify-between">
          <label className="flex items-center gap-2 cursor-pointer text-sm text-secondary">
            <input
              type="checkbox"
              checked={selectedIds.size === filteredSessions.length && filteredSessions.length > 0}
              onChange={handleSelectAll}
              className="h-4 w-4 rounded border-gray-300 dark:border-gray-600 accent-[#5C3DF5] cursor-pointer"
            />
            {i18nService.t('batchSelectAll')}
          </label>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleBatchDeleteClick}
              disabled={selectedIds.size === 0}
              className={`inline-flex items-center gap-1 px-3 py-1.5 text-sm font-medium rounded-lg transition-colors ${
                selectedIds.size > 0
                  ? 'bg-[#5C3DF5] hover:bg-[#4B2FE0] text-white'
                  : 'bg-gray-200 dark:bg-gray-700 text-gray-400 dark:text-gray-500 cursor-not-allowed'
              }`}
            >
              <TrashIcon className="h-3.5 w-3.5" />
              {selectedIds.size > 0 ? `${selectedIds.size}` : ''}
            </button>
            <button
              type="button"
              onClick={handleExitBatchMode}
              className="px-3 py-1.5 text-sm font-medium rounded-lg text-secondary hover:bg-surface-raised transition-colors"
            >
              {i18nService.t('batchCancel')}
            </button>
          </div>
        </div>
      ) : (
        <div className="px-3 pb-4 pt-2 flex items-center justify-between">
          {!hideLogin && (
            <LoginButton onLogin={onShowLogin} />
          )}
          {hideLogin && <div />}
          <button
            type="button"
            onClick={() => onShowSettings()}
            className="flex items-center justify-center w-8 h-8 rounded-lg text-[#6F7582] hover:bg-black/5 hover:text-[#1E232E] transition-colors"
            aria-label={i18nService.t('settings')}
          >
            <svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
              <circle cx="12" cy="12" r="3" />
              <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
            </svg>
          </button>
        </div>
      )}
      {/* Batch Delete Confirmation Modal */}
      {showBatchDeleteConfirm && (
        <Modal onClose={() => setShowBatchDeleteConfirm(false)} className="w-full max-w-sm mx-4 bg-surface rounded-2xl shadow-xl overflow-hidden">
            <div className="flex items-center gap-3 px-5 py-4">
              <div className="p-2 rounded-full bg-red-100 dark:bg-red-900/30">
                <ExclamationTriangleIcon className="h-5 w-5 text-red-600 dark:text-red-500" />
              </div>
              <h2 className="text-base font-semibold text-foreground">
                {i18nService.t('batchDeleteConfirmTitle')}
              </h2>
            </div>
            <div className="px-5 pb-4">
              <p className="text-sm text-secondary">
                {i18nService.t('batchDeleteConfirmMessage').replace('{count}', String(selectedIds.size))}
              </p>
            </div>
            <div className="flex items-center justify-end gap-3 px-5 py-4 border-t border-border">
              <button
                onClick={() => setShowBatchDeleteConfirm(false)}
                className="px-4 py-2 text-sm font-medium rounded-lg text-secondary hover:bg-surface-raised transition-colors"
              >
                {i18nService.t('cancel')}
              </button>
              <button
                onClick={handleBatchDelete}
                className="px-4 py-2 text-sm font-medium rounded-lg bg-red-500 hover:bg-red-600 text-white transition-colors"
              >
                {i18nService.t('batchDelete')} ({selectedIds.size})
              </button>
            </div>
        </Modal>
      )}
    </aside>
  );
};

/* ── Simplified agent list for sidebar quick-switch ─── */

// const SidebarAgentList: React.FC<{
//   onShowCowork: () => void;
//   onSessionsLoadingChange: (loading: boolean) => void;
// }> = ({ onShowCowork, onSessionsLoadingChange }) => {
//   const agents = useSelector((state: RootState) => state.agent.agents);
//   const currentAgentId = useSelector((state: RootState) => state.agent.currentAgentId);

//   useEffect(() => {
//     agentService.loadAgents();
//   }, []);

//   const enabledAgents = agents.filter((a) => a.enabled);

//   const handleSwitch = async (agentId: string) => {
//     console.log('[SidebarAgentList] handleSwitch called====', agentId,currentAgentId);
    
//     if (agentId === currentAgentId) return;
//     agentService.switchAgent(agentId);
//     onShowCowork();
//     onSessionsLoadingChange(true);
//     try {
//       await coworkService.loadSessions(agentId);
//     } finally {
//       onSessionsLoadingChange(false);
//     }
//   };

//   return (
//     <div className="px-3 pb-2">
//       <div className="space-y-0.5">
//         {enabledAgents.map((agent) => (
//           <div
//             key={agent.id}
//             className={`group flex items-center gap-2 rounded-lg px-2 py-1.5 text-sm cursor-pointer transition-colors ${
//               currentAgentId === agent.id
//                 ? 'bg-primary/10 text-primary'
//                 : 'text-secondary hover:bg-surface-raised'
//             }`}
//             onClick={() => handleSwitch(agent.id)}
//           >
//             <span className="text-base leading-none">{agent.icon || (agent.id === 'main' ? '🦞' : '🤖')}</span>
//             <span className="truncate flex-1 text-xs font-medium">{agent.name}</span>
//           </div>
//         ))}
//       </div>
//     </div>
//   );
// };

export default Sidebar;
