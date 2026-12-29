import { addRecords, deleteRecord, listBoxes, claimGuestRecords, getOwner, updateRecord, type BoxRecord, type NewRecord } from './store.js';
import { getSyncState, initSync, kickSync, onSyncChange, signInGoogle, signOut, retryPhotoAnalysis, recoverPhoto, getCachedDiagnosis, requestMeliponaryDiagnosis, type SyncState, type MeliponaryDiagnosis } from './sync.js';
import { analysisLabels, isAnalysisResult, visibleObservation } from './analysis.js';
import { indicatorLabels, indicatorCaption, visibleIndicator } from './indicators.js';
import { BEE_SPECIES, findSpecies, type BeeSpecies } from './species.js';
import { TERRITORY_MAP_IMAGE, TERRITORY_ZONES, findZone } from './zones.js';
import { buildMeliponarySummary } from './meliponary-report.js';

function element<T extends HTMLElement = HTMLElement>(id: string): T {
  const found = document.getElementById(id);
  if (!found) throw new Error(`Elemento ausente: ${id}`);
  return found as T;
}
const video = element<HTMLVideoElement>('video');
const shutter = element<HTMLButtonElement>('shutter');
const photoInput = element<HTMLInputElement>('photo-input');
const backupInput = element<HTMLInputElement>('backup-input');
const frame = element('camera-frame');
const detailDialog = element<HTMLDialogElement>('detail-dialog');
const speciesDialog = element<HTMLDialogElement>('species-dialog');
const zoneMapDialog = element<HTMLDialogElement>('zone-map-dialog');
const backupDialog = element<HTMLDialogElement>('backup-dialog');
const accountDialog = element<HTMLDialogElement>('account-dialog');
const channel = 'BroadcastChannel' in window ? new BroadcastChannel('caixa-records') : undefined;
let records: BoxRecord[] = [];
let stream: MediaStream | undefined;
let wantsCamera = false;
let opening = false;
let busy = false;
let databaseReady = false;
let currentView: 'camera' | 'gallery' | 'species' | 'diagnosis' = 'gallery';
let pending: NewRecord | undefined;
let pendingOwner = '';
let accountBusy = false;
let diagnosisBusy = false;
let detailURL: string | undefined;
let detailId: string | undefined;
let analysisBusy = false;
let activeZoneFilter = '';
let renderURLs: string[] = [];
let exportURL: string | undefined;
const dateFormat = new Intl.DateTimeFormat('pt-BR', { day: '2-digit', month: 'short', year: 'numeric' });
const timeFormat = new Intl.DateTimeFormat('pt-BR', { hour: '2-digit', minute: '2-digit' });
const name = (number: number) => `Caixa ${String(number).padStart(3, '0')}`;
const countLabel = (count: number) => `${count} ${count === 1 ? 'caixa cadastrada' : 'caixas cadastradas'}`;
function icon(id: string): SVGElement {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  const use = document.createElementNS('http://www.w3.org/2000/svg', 'use');
  use.setAttribute('href', `#${id}`);
  svg.setAttribute('aria-hidden', 'true');
  svg.append(use);
  return svg;
}
function message(text: string, type = '') {
  const target = element('capture-message');
  target.textContent = text;
  target.className = `capture-message ${type}`;
}
function controls() {
  shutter.disabled = busy || !stream || video.readyState < 2 || !databaseReady || Boolean(pending);
  element<HTMLButtonElement>('file-open').disabled = busy || !databaseReady || Boolean(pending);
  element<HTMLButtonElement>('camera-open').disabled = busy || opening || !databaseReady;
  element<HTMLButtonElement>('retry-save').disabled = busy;
  element<HTMLButtonElement>('discard-photo').disabled = busy;
  element('save-recovery').hidden = !pending;
  for (const id of ['account-open', 'account-inline']) element<HTMLButtonElement>(id).disabled = busy || Boolean(pending) || accountBusy || !databaseReady;
  element<HTMLButtonElement>('google-signin').disabled = busy || Boolean(pending) || accountBusy || !getSyncState().available;
  element<HTMLButtonElement>('signout').disabled = accountBusy || busy || Boolean(pending) || Boolean(getSyncState().reconnectRequired);
  element<HTMLButtonElement>('claim-guest').disabled = accountBusy;
  frame.setAttribute('aria-busy', String(busy));
}
function imageURL(photo: Blob): string {
  const url = URL.createObjectURL(photo);
  renderURLs.push(url);
  return url;
}
function watchPhoto(image: HTMLImageElement, record: BoxRecord) {
  image.onerror = () => {
    if (!image.isConnected || !record.syncedAt || !record.ownerId || record.ownerId !== getOwner()) return;
    void recoverPhoto(record.id).catch(() => {
      image.alt = `Foto da ${name(record.number)} indisponível neste aparelho. Reabra com internet para recuperar.`;
    });
  };
}
function render() {
  for (const url of renderURLs) URL.revokeObjectURL(url);
  renderURLs = [];
  element('total').textContent = String(records.length);
  element('next-name').textContent = name((records[0]?.number || 0) + 1);
  const visibleRecords = activeZoneFilter ? records.filter(record => record.zoneId === activeZoneFilter) : records;
  const activeZone = findZone(activeZoneFilter);
  element('gallery-summary').textContent = records.length
    ? activeZone
      ? `${visibleRecords.length} de ${countLabel(records.length)} na ${activeZone.name} · toque na foto para abrir a ficha.`
      : `${countLabel(records.length)} · toque na foto para abrir a ficha.`
    : 'Nenhuma caixa cadastrada ainda.';
  element('backup-count').textContent = `${countLabel(records.length)} neste dispositivo`;
  element<HTMLButtonElement>('export').disabled = records.length === 0 || !databaseReady;
  element('gallery-empty').hidden = records.length > 0;
  const gallery = element('gallery');
  gallery.replaceChildren();
  for (const record of visibleRecords) {
    const button = document.createElement('button');
    button.className = 'box-card';
    button.setAttribute('aria-label', `Abrir ficha da ${name(record.number)}`);
    const img = document.createElement('img');
    watchPhoto(img, record);
    img.src = imageURL(record.photo);
    img.alt = `Foto da ${name(record.number)}`;
    img.loading = gallery.children.length < 8 ? 'eager' : 'lazy';
    const info = document.createElement('div');
    info.className = 'card-info';
    const text = document.createElement('div');
    const title = document.createElement('strong');
    title.textContent = name(record.number);
    const date = document.createElement('time');
    date.dateTime = record.createdAt;
    date.textContent = dateFormat.format(new Date(record.createdAt));
    const analysisBadge = document.createElement('span');
    analysisBadge.className = 'analysis-badge';
    analysisBadge.textContent = record.analysisStatus === 'completed' ? 'Ficha preenchida por foto' : record.analysisStatus === 'processing' ? 'Analisando foto…' : record.analysisStatus === 'failed' ? 'Análise pendente' : 'Dados visuais pendentes';
    text.append(title, date);
    const zone = findZone(record.zoneId);
    if (zone) {
      const zn = document.createElement('span');
      zn.className = 'card-zone';
      zn.textContent = zone.name;
      text.append(zn);
    }
    const species = findSpecies(record.speciesId);
    if (species) {
      const sp = document.createElement('span');
      sp.className = 'card-species';
      sp.textContent = `${species.commonName} · ${species.scientificName}`;
      text.append(sp);
    }
    if (record.userNote) {
      const note = document.createElement('span');
      note.className = 'card-note';
      note.textContent = record.userNote;
      text.append(note);
    }
    text.append(analysisBadge);
    info.append(text, icon('arrow'));
    button.append(img, info);
    button.addEventListener('click', () => openDetail(record));
    gallery.append(button);
  }
  const last = records[0];
  if (last) {
    const button = document.createElement('button');
    button.id = 'last-card';
    button.className = 'last-card';
    button.setAttribute('aria-label', `Abrir última ficha, ${name(last.number)}`);
    const img = document.createElement('img');
    watchPhoto(img, last);
    img.src = imageURL(last.photo);
    img.alt = `Foto da ${name(last.number)}`;
    const meta = document.createElement('div');
    meta.className = 'last-meta';
    const saved = document.createElement('span');
    saved.className = 'saved';
    saved.append(icon('check'), last.syncedAt ? 'SINCRONIZADA' : 'SALVA NO APARELHO');
    const title = document.createElement('strong');
    title.textContent = name(last.number);
    const date = document.createElement('p');
    date.textContent = `${dateFormat.format(new Date(last.createdAt))} · ${timeFormat.format(new Date(last.createdAt))}`;
    const link = document.createElement('span');
    link.className = 'open-card';
    link.append('Ver ficha', icon('arrow'));
    meta.append(saved, title, date, link);
    button.append(img, meta);
    button.addEventListener('click', () => openDetail(last));
    element('last-card').replaceWith(button);
  } else {
    const empty = document.createElement('div');
    empty.id = 'last-card';
    empty.className = 'last-card empty';
    const outline = document.createElement('div');
    outline.className = 'empty-outline'; outline.append(icon('box'));
    const title = document.createElement('h3'); title.textContent = 'O primeiro registro é só uma foto.';
    const text = document.createElement('p'); text.textContent = 'A foto e o número da caixa vão aparecer aqui.';
    empty.append(outline, title, text);
    element('last-card').replaceWith(empty);
  }
}
async function refresh() {
  records = await listBoxes();
  render();
  void getCachedDiagnosis().then(renderHomeDiagnosis);
  if (currentView === 'diagnosis') void renderDiagnosis();
  if (detailDialog.open && detailId) {
    const current = records.find(record => record.id === detailId);
    if (current) { setDetailPhoto(current); renderAnalysis(current); }
    else detailDialog.close();
  }
}
function view(next: 'camera' | 'gallery' | 'species' | 'diagnosis') {
  currentView = next;
  element('capture-view').hidden = next !== 'camera';
  element('gallery-view').hidden = next !== 'gallery';
  element('species-view').hidden = next !== 'species';
  element('diagnosis-view').hidden = next !== 'diagnosis';
  for (const key of ['camera', 'gallery', 'species', 'diagnosis'] as const) {
    element(`tab-${key}`).classList.toggle('active', key === next);
    element(`tab-${key}`).setAttribute('aria-pressed', String(key === next));
  }
  if (next !== 'camera') stopCamera();
  if (next === 'diagnosis') void renderDiagnosis();
}
function stopCamera() {
  wantsCamera = false;
  stream?.getTracks().forEach(track => track.stop());
  stream = undefined;
  video.pause();
  video.srcObject = null;
  video.hidden = true;
  element('camera-welcome').hidden = false;
  element('live-hint').hidden = true;
  element('camera-stop').hidden = true;
  element('camera-status').replaceChildren(document.createElement('i'), 'Câmera desligada');
  frame.classList.remove('live');
  controls();
}
async function startCamera() {
  if (opening || stream || !databaseReady) return;
  if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) {
    message('A câmera precisa de HTTPS ou localhost. Você também pode tocar em “Usar foto”.', 'error');
    return;
  }
  wantsCamera = true;
  opening = true;
  controls();
  message('Permita o acesso à câmera para começar.');
  try {
    const source = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1440 } }, audio: false });
    if (!wantsCamera || currentView !== 'camera' || document.hidden) { source.getTracks().forEach(track => track.stop()); return; }
    stream = source;
    video.srcObject = source;
    video.hidden = false;
    await video.play();
    if (!wantsCamera || !stream) return;
    element('camera-welcome').hidden = true;
    element('live-hint').hidden = false;
    element('camera-stop').hidden = false;
    element('camera-status').replaceChildren(document.createElement('i'), 'Câmera pronta');
    frame.classList.add('live');
    source.getVideoTracks()[0].addEventListener('ended', () => {
      if (stream === source) { stopCamera(); message('A câmera foi interrompida. Toque em “Abrir câmera” para continuar.'); }
    });
    message('Toque no botão redondo. A ficha será salva automaticamente.');
  } catch (error) {
    stopCamera();
    const reason = error instanceof DOMException ? error.name : '';
    message(reason === 'NotAllowedError' ? 'Acesso à câmera não permitido. Libere a câmera no navegador ou toque em “Usar foto”.' : reason === 'NotFoundError' ? 'Nenhuma câmera encontrada. Toque em “Usar foto” para cadastrar uma imagem.' : 'Não foi possível abrir a câmera. Feche outros apps que a utilizam ou toque em “Usar foto”.', 'error');
  } finally { opening = false; controls(); }
}
function canvasPhoto(source: CanvasImageSource, width: number, height: number): Promise<{ photo: Blob; width: number; height: number }> {
  if (!width || !height || width * height > 100_000_000) return Promise.reject(new Error('Imagem muito grande ou inválida. Escolha uma foto menor.'));
  const ratio = Math.min(1, 1600 / Math.max(width, height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(width * ratio));
  canvas.height = Math.max(1, Math.round(height * ratio));
  const context = canvas.getContext('2d');
  if (!context) return Promise.reject(new Error('Este navegador não conseguiu processar a foto.'));
  context.fillStyle = '#fff';
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.drawImage(source, 0, 0, canvas.width, canvas.height);
  return new Promise((resolve, reject) => canvas.toBlob(photo => {
    if (!photo) reject(new Error('Não foi possível processar a foto. Tente novamente.'));
    else resolve({ photo, width: canvas.width, height: canvas.height });
  }, 'image/jpeg', 0.84));
}
async function photoFromFile(file: Blob) {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    return await canvasPhoto(img, img.naturalWidth, img.naturalHeight);
  } finally { URL.revokeObjectURL(url); }
}
async function persistPending() {
  if (!pending) return;
  try {
    const [saved] = await addRecords([pending], pendingOwner);
    pending = undefined;
    // Success is announced only after the IndexedDB transaction has committed.
    if (saved && pendingOwner === getOwner()) records.unshift(saved);
    render();
  void getCachedDiagnosis().then(renderHomeDiagnosis);
  if (currentView === 'diagnosis') void renderDiagnosis();
    message(`${name(saved?.number || records[0].number)} criada. Pode fotografar a próxima.`, 'success');
    channel?.postMessage('updated');
    if (navigator.storage?.persist) void navigator.storage.persist().catch(() => false);
    void kickSync();
  } catch (error) {
    message(error instanceof DOMException && error.name === 'QuotaExceededError' ? 'Sem espaço para salvar. A foto está aguardando: libere espaço e tente salvar novamente.' : 'A ficha não foi salva. Sua foto está aguardando; toque em “Tentar salvar novamente”.', 'error');
  }
}
async function capture(source?: File) {
  if (busy || pending || !databaseReady) return;
  if (!source && (!stream || video.readyState < 2)) return;
  busy = true;
  pendingOwner = getOwner();
  controls();
  message('Criando sua ficha…');
  try {
    if (source && source.size > 30 * 1024 * 1024) throw new Error('Escolha uma foto de até 30 MB.');
    if (source && !source.type.startsWith('image/')) throw new Error('Escolha um arquivo de imagem.');
    const photo = source ? await photoFromFile(source) : await canvasPhoto(video, video.videoWidth, video.videoHeight);
    pending = { id: crypto.randomUUID(), createdAt: new Date().toISOString(), ...photo };
    element('flash').classList.remove('firing');
    void element('flash').offsetWidth;
    element('flash').classList.add('firing');
    await persistPending();
  } catch (error) {
    message(error instanceof Error ? error.message : 'Não foi possível ler a foto. Use uma imagem JPG, PNG ou WebP.', 'error');
  } finally { busy = false; controls(); }
}
function setDetailPhoto(record: BoxRecord) {
  if (detailURL) URL.revokeObjectURL(detailURL);
  detailURL = URL.createObjectURL(record.photo);
  watchPhoto(element<HTMLImageElement>('detail-photo'), record);
  element<HTMLImageElement>('detail-photo').src = detailURL;
  element<HTMLImageElement>('detail-photo').alt = `Foto cadastrada para ${name(record.number)}`;
  const download = element<HTMLAnchorElement>('photo-download');
  download.href = detailURL;
  download.download = `caixa-${String(record.number).padStart(3, '0')}.jpg`;
}
function openDetail(record: BoxRecord) {
  detailId = record.id;
  setDetailPhoto(record);
  element('detail-title').textContent = name(record.number);
  element('detail-date').textContent = `Cadastrada em ${dateFormat.format(new Date(record.createdAt))}, às ${timeFormat.format(new Date(record.createdAt))}.`;
  element('detail-storage').textContent = record.syncedAt ? 'Neste aparelho e na sua conta' : 'Salva neste aparelho';
  element<HTMLInputElement>('edit-number').value = String(record.number);
  element<HTMLInputElement>('edit-module-count').value = record.moduleCount != null ? String(record.moduleCount) : '';
  element<HTMLSelectElement>('edit-zone').value = record.zoneId || '';
  element<HTMLSelectElement>('edit-species').value = record.speciesId || '';
  element('open-box-species').hidden = !findSpecies(record.speciesId);
  element<HTMLInputElement>('edit-origin').value = record.boxOrigin || '';
  element<HTMLInputElement>('edit-box-created-date').value = record.boxCreatedDate || '';
  element<HTMLInputElement>('edit-division-date').value = record.divisionDate || '';
  element<HTMLInputElement>('edit-attack-date').value = record.attackDate || '';
  element<HTMLInputElement>('edit-attack-type').value = record.attackType || '';
  element<HTMLInputElement>('edit-honey-date').value = record.honeyHarvestDate || '';
  element<HTMLInputElement>('edit-honey-quantity').value = record.honeyQuantity || '';
  element<HTMLTextAreaElement>('edit-note').value = record.userNote || '';
  element('edit-status').textContent = '';
  element('delete-open').hidden = false;
  element('delete-confirm').hidden = true;
  renderAnalysis(record);
  detailDialog.showModal();
}
function renderAnalysis(record: BoxRecord) {
  const result = record.analysis && isAnalysisResult(record.analysis) ? record.analysis : null;
  let status = 'Entre na sua conta para preencher esta ficha pela foto.';
  if (record.ownerId) {
    status = !record.syncedAt ? 'A foto será analisada depois da sincronização.'
      : !getSyncState().analysisAvailable && !result ? 'A análise de fotos está em preparação.'
      : record.analysisStatus === 'processing' ? 'Analisando a foto. Você pode continuar fotografando.'
      : record.analysisStatus === 'completed' && result ? 'Sugestões geradas a partir da foto. Confira os dados antes de usá-los.'
      : record.analysisStatus === 'failed' ? record.analysisError === 'billing' ? 'A análise aguarda a liberação de saldo da API. Sua foto está salva.' : 'Não foi possível concluir a análise. Sua foto está salva; você pode tentar novamente.'
      : 'Foto na fila de análise. A ficha será preenchida automaticamente.';
  }
  element('analysis-status').textContent = status;
  element('analysis-summary').textContent = result?.summary || '';
  element('analysis-summary').hidden = !result;
  element('analysis-meta').textContent = result ? `Gerada em ${dateFormat.format(new Date(result.analyzedAt))} · Qualidade da foto: ${result.photoQuality}.` : '';
  const ratings = element('indicator-grid'); ratings.replaceChildren();
  element('indicator-pending').hidden = Boolean(result?.indicators);
  for (const key of Object.keys(indicatorLabels) as (keyof typeof indicatorLabels)[]) {
    const source = result?.indicators?.[key];
    if (!source || !result) continue;
    const rating = visibleIndicator(key, source, result.fields);
    const card = document.createElement('article'); card.className = 'indicator-card';
    const title = document.createElement('h4'); title.textContent = indicatorLabels[key];
    const badge = document.createElement('span'); badge.className = `indicator-score ${rating.status === 'assessed' ? `score-${rating.score}` : 'score-unknown'}`;
    badge.textContent = indicatorCaption(rating);
    const evidence = document.createElement('p'); evidence.textContent = rating.evidence;
    card.append(title, badge, evidence);
    if (rating.limitation) { const limit = document.createElement('small'); limit.textContent = rating.limitation; card.append(limit); }
    ratings.append(card);
  }
  const fields = element('analysis-fields');
  fields.replaceChildren();
  for (const key of Object.keys(analysisLabels) as (keyof typeof analysisLabels)[]) {
    const row = document.createElement('div');
    const label = document.createElement('dt'); label.textContent = analysisLabels[key];
    const value = document.createElement('dd');
    const field = visibleObservation(key, result?.fields[key]);
    const text = document.createElement('span'); text.textContent = field?.value || 'Não identificado';
    value.append(text);
    if (field) {
      const confidence = document.createElement('small'); confidence.className = 'analysis-confidence';
      confidence.textContent = `Confiança ${field.confidence === 'alta' ? 'alta' : 'média'} · ${field.evidence}`;
      value.append(confidence);
    }
    row.append(label, value); fields.append(row);
  }
  const notes = element('analysis-notes'); notes.replaceChildren();
  for (const note of result?.notes || []) { const item = document.createElement('li'); item.textContent = note; notes.append(item); }
  const retry = element<HTMLButtonElement>('analysis-retry');
  retry.hidden = record.analysisStatus !== 'failed' || !getSyncState().analysisAvailable || !getSyncState().account;
  retry.disabled = analysisBusy || !navigator.onLine;
}
function openSpecies(species: BeeSpecies) {
  const photo = element<HTMLImageElement>('species-photo');
  photo.src = species.sheetImage;
  photo.alt = `Ficha catalográfica de ${species.commonName} (${species.scientificName})`;
  element('species-title').textContent = species.commonName;
  element('species-scientific').textContent = `${species.scientificName} ${species.author}`;
  element('species-aliases').textContent = species.aliases.join(', ');
  element('species-size').textContent = species.approxSizeMm;
  element('species-flight').textContent = species.flightDistance;
  element('species-nesting').textContent = species.nestingHabit;
  element('species-nest').textContent = species.nest;
  element('species-colony').textContent = species.colony;
  element('species-aspects').textContent = species.generalAspects;
  element<HTMLAnchorElement>('species-source').href = species.sourceUrl;
  speciesDialog.showModal();
}
function renderBarList(containerId: string, rows: { label: string; valueText: string; ratio: number }[], emptyText: string) {
  const container = element(containerId);
  container.replaceChildren();
  if (!rows.length) {
    const empty = document.createElement('p');
    empty.className = 'small';
    empty.textContent = emptyText;
    container.append(empty);
    return;
  }
  for (const row of rows) {
    const item = document.createElement('div');
    item.className = 'diag-bar-row';
    const head = document.createElement('div');
    head.className = 'diag-bar-head';
    const label = document.createElement('span');
    label.textContent = row.label;
    const val = document.createElement('strong');
    val.textContent = row.valueText;
    head.append(label, val);
    const track = document.createElement('div');
    track.className = 'diag-bar-track';
    const fill = document.createElement('div');
    fill.className = 'diag-bar-fill';
    fill.style.width = `${Math.max(0, Math.min(100, Math.round(row.ratio * 100)))}%`;
    track.append(fill);
    item.append(head, track);
    container.append(item);
  }
}
function renderDiagnosisLists(
  diagnosis: MeliponaryDiagnosis,
  ids: { badge: string; meta: string; exec: string; strengths: string; risks: string },
) {
  const badge = element(ids.badge);
  const statusMap = {
    saudavel: { text: 'Estado geral: Saudável', cls: 'score-3' },
    atencao: { text: 'Estado geral: Atenção', cls: 'score-2' },
    critico: { text: 'Estado geral: Crítico', cls: 'score-1' },
  }[diagnosis.overallStatus];
  badge.hidden = false;
  badge.textContent = statusMap.text;
  badge.className = `indicator-score ${statusMap.cls}`;
  element(ids.meta).textContent = `Gerado em ${dateFormat.format(new Date(diagnosis.generatedAt))} · ${diagnosis.totalBoxes} caixas avaliadas (${diagnosis.model}).`;
  element(ids.exec).textContent = diagnosis.executiveSummary;
  const fillList = (id: string, items: string[]) => {
    const ul = element(id);
    ul.replaceChildren();
    for (const text of items) { const li = document.createElement('li'); li.textContent = text; ul.append(li); }
  };
  fillList(ids.strengths, diagnosis.strengths);
  fillList(ids.risks, diagnosis.risksAndAlerts);
}
function renderHomeDiagnosis(diagnosis: MeliponaryDiagnosis | null) {
  const syncState = getSyncState();
  const btn = element<HTMLButtonElement>('home-run-diagnosis');
  btn.disabled = diagnosisBusy || !records.length || !syncState.account || !syncState.analysisAvailable || !navigator.onLine;
  btn.textContent = diagnosis ? 'Atualizar parecer' : 'Gerar parecer do especialista';
  if (!diagnosis) {
    element('home-diagnosis-badge').hidden = true;
    element('home-diagnosis-cols').hidden = true;
    element('home-diagnosis-meta').textContent = '';
    element('home-diagnosis-exec').textContent = !records.length
      ? 'Cadastre as caixas do meliponário para gerar uma avaliação sintética do especialista.'
      : !syncState.account
        ? 'Entre na sua conta Google para gerar o parecer sintético do especialista com base em todas as fichas.'
        : 'Nenhum parecer gerado ainda. Toque em “Gerar parecer do especialista” para avaliar todo o meliponário.';
    return;
  }
  element('home-diagnosis-cols').hidden = false;
  renderDiagnosisLists(diagnosis, {
    badge: 'home-diagnosis-badge',
    meta: 'home-diagnosis-meta',
    exec: 'home-diagnosis-exec',
    strengths: 'home-strengths',
    risks: 'home-risks',
  });
}
function renderAiDiagnosis(diagnosis: MeliponaryDiagnosis | null) {
  const card = element('ai-diagnosis-card');
  if (!diagnosis) { card.hidden = true; return; }
  card.hidden = false;
  renderDiagnosisLists(diagnosis, {
    badge: 'ai-diagnosis-badge',
    meta: 'ai-diagnosis-meta',
    exec: 'ai-diagnosis-exec',
    strengths: 'ai-strengths',
    risks: 'ai-risks',
  });
  const actions = element('ai-actions');
  actions.replaceChildren();
  for (const item of diagnosis.priorityActions) {
    const li = document.createElement('li');
    const tag = document.createElement('strong');
    tag.textContent = `[${item.priority.toUpperCase()}] ${item.target}: `;
    li.append(tag, item.action);
    actions.append(li);
  }
  const zones = element('ai-zones');
  zones.replaceChildren();
  for (const z of diagnosis.zoneInsights) {
    const box = document.createElement('div');
    box.className = 'ai-zone-item';
    const title = document.createElement('strong');
    title.textContent = `${z.zone}: `;
    box.append(title, z.summary);
    zones.append(box);
  }
  element('ai-limitations').textContent = diagnosis.limitations.join(' · ') || 'Avaliação baseada nas fotos externas e registros de manejo.';
}
async function renderDiagnosis() {
  const summary = buildMeliponarySummary(records);
  const syncState = getSyncState();
  const runBtn = element<HTMLButtonElement>('run-diagnosis');
  runBtn.disabled = diagnosisBusy || !records.length || !syncState.account || !syncState.analysisAvailable || !navigator.onLine;
  element('diagnosis-status').textContent = !records.length
    ? 'Cadastre caixas para gerar o diagnóstico do meliponário.'
    : !syncState.account
      ? 'Os indicadores abaixo são calculados localmente. Entre na sua conta Google para gerar o parecer completo com especialista (Gemini).'
      : !syncState.analysisAvailable
        ? 'Os indicadores abaixo são calculados localmente. O parecer inteligente está em preparação.'
        : 'Painel atualizado com os dados locais. Toque no botão acima para gerar um novo parecer do especialista.';

  const kpis = element('diagnosis-kpis');
  kpis.replaceChildren();
  const kpiItems = [
    { label: 'Caixas', value: String(summary.totalBoxes), sub: `${summary.withSpecies} com espécie · ${summary.withZone} com zona` },
    { label: 'Módulos', value: String(summary.totalModules), sub: summary.avgModules != null ? `Média de ${summary.avgModules} por caixa` : 'Sem módulos informados' },
    { label: 'Ataques', value: String(summary.totalAttacks), sub: `${summary.totalDivisions} divisões registradas` },
    { label: 'Colheitas', value: String(summary.totalHarvests), sub: `${summary.withAnalysis} fotos analisadas` },
  ];
  for (const kpi of kpiItems) {
    const card = document.createElement('div');
    card.className = 'kpi-card';
    const label = document.createElement('span'); label.textContent = kpi.label;
    const value = document.createElement('strong'); value.textContent = kpi.value;
    const sub = document.createElement('small'); sub.textContent = kpi.sub;
    card.append(label, value, sub);
    kpis.append(card);
  }

  const alertsEl = element('diag-alerts');
  alertsEl.replaceChildren();
  if (!summary.alerts.length) {
    const ok = document.createElement('p');
    ok.className = 'small';
    ok.textContent = summary.totalBoxes ? 'Nenhum alerta crítico ou ataque registrado até o momento.' : 'Nenhuma caixa cadastrada.';
    alertsEl.append(ok);
  } else {
    for (const alert of summary.alerts.slice(0, 15)) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `diag-alert ${alert.severity}`;
      const title = document.createElement('strong'); title.textContent = alert.title;
      const detail = document.createElement('span'); detail.textContent = alert.detail;
      btn.append(title, detail);
      btn.addEventListener('click', () => {
        const target = records.find(r => r.id === alert.boxId);
        if (target) openDetail(target);
      });
      alertsEl.append(btn);
    }
  }

  renderBarList(
    'diag-indicators',
    summary.indicators.filter(i => i.assessed > 0).map(i => ({
      label: i.label,
      valueText: `${i.average}/3 (${i.assessed})`,
      ratio: (i.average || 0) / 3,
    })),
    'As médias aparecerão conforme as fotos forem analisadas.',
  );

  const maxSpecies = Math.max(1, ...summary.bySpecies.map(s => s.count));
  renderBarList(
    'diag-species',
    summary.bySpecies.map(s => ({ label: s.label, valueText: String(s.count), ratio: s.count / maxSpecies })),
    'Nenhuma caixa cadastrada.',
  );

  const maxZone = Math.max(1, ...summary.byZone.map(z => z.count));
  renderBarList(
    'diag-zones',
    summary.byZone.map(z => ({ label: z.label, valueText: String(z.count), ratio: z.count / maxZone })),
    'Nenhuma caixa cadastrada.',
  );

  const cached = await getCachedDiagnosis();
  renderHomeDiagnosis(cached);
  renderAiDiagnosis(cached);
}
function renderZoneCatalog() {
  const editSelect = element<HTMLSelectElement>('edit-zone');
  const filterSelect = element<HTMLSelectElement>('filter-zone');
  const legend = element('zone-map-legend');
  legend.replaceChildren();
  element<HTMLImageElement>('zone-map-image').src = TERRITORY_MAP_IMAGE;
  for (const zone of TERRITORY_ZONES) {
    const editOpt = document.createElement('option');
    editOpt.value = zone.id;
    editOpt.textContent = `${zone.name} — ${zone.description}`;
    editSelect.append(editOpt);

    const filterOpt = document.createElement('option');
    filterOpt.value = zone.id;
    filterOpt.textContent = zone.name;
    filterSelect.append(filterOpt);

    const row = document.createElement('div');
    const dt = document.createElement('dt');
    dt.textContent = zone.name;
    const dd = document.createElement('dd');
    dd.textContent = zone.description;
    row.append(dt, dd);
    legend.append(row);
  }
}
function renderSpeciesCatalog() {
  element('species-total').textContent = String(BEE_SPECIES.length);
  const select = element<HTMLSelectElement>('edit-species');
  for (const species of BEE_SPECIES) {
    const option = document.createElement('option');
    option.value = species.id;
    option.textContent = `${species.commonName} (${species.scientificName})`;
    select.append(option);
  }
  const grid = element('species-grid');
  grid.replaceChildren();
  for (const species of BEE_SPECIES) {
    const button = document.createElement('button');
    button.className = 'box-card';
    button.setAttribute('aria-label', `Abrir ficha de ${species.commonName}`);
    const img = document.createElement('img');
    img.src = species.sheetImage;
    img.alt = `Ficha de ${species.commonName} (${species.scientificName})`;
    img.loading = 'lazy';
    const info = document.createElement('div');
    info.className = 'card-info';
    const text = document.createElement('div');
    const title = document.createElement('strong');
    title.textContent = species.commonName;
    const sci = document.createElement('span');
    sci.className = 'card-species';
    sci.textContent = species.scientificName;
    const meta = document.createElement('span');
    meta.className = 'analysis-badge';
    meta.textContent = `~${species.approxSizeMm} · Voo: ${species.flightDistance}`;
    text.append(title, sci, meta);
    info.append(text, icon('arrow'));
    button.append(img, info);
    button.addEventListener('click', () => openSpecies(species));
    grid.append(button);
  }
}
function openBackup() {
  element('backup-message').textContent = '';
  element<HTMLButtonElement>('export').disabled = !databaseReady || records.length === 0;
  element<HTMLButtonElement>('import').disabled = !databaseReady;
  backupDialog.showModal();
}
function backupMessage(text: string, error = false) {
  element('backup-message').textContent = text;
  element('backup-message').className = error ? 'error' : '';
}
function dataURL(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}
async function exportBackup() {
  const button = element<HTMLButtonElement>('export');
  button.disabled = true;
  backupMessage('Preparando as fotos e fichas…');
  try {
    const all = await listBoxes();
    const entries = [];
    for (const record of all) entries.push({ ...record, photo: await dataURL(record.photo) });
    const blob = new Blob([JSON.stringify({ format: 'caixa-photo-backup', version: 1, exportedAt: new Date().toISOString(), records: entries })], { type: 'application/json' });
    if (blob.size > 100 * 1024 * 1024) throw new Error('O backup ultrapassa o limite de 100 MB deste protótipo.');
    if (exportURL) URL.revokeObjectURL(exportURL);
    exportURL = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = exportURL;
    link.download = `caixa-backup-${new Date().toISOString().slice(0, 10)}.json`;
    document.body.append(link);
    link.click();
    link.remove();
    backupMessage('Arquivo preparado. Guarde o download em um lugar seguro.');
  } catch (error) { backupMessage(error instanceof Error ? error.message : 'Não foi possível preparar o backup. Tente novamente.', true); }
  finally { button.disabled = records.length === 0; }
}
function isObject(value: unknown): value is Record<string, unknown> { return typeof value === 'object' && value !== null; }
async function importBackup(file: File) {
  const button = element<HTMLButtonElement>('import');
  const exportButton = element<HTMLButtonElement>('export');
  button.disabled = true;
  exportButton.disabled = true;
  backupMessage('Conferindo o backup…');
  try {
    if (file.size > 100 * 1024 * 1024) throw new Error('Escolha um backup de até 100 MB.');
    const content: unknown = JSON.parse(await file.text());
    if (!isObject(content) || content.format !== 'caixa-photo-backup' || content.version !== 1 || !Array.isArray(content.records) || content.records.length > 2000) throw new Error('Este arquivo não é um backup válido do Caixa.');
    const restored: NewRecord[] = [];
    const sorted = [...content.records].sort((a, b) => (isObject(a) && typeof a.number === 'number' ? a.number : 0) - (isObject(b) && typeof b.number === 'number' ? b.number : 0));
    const known = new Set(records.map(record => record.id));
    for (const raw of sorted) {
      if (!isObject(raw) || typeof raw.id !== 'string' || !/^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i.test(raw.id) || typeof raw.createdAt !== 'string' || !Number.isFinite(Date.parse(raw.createdAt)) || typeof raw.photo !== 'string') throw new Error('O backup contém uma ficha inválida. Nenhuma ficha foi alterada.');
      if (known.has(raw.id)) continue;
      if (!/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/]+=*$/.test(raw.photo) || raw.photo.length > 6_000_000) throw new Error('O backup contém uma foto inválida ou muito grande. Nenhuma ficha foi alterada.');
      const comma = raw.photo.indexOf(',');
      const bytes = Uint8Array.from(atob(raw.photo.slice(comma + 1)), letter => letter.charCodeAt(0));
      const mime = raw.photo.slice(5, raw.photo.indexOf(';'));
      const photo = await photoFromFile(new Blob([bytes], { type: mime }));
      const preferredNumber = typeof raw.number === 'number' && Number.isSafeInteger(raw.number) && raw.number > 0 && raw.number < 1_000_000_000 ? raw.number : undefined;
      const userNote = typeof raw.userNote === 'string' && raw.userNote.trim() ? raw.userNote.trim().slice(0, 500) : undefined;
      const speciesId = typeof raw.speciesId === 'string' && findSpecies(raw.speciesId) ? raw.speciesId : undefined;
      const zoneId = typeof raw.zoneId === 'string' && findZone(raw.zoneId) ? raw.zoneId : undefined;
      const optStr = (v: unknown, max: number) => typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : undefined;
      const optDate = (v: unknown) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : undefined;
      const moduleCount = typeof raw.moduleCount === 'number' && Number.isSafeInteger(raw.moduleCount) && raw.moduleCount >= 1 && raw.moduleCount <= 50 ? raw.moduleCount : undefined;
      restored.push({
        id: raw.id, createdAt: new Date(raw.createdAt).toISOString(), preferredNumber, userNote, speciesId, zoneId,
        boxOrigin: optStr(raw.boxOrigin, 120), boxCreatedDate: optDate(raw.boxCreatedDate),
        divisionDate: optDate(raw.divisionDate), attackDate: optDate(raw.attackDate), attackType: optStr(raw.attackType, 120),
        honeyHarvestDate: optDate(raw.honeyHarvestDate), honeyQuantity: optStr(raw.honeyQuantity, 80), moduleCount,
        ...photo, analysis: isAnalysisResult(raw.analysis) ? raw.analysis : undefined,
      });
      known.add(raw.id);
    }
    const saved = await addRecords(restored);
    await refresh();
    channel?.postMessage('updated');
    void kickSync();
    backupMessage(saved.length ? `${saved.length} ${saved.length === 1 ? 'ficha restaurada' : 'fichas restauradas'}. As fichas atuais foram mantidas.` : 'Todas as fichas deste backup já estão aqui. Nenhuma duplicata criada.');
  } catch (error) { backupMessage(error instanceof Error ? `Não foi possível restaurar: ${error.message}` : 'Não foi possível restaurar. Nenhuma ficha foi alterada.', true); }
  finally { button.disabled = false; exportButton.disabled = records.length === 0; backupInput.value = ''; }
}
element('camera-open').addEventListener('click', () => void startCamera());
element('camera-stop').addEventListener('click', stopCamera);
shutter.addEventListener('click', () => void capture());
video.addEventListener('loadeddata', controls);
element('file-open').addEventListener('click', () => photoInput.click());
photoInput.addEventListener('change', () => {
  const file = photoInput.files?.[0];
  photoInput.value = '';
  if (file) void capture(file);
});
element('retry-save').addEventListener('click', async () => {
  if (busy) return;
  busy = true; controls();
  await persistPending();
  busy = false; controls();
});
element('discard-photo').addEventListener('click', () => {
  pending = undefined;
  message('Foto descartada. Pode fotografar outra caixa.');
  controls();
});
element('tab-camera').addEventListener('click', () => view('camera'));
element('tab-gallery').addEventListener('click', () => view('gallery'));
element('tab-species').addEventListener('click', () => view('species'));
element('tab-diagnosis').addEventListener('click', () => view('diagnosis'));
async function triggerDiagnosis() {
  if (diagnosisBusy) return;
  diagnosisBusy = true;
  element<HTMLButtonElement>('run-diagnosis').disabled = true;
  element<HTMLButtonElement>('home-run-diagnosis').disabled = true;
  element('diagnosis-status').textContent = 'Sincronizando fichas e consultando o especialista Gemini…';
  element('home-diagnosis-meta').textContent = 'Sincronizando fichas e consultando o especialista Gemini…';
  try {
    const diagnosis = await requestMeliponaryDiagnosis();
    renderHomeDiagnosis(diagnosis);
    renderAiDiagnosis(diagnosis);
    element('diagnosis-status').textContent = 'Parecer do especialista atualizado.';
  } catch (error) {
    const msg = error instanceof Error ? error.message : 'Não foi possível gerar o parecer agora.';
    element('diagnosis-status').textContent = msg;
    element('home-diagnosis-meta').textContent = msg;
  } finally {
    diagnosisBusy = false;
    await renderDiagnosis();
  }
}
element('run-diagnosis').addEventListener('click', () => void triggerDiagnosis());
element('home-run-diagnosis').addEventListener('click', () => void triggerDiagnosis());
element('home-open-diagnosis').addEventListener('click', () => view('diagnosis'));
element('filter-zone').addEventListener('change', () => {
  activeZoneFilter = element<HTMLSelectElement>('filter-zone').value;
  render();
  void getCachedDiagnosis().then(renderHomeDiagnosis);
  if (currentView === 'diagnosis') void renderDiagnosis();
});
for (const id of ['gallery-map-open', 'open-zone-map']) element(id).addEventListener('click', () => zoneMapDialog.showModal());
element('edit-species').addEventListener('change', () => {
  const selected = findSpecies(element<HTMLSelectElement>('edit-species').value);
  element('open-box-species').hidden = !selected;
});
element('open-box-species').addEventListener('click', () => {
  const selected = findSpecies(element<HTMLSelectElement>('edit-species').value);
  if (selected) openSpecies(selected);
});
for (const id of ['add-more', 'first-photo']) element(id).addEventListener('click', () => { view('camera'); void startCamera(); });
for (const id of ['backup-open', 'backup-inline']) element(id).addEventListener('click', openBackup);
async function renderAccount(state: SyncState) {
  element('account-email').hidden = !state.account;
  element('account-email').textContent = state.account?.email || '';
  element('account-connected').hidden = !state.account;
  element('google-signin').hidden = Boolean(state.account) && !state.reconnectRequired;
  element('sync-message').textContent = state.message;
  element('storage-note').textContent = state.account ? 'Fotos salvas no aparelho; acompanhe o envio na sua conta.' : 'Suas fotos ficam neste dispositivo.';
  element('account-inline').textContent = state.account ? state.message : 'Conecte sua conta para sincronizar.';
  element<HTMLButtonElement>('sync-now').disabled = state.status === 'syncing' || !state.available || Boolean(state.reconnectRequired);
  const guest = state.account ? await listBoxes('') : [];
  element('claim-section').hidden = guest.length === 0 || !state.account;
  element('claim-text').textContent = `${guest.length} ${guest.length === 1 ? 'ficha deste aparelho ainda não pertence' : 'fichas deste aparelho ainda não pertencem'} à sua conta. Envie para acessar nos outros aparelhos.`;
  controls();
}
function openAccount() {
  element('account-action-message').textContent = '';
  accountDialog.showModal();
  void renderAccount(getSyncState());
}
for (const id of ['account-open', 'account-inline']) element(id).addEventListener('click', openAccount);
element('google-signin').addEventListener('click', async () => {
  accountBusy = true; controls();
  element('account-action-message').textContent = 'Abrindo o Google…';
  try { await signInGoogle(); }
  catch { element('account-action-message').textContent = 'Não foi possível abrir o Google. Confira a conexão e tente novamente.'; }
  finally { accountBusy = false; controls(); }
});
element('sync-now').addEventListener('click', () => void kickSync());
element('claim-guest').addEventListener('click', async () => {
  const account = getSyncState().account;
  if (!account) return;
  accountBusy = true; controls();
  try {
    const total = await claimGuestRecords(account.id);
    element('account-action-message').textContent = `${total} ${total === 1 ? 'ficha vinculada' : 'fichas vinculadas'} à sua conta. Enviando as fotos…`;
    await refresh();
    channel?.postMessage('updated');
    await kickSync();
  } catch { element('account-action-message').textContent = 'Não foi possível vincular as fichas. Elas continuam salvas neste aparelho.'; }
  finally { accountBusy = false; await renderAccount(getSyncState()); }
});
element('signout').addEventListener('click', async () => {
  accountBusy = true; controls();
  try {
    await signOut();
    await refresh();
    detailDialog.close();
    backupDialog.close();
    element('account-action-message').textContent = 'Você saiu. As cópias da conta foram preservadas.';
  } catch { element('account-action-message').textContent = 'Conecte-se à internet para sair da conta com segurança.'; }
  finally { accountBusy = false; controls(); }
});
onSyncChange((state, changed) => {
  void renderAccount(state);
  if (databaseReady) {
    if (changed) void refresh().catch(() => message('Não foi possível atualizar a lista. Reabra o aplicativo.', 'error'));
    else void getCachedDiagnosis().then(renderHomeDiagnosis);
  }
});
element('export').addEventListener('click', () => void exportBackup());
element('import').addEventListener('click', () => backupInput.click());
backupInput.addEventListener('change', () => { const file = backupInput.files?.[0]; if (file) void importBackup(file); });
for (const close of document.querySelectorAll<HTMLElement>('[data-close]')) close.addEventListener('click', () => close.closest('dialog')?.close());
detailDialog.addEventListener('close', () => { if (detailURL) URL.revokeObjectURL(detailURL); detailURL = undefined; detailId = undefined; });
element('save-edit').addEventListener('click', async () => {
  if (!detailId) return;
  const saveButton = element<HTMLButtonElement>('save-edit');
  const status = element('edit-status');
  const rawNumber = Number(element<HTMLInputElement>('edit-number').value);
  const rawModules = element<HTMLInputElement>('edit-module-count').value.trim();
  const moduleCount = rawModules ? Number(rawModules) : null;
  const note = element<HTMLTextAreaElement>('edit-note').value;
  const zoneId = element<HTMLSelectElement>('edit-zone').value || null;
  const speciesId = element<HTMLSelectElement>('edit-species').value || null;
  const boxOrigin = element<HTMLInputElement>('edit-origin').value;
  const boxCreatedDate = element<HTMLInputElement>('edit-box-created-date').value || null;
  const divisionDate = element<HTMLInputElement>('edit-division-date').value || null;
  const attackDate = element<HTMLInputElement>('edit-attack-date').value || null;
  const attackType = element<HTMLInputElement>('edit-attack-type').value;
  const honeyHarvestDate = element<HTMLInputElement>('edit-honey-date').value || null;
  const honeyQuantity = element<HTMLInputElement>('edit-honey-quantity').value;
  saveButton.disabled = true;
  status.textContent = 'Salvando…';
  try {
    const updated = await updateRecord(detailId, {
      number: rawNumber, userNote: note, zoneId, speciesId,
      boxOrigin, boxCreatedDate, divisionDate, attackDate, attackType,
      honeyHarvestDate, honeyQuantity, moduleCount,
    });
    await refresh();
    element('detail-title').textContent = name(updated.number);
    status.textContent = 'Alterações salvas.';
    channel?.postMessage('updated');
    void kickSync();
  } catch (error) {
    status.textContent = error instanceof Error ? error.message : 'Não foi possível salvar.';
  } finally { saveButton.disabled = false; }
});
element('delete-open').addEventListener('click', () => {
  element('delete-open').hidden = true;
  element('delete-confirm').hidden = false;
});
element('delete-no').addEventListener('click', () => {
  element('delete-confirm').hidden = true;
  element('delete-open').hidden = false;
});
element('delete-yes').addEventListener('click', async () => {
  if (!detailId) return;
  const yesButton = element<HTMLButtonElement>('delete-yes');
  yesButton.disabled = true;
  try {
    await deleteRecord(detailId);
    detailDialog.close();
    await refresh();
    message('Ficha excluída.');
    channel?.postMessage('updated');
    void kickSync();
  } catch {
    element('edit-status').textContent = 'Não foi possível excluir a ficha.';
  } finally { yesButton.disabled = false; }
});
element('analysis-retry').addEventListener('click', async () => {
  if (!detailId || analysisBusy) return;
  analysisBusy = true; element<HTMLButtonElement>('analysis-retry').disabled = true;
  try { await retryPhotoAnalysis(detailId); }
  catch { element('analysis-status').textContent = 'Não foi possível agendar agora. Confira a conexão e tente novamente.'; }
  finally { analysisBusy = false; element<HTMLButtonElement>('analysis-retry').disabled = !navigator.onLine; }
});
document.addEventListener('visibilitychange', () => { if (document.hidden) stopCamera(); });
window.addEventListener('pagehide', stopCamera);
channel?.addEventListener('message', () => void refresh().catch(() => message('Não foi possível atualizar a lista. Reabra o aplicativo.', 'error')));

