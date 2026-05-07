import React, { useEffect, useMemo, useState } from 'react';
import { XMarkIcon } from '@heroicons/react/24/outline';
import { AUTH_LOGIN_SUCCESS_EVENT, bridge } from '../../../../sdk/bridge';
import Modal from './common/Modal';
import { openxService } from '@/services/openx.ts';
import { openclawTransport } from '@/services/gateway/openclawTransport';
import { ensureYxApiKeyOnStartup } from '@/services/yxkey';

interface AuthDialogProps {
  isOpen: boolean;
  onClose: () => void;
  onLoginSuccess?: () => void | Promise<void>;
  required?: boolean;
}

const buildAuthIframeUrl = (): string => {
  const envUrl = import.meta.env.VITE_AUTH_IFRAME_URL?.trim();
  const baseUrl = envUrl || 'http://127.0.0.1:99/account/login';

  try {
    const url = new URL(baseUrl);
    url.searchParams.set('embedded', '1');
    return url.toString();
  } catch {
    const separator = baseUrl.includes('?') ? '&' : '?';
    return `${baseUrl}${separator}embedded=1`;
  }
};

const trySetRuntimeYxToken = async (): Promise<void> => {
  await openxService.ready()
  const jwt = openxService.getJwt();

  const token = typeof jwt === 'string' ? jwt.trim() : '';
  const lid = openxService.getLid();
  console.log('lid',lid);
  console.log('token',token);
  if (!token) return;

  try {
    const lidRes = await openclawTransport.request('env.set', {
      key: 'CNKI_LID_TOKEN',
      value: lid ?? '',
      mode: 'runtime',
      overwrite: true,
    });
    const jwtRes = await openclawTransport.request('env.set', {
      key: 'CNKI_JWT_TOKEN',
      value: token,
      mode: 'runtime',
      overwrite: true,
    });
    console.log('[AuthDialog] set YX_TOKEN via gateway:', lidRes,jwtRes);
  } catch (err) {
    // Optional best-effort integration; do not block login flow.
    console.warn('[AuthDialog] Failed to set YX_TOKEN via gateway:', err);
  }
};

const AuthDialog: React.FC<AuthDialogProps> = ({ isOpen, onClose, onLoginSuccess, required = false }) => {
  const [isIframeLoaded, setIsIframeLoaded] = useState(false);
  const iframeUrl = useMemo(() => buildAuthIframeUrl(), []);

  useEffect(() => {
    if (!isOpen) {
      setIsIframeLoaded(false);
      return;
    }

    const handleLoginSuccess = async (params:any) => {
      openxService.login(params.LID)
      await onLoginSuccess?.();
      const userProfile = await openxService.getUserProfile();
      const userId = userProfile?.user?.userId;
      void ensureYxApiKeyOnStartup(userId);
      await trySetRuntimeYxToken();
      
      onClose();
    };

    bridge.$on(AUTH_LOGIN_SUCCESS_EVENT, handleLoginSuccess);
    return () => bridge.$off(AUTH_LOGIN_SUCCESS_EVENT, handleLoginSuccess);
  }, [isOpen, onClose, onLoginSuccess]);

  if (!isOpen) return null;

  const handleClose = () => {
    if (required) {
      return;
    }
    onClose();
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={handleClose}
      overlayClassName="fixed inset-0 z-50 flex items-center justify-center bg-black/30 backdrop-blur-sm p-4"
      className="relative flex h-[536px] w-full max-w-[820px] overflow-hidden rounded-2xl bg-white shadow-[0_10px_40px_rgba(0,0,0,0.08)]"
    >
      <div className="relative flex min-w-0 flex-1 flex-col bg-white">
        <div className="flex items-center justify-between border-b border-gray-100 px-6 py-5">
          <div>
            <h3 className="text-lg font-semibold text-gray-900">账号登录</h3>
          </div>
          {!required && (
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg p-1.5 text-gray-400 transition hover:bg-gray-100 hover:text-gray-700"
            >
              <XMarkIcon className="h-5 w-5" />
            </button>
          )}
        </div>

        <div className="relative flex-1 bg-white">
          {!isIframeLoaded && (
            <div className="absolute inset-4 z-10 flex items-center justify-center rounded-xl bg-white">
              <div className="flex flex-col items-center gap-3 text-gray-500">
                <div className="h-10 w-10 animate-spin rounded-full border-2 border-gray-200 border-t-blue-500" />
                <span className="text-sm">正在加载登录页...</span>
              </div>
            </div>
          )}

          <iframe
            title="登录授权"
            src={iframeUrl}
            onLoad={() => setIsIframeLoaded(true)}
            className={`h-full w-full rounded-xl bg-white transition-opacity ${
              isIframeLoaded ? 'opacity-100' : 'opacity-0'
            }`}
          />
        </div>
      </div>
    </Modal>
  );
};

export default AuthDialog;
