import { openxService } from './openx';
import { openclawTransport } from './gateway/openclawTransport';

export async function ensureYxApiKeyOnStartup(userId: string | undefined): Promise<void> {
  if (!userId) {
    console.info('[App] yxkey: skipped (missing userId)');
    return;
  }

  try {
    const statusRes = await openclawTransport.request('yxkey.status', { user_id: userId });
    const ok = Boolean((statusRes as any)?.ok);
    const exists = Boolean((statusRes as any)?.exists);

    // exists=true: do nothing
    // exists=false: apply api key once on startup
    if (!ok || exists) {
      console.info('[App] yxkey: status skip apply', { ok, exists });
      return;
    }

    const applyRes = await openxService.postAction('/proxy-yxkey/apikey/apply', {
      platformSign: 'yanxue',
      rightCode: 'GLOBAL_AI_HELPER',
    });

    const applySuccess = Boolean((applyRes as any)?.Success);
    const applyCode = (applyRes as any)?.Code;
    const applyMessage = (applyRes as any)?.Message;
    const apiKey = (applyRes as any)?.Content;

    // Success format:
    // { Content: "<apiKey>", Code: 200, Success: true, Message: "SUCCESS" }
    if (!(applySuccess && applyCode === 200 && typeof apiKey === 'string' && apiKey.trim())) {
      console.warn('[App] yxkey: apikey/apply failed, skip yxkey.set', { applySuccess, applyCode, applyMessage });
      return;
    }

    await openclawTransport.request('yxkey.set', { user_id: userId, api_key: apiKey.trim() });
    console.info('[App] yxkey: set success');
  } catch (err) {
    console.warn('[App] yxkey: status/apply/set failed (non-blocking):', err);
  }
}

