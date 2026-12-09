// Baixa em PDF a aba atual e todas à direita dela (nunca as da esquerda).
// - Aba que já é um PDF: baixa o próprio arquivo (com o login do navegador).
// - Qualquer outra página: gera o PDF pela impressão do navegador (Page.printToPDF).
const dorme = (ms) => new Promise((r) => setTimeout(r, ms));
let job = { rodando: false, total: 0, feitos: 0, ok: 0, atual: '', falhas: [], ignoradas: 0, parar: false, fim: false };

chrome.runtime.onMessage.addListener((msg, _s, resp) => {
  if (msg.tipo === 'status') resp(job);
  else if (msg.tipo === 'limpar') { if (!job.rodando) job = { rodando: false, total: 0, feitos: 0, ok: 0, atual: '', falhas: [], ignoradas: 0, parar: false, fim: false }; resp(true); }
  else if (msg.tipo === 'parar') { job.parar = true; resp(true); }
  else if (msg.tipo === 'iniciar') { iniciar(msg).catch((e) => { job.rodando = false; job.fim = true; job.falhas.push('Erro geral: ' + e.message); }); resp(true); }
  return false;
});

const limpo = (s) => String(s || 'pagina').replace(/[\\/:*?"<>|\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80) || 'pagina';
const pdfPorUrl = (u) => /\.pdf($|[?#])/i.test(u);
const baixavel = (u) => /^(https?|file):/i.test(u || '');

async function aguardar(tabId, espera) {
  let t = await chrome.tabs.get(tabId);
  if (t.discarded) await chrome.tabs.reload(tabId);          // aba "dormindo": recarrega
  const limite = Date.now() + 30000;
  while (Date.now() < limite) {
    t = await chrome.tabs.get(tabId);
    if (!t.discarded && t.status === 'complete') break;
    await dorme(300);
  }
  await dorme(espera);                                        // deixa a página terminar de montar
  return chrome.tabs.get(tabId);
}

async function ehPdf(tab) {
  if (pdfPorUrl(tab.url)) return true;
  try {
    const [r] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: () => document.contentType });
    return r?.result === 'application/pdf';
  } catch { return false; }
}

async function imprimir(tabId) {
  const alvo = { tabId };
  await chrome.debugger.attach(alvo, '1.3');
  try {
    const r = await chrome.debugger.sendCommand(alvo, 'Page.printToPDF', { printBackground: true, preferCSSPageSize: true });
    return r.data;                                            // base64
  } finally { try { await chrome.debugger.detach(alvo); } catch {} }
}

async function iniciar({ windowId, indice, fechar, espera }) {
  if (job.rodando) return;
  const todas = (await chrome.tabs.query({ windowId })).filter((t) => t.index >= indice).sort((a, b) => a.index - b.index);
  const lista = todas.filter((t) => baixavel(t.url || t.pendingUrl));
  job = { rodando: true, total: lista.length, feitos: 0, ok: 0, atual: '', falhas: [], ignoradas: todas.length - lista.length, parar: false, fim: false };
  const pasta = 'Fichas ' + new Date().toLocaleDateString('sv-SE');
  const ids = [];
  for (const [n, t0] of lista.entries()) {
    if (job.parar) break;
    job.atual = t0.title || t0.url;
    chrome.action.setBadgeText({ text: String(job.total - job.feitos) });
    try {
      const t = await aguardar(t0.id, espera ?? 800);
      const nome = `${pasta}/${String(n + 1).padStart(2, '0')} - ${limpo(t.title)}.pdf`;
      if (await ehPdf(t)) await chrome.downloads.download({ url: t.url, filename: nome, conflictAction: 'uniquify' });
      else await chrome.downloads.download({ url: 'data:application/pdf;base64,' + await imprimir(t.id), filename: nome, conflictAction: 'uniquify' });
      job.ok++; ids.push(t.id);
    } catch (e) { job.falhas.push(`${n + 1}. ${t0.title || t0.url}: ${e.message}`); }
    job.feitos++;
  }
  if (fechar && ids.length) { try { await chrome.tabs.remove(ids); } catch {} }
  job.rodando = false; job.fim = true; job.atual = '';
  chrome.action.setBadgeBackgroundColor({ color: job.falhas.length ? '#c0392b' : '#1f8f4e' });
  chrome.action.setBadgeText({ text: job.falhas.length ? '!' : '✓' });
  setTimeout(() => chrome.action.setBadgeText({ text: '' }), 8000);
}
