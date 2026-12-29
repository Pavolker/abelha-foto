import { getMeta, getOwner, getPendingDeletes, listBoxes, setMeta, setOwner, type BoxRecord } from './store.js';
import { synchronize, prepareAnalysisSync, recoverSyncedPhoto, type CloudBox, type CloudPage, type SyncTransport } from './sync-core.js';

export interface Account { id: string; email: string; name: string }
export interface SyncState {
  analysisAvailable: boolean;
  indicatorsAvailable: boolean;
  account: Account | null; available: boolean; status: 'local' | 'syncing' | 'synced' | 'offline' | 'error' | 'unavailable';
  pending: number; message: string;
  reconnectRequired?: boolean;
}
let state: SyncState = { analysisAvailable: false, indicatorsAvailable: false, account: null, available: false, status: 'local', pending: 0, message: 'Entre para ver suas fichas em outros aparelhos.' };
let running: Promise<void> | undefined;
let queued = false;
const subscribers = new Set<(state: SyncState, recordsChanged: boolean) => void>();
const photoRepairs = new Map<string, Promise<void>>();
const photoRepairAttempts = new Map<string, number>();
const sessionChannel = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel('caixa-session') : undefined;
export const getSyncState = () => state;
export function onSyncChange(listener: (state: SyncState, recordsChanged: boolean) => void) {
  subscribers.add(listener);
  return () => subscribers.delete(listener);
}
function emit(recordsChanged = false) { for (const listener of subscribers) listener(state, recordsChanged); }
class AccountChanged extends Error {}
async function api(path: string, init: RequestInit = {}, ownerId?: string, timeout = 30_000): Promise<Response> {
  if (ownerId && getOwner() !== ownerId) throw new AccountChanged('A conta mudou.');
  const headers = new Headers(init.headers);
  if (ownerId) headers.set('X-Client-Id', ownerId);
  const response = await fetch(`/api/${path}`, { ...init, headers, credentials: 'same-origin', cache: 'no-store', signal: AbortSignal.timeout(timeout) });
  if (ownerId && response.status === 401) throw new AccountChanged('Entre novamente para continuar.');
  if (ownerId && response.status === 409) {
    const body = await response.clone().json().catch(() => null) as { code?: string; error?: string } | null;
    if (body?.code === 'NUMBER_CONFLICT') throw new Error(body.error || 'Este número de caixa já está em uso.');
    throw new AccountChanged('Entre novamente para continuar.');
  }
  if (!response.ok) throw new Error('A conexão com a conta não está disponível.');
  return response;
}
const transport = (ownerId: string): SyncTransport => ({
  async upgradeIndicators() {
    if (!state.indicatorsAvailable || await getMeta<number>(`indicatorRubric:${ownerId}`) === 1) return;
    const result = await (await api('boxes/analysis/upgrade', { method: 'POST' }, ownerId)).json() as { queued?: number; rubricVersion?: number };
    if (result.rubricVersion !== 1 || !Number.isInteger(result.queued) || result.queued! < 0) throw new Error('Resposta de indicadores inválida.');
    if (result.queued! < 50) await setMeta(`indicatorRubric:${ownerId}`, 1);
  },
  async upload(record: BoxRecord) {
    const response = await api(`boxes/${record.id}`, { method: 'PUT', headers: { 'Content-Type': 'image/jpeg', 'X-Box-Created-At': record.createdAt, 'X-Box-Number': String(record.number) }, body: record.photo }, ownerId);
    return await response.json() as CloudBox;
  },
  async update(record: BoxRecord) {
    const response = await api(`boxes/${record.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        number: record.number,
        userNote: record.userNote ?? null,
        speciesId: record.speciesId ?? null,
        zoneId: record.zoneId ?? null,
        boxOrigin: record.boxOrigin ?? null,
        boxCreatedDate: record.boxCreatedDate ?? null,
        divisionDate: record.divisionDate ?? null,
        attackDate: record.attackDate ?? null,
        attackType: record.attackType ?? null,
        honeyHarvestDate: record.honeyHarvestDate ?? null,
        honeyQuantity: record.honeyQuantity ?? null,
        moduleCount: record.moduleCount ?? null,
      }),
    }, ownerId);
    return await response.json() as CloudBox;
  },
  async remove(id: string) {
    await api(`boxes/${id}`, { method: 'DELETE' }, ownerId);
  },
  async list(cursor: string) { return await (await api(`boxes?after=${encodeURIComponent(cursor)}`, {}, ownerId)).json() as CloudPage; },
  async photo(id: string) { return (await api(`boxes/${id}/photo`, {}, ownerId)).blob(); },
});
async function readSession(): Promise<Account | null> {
  const response = await api('auth/get-session', {}, undefined, 3000);
  const session: unknown = await response.json();
  if (session === null) return null;
  if (!session || typeof session !== 'object' || !('user' in session) || typeof session.user !== 'object' || !session.user) throw new Error('Sessão inválida.');
  const user = session.user as Record<string, unknown>;
  if (typeof user.id !== 'string' || typeof user.email !== 'string' || typeof user.name !== 'string') throw new Error('Conta inválida.');
  return { id: user.id, email: user.email, name: user.name };
}
export async function initSync() {
  try {
    if (!navigator.onLine) throw new Error('Sem conexão.');
    const config = await (await api('config', {}, undefined, 2000)).json() as { syncAvailable?: boolean; analysisAvailable?: boolean; indicatorRubricVersion?: number };
    if (!config.syncAvailable) throw new Error('Sincronização em preparação.');
    const account = await readSession();
    if (account) await prepareAnalysisSync(account.id);
    state = { ...state, analysisAvailable: Boolean(config.analysisAvailable), indicatorsAvailable: config.indicatorRubricVersion === 1, account, available: true, status: account ? 'syncing' : 'local', message: account ? 'Conectando suas fichas…' : 'Entre para ver suas fichas em outros aparelhos.' };
    await setMeta('lastAccount', account);
    setOwner(account?.id || '');
  } catch {
    const cached = await getMeta<Account>('lastAccount');
    setOwner(cached?.id || '');
    state = { ...state, account: cached || null, available: Boolean(cached), status: cached ? 'offline' : 'unavailable', message: cached ? 'Sem conexão. Suas novas fotos serão enviadas ao reconectar.' : 'A conexão com a conta ainda não foi ativada.' };
  }
  emit();
  void kickSync();
}
export async function kickSync(): Promise<void> {
  if (!state.account || !state.available || state.reconnectRequired) { emit(); return; }
  if (running) { queued = true; return running; }
  const account = state.account;
  running = (async () => {
    do {
      queued = false;
      if (getOwner() !== account.id || document.hidden) return;
      state = { ...state, pending: (await listBoxes(account.id)).filter(record => !record.syncedAt || record.dirty).length + (await getPendingDeletes(account.id)).length };
      if (!navigator.onLine) { state = { ...state, status: 'offline', message: 'Sem conexão. As fotos estão salvas neste aparelho.' }; emit(); return; }
      state = { ...state, status: 'syncing', message: 'Sincronizando suas fichas…' }; emit();
      try {
        await synchronize(account.id, transport(account.id), () => emit(true));
        const pending = (await listBoxes(account.id)).filter(record => !record.syncedAt || record.dirty).length + (await getPendingDeletes(account.id)).length;
        state = { ...state, status: pending ? 'syncing' : 'synced', pending, message: pending ? 'Enviando novas fotos…' : 'Suas fichas estão sincronizadas.' };
        queued ||= pending > 0;
        emit(true);
      } catch (error) {
        state = { ...state, status: 'error', message: error instanceof AccountChanged ? 'Sua sessão mudou. Entre novamente na conta.' : 'Envio pendente. Suas fotos continuam salvas no aparelho.' };
        emit();
        if (error instanceof AccountChanged) {
          // Stop here. Never continue sending a cached user's photos with
          // another user's browser session, even across open tabs.
          state = { ...state, reconnectRequired: true };
          emit();
        }
        queued = false;
      }
    } while (queued);
  })().catch(() => { state = { ...state, status: 'error', message: 'Não foi possível sincronizar agora. As fichas locais foram mantidas.' }; emit(); }).finally(() => { running = undefined; });
  return running;
}
export async function signInGoogle() {
  const response = await api('auth/sign-in/social', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ provider: 'google', callbackURL: window.location.origin + '/' }) });
  const result = await response.json() as { url?: string };
  if (!result.url || new URL(result.url).origin !== 'https://accounts.google.com') throw new Error('Não foi possível iniciar o acesso com Google.');
  window.location.assign(result.url);
}
export async function signOut() {
  await running;
  await api('auth/sign-out', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
  await setMeta('lastAccount', null);
  setOwner('');
  state = { ...state, account: null, status: 'local', pending: 0, message: 'Você saiu da conta. As fichas dela não aparecem neste acesso.' };
  sessionChannel?.postMessage('changed');
  emit(true);
}
export interface MeliponaryDiagnosis {
  generatedAt: string;
  model: string;
  totalBoxes: number;
  overallStatus: 'saudavel' | 'atencao' | 'critico';
  executiveSummary: string;
  strengths: string[];
  risksAndAlerts: string[];
  priorityActions: { priority: 'alta' | 'media' | 'baixa'; action: string; target: string }[];
  zoneInsights: { zone: string; summary: string }[];
  limitations: string[];
}
export async function getCachedDiagnosis(ownerId = getOwner()): Promise<MeliponaryDiagnosis | null> {
  return (await getMeta<MeliponaryDiagnosis>(`diagnosis:${ownerId}`)) || null;
}
export async function requestMeliponaryDiagnosis(): Promise<MeliponaryDiagnosis> {
  const ownerId = state.account?.id;
  if (!ownerId || !state.analysisAvailable) throw new Error('Conecte sua conta para gerar o diagnóstico.');
  await kickSync();
  const response = await api('meliponary/diagnosis', { method: 'POST' }, ownerId, 90_000);
  const diagnosis = await response.json() as MeliponaryDiagnosis;
  await setMeta(`diagnosis:${ownerId}`, diagnosis);
  return diagnosis;
}
export async function retryPhotoAnalysis(id: string) {
  const ownerId = state.account?.id;
  if (!ownerId || !state.analysisAvailable) throw new Error('Conecte sua conta para analisar.');
  await api(`boxes/${encodeURIComponent(id)}/analysis/retry`, { method: 'POST' }, ownerId);
  await kickSync();
}
export async function recoverPhoto(id: string) {
  const ownerId = state.account?.id;
  if (!ownerId || ownerId !== getOwner() || !navigator.onLine || state.reconnectRequired) throw new Error('Conecte sua conta para recuperar a foto.');
  const key = `${ownerId}:${id}`;
  const existing = photoRepairs.get(key);
  if (existing) return existing;
  const attempts = photoRepairAttempts.get(key) || 0;
  if (attempts >= 2) throw new Error('Reabra o aplicativo para tentar recuperar a foto novamente.');
  photoRepairAttempts.set(key, attempts + 1);
  const repair = recoverSyncedPhoto(ownerId, id, transport(ownerId)).then(() => {
    if (ownerId === getOwner()) emit(true);
  }).finally(() => photoRepairs.delete(key));
  photoRepairs.set(key, repair);
  return repair;
}
sessionChannel?.addEventListener('message', () => {
  state = { ...state, reconnectRequired: true, status: 'error', message: 'A sessão mudou em outra aba. Conecte sua conta novamente.' };
  emit();
});
window.addEventListener('online', () => void kickSync());
window.addEventListener('focus', () => void kickSync());
document.addEventListener('visibilitychange', () => { if (!document.hidden) void kickSync(); });
window.setInterval(() => { if (!document.hidden) void kickSync(); }, 20_000);