interface InstallPrompt extends Event {
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: string }>;
}
let installPrompt: InstallPrompt | undefined;
window.addEventListener('beforeinstallprompt', event => {
  event.preventDefault();
  installPrompt = event as InstallPrompt;
  element('install').hidden = false;
});
element('install').addEventListener('click', async () => {
  if (!installPrompt) return;
  await installPrompt.prompt();
  await installPrompt.userChoice;
  installPrompt = undefined;
  element('install').hidden = true;
});
window.addEventListener('appinstalled', () => {
  element('install').hidden = true;
  element('install-help').textContent = 'O Caixa está instalado na tela inicial.';
});
async function setupOffline() {
  const status = element('offline-status');
  if (!('serviceWorker' in navigator) || !window.isSecureContext) { status.textContent = 'Uso offline indisponível neste endereço'; return; }
  try {
    await navigator.serviceWorker.register('./sw.js');
    await navigator.serviceWorker.ready;
    const updateStatus = () => { status.textContent = navigator.onLine ? 'Pronto para abrir offline' : 'Sem conexão · fichas salvas no dispositivo'; };
    updateStatus();
    window.addEventListener('online', updateStatus);
    window.addEventListener('offline', updateStatus);
  } catch { status.textContent = 'Abra com conexão para preparar o uso offline'; }
}
async function init() {
  renderZoneCatalog();
  renderSpeciesCatalog();
  controls();
  try {
    await initSync();
    await refresh(); databaseReady = true; controls();
    await renderAccount(getSyncState());
    if (getSyncState().account && (await listBoxes('')).length) openAccount();
  }
  catch { element('fatal').hidden = false; element('fatal').textContent = 'O navegador não permitiu salvar fichas neste dispositivo. Use uma janela normal e verifique o armazenamento antes de fotografar.'; }
  void setupOffline();
}
void init();
