const $ = (s) => document.querySelector(s);
let ctx = null;

async function preparar() {
  const [atual] = await chrome.tabs.query({ active: true, currentWindow: true });
  const todas = await chrome.tabs.query({ windowId: atual.windowId });
  const alvo = todas.filter((t) => t.index >= atual.index && /^(https?|file):/i.test(t.url || t.pendingUrl || ''));
  ctx = { windowId: atual.windowId, indice: atual.index };
  $('#qtd').textContent = alvo.length;
  $('#qtdTxt').textContent = alvo.length === 1 ? 'aba será salva em PDF (esta)' : 'abas serão salvas em PDF (esta e as da direita)';
  $('#iniciar').disabled = !alvo.length;
  const { fechar } = await chrome.storage.local.get('fechar'); $('#fechar').checked = !!fechar;
}

$('#fechar').addEventListener('change', (e) => chrome.storage.local.set({ fechar: e.target.checked }));
$('#iniciar').addEventListener('click', async () => {
  await chrome.runtime.sendMessage({ tipo: 'iniciar', ...ctx, fechar: $('#fechar').checked });
  mostrar();
});
$('#parar').addEventListener('click', () => { chrome.runtime.sendMessage({ tipo: 'parar' }); $('#parar').disabled = true; $('#parar').textContent = 'Parando...'; });

async function mostrar() {
  const j = await chrome.runtime.sendMessage({ tipo: 'status' });
  const ativo = j.rodando || j.fim;
  $('#vInicio').classList.toggle('hidden', ativo);
  $('#vAndamento').classList.toggle('hidden', !ativo);
  if (!ativo) return;
  $('#pBar').style.width = (j.total ? (j.feitos / j.total) * 100 : 0) + '%';
  $('#pTxt').textContent = j.fim ? '' : `Salvando ${Math.min(j.feitos + 1, j.total)} de ${j.total}...`;
  $('#pAtual').textContent = j.atual;
  $('#parar').classList.toggle('hidden', j.fim);
  const f = $('#pFim'); f.classList.toggle('hidden', !j.fim);
  if (j.fim) f.innerHTML = `<p class="ok">✓ ${j.ok} PDF(s) salvo(s) em Downloads › Fichas ${new Date().toLocaleDateString('sv-SE')}${j.falhas.length ? ` · ${j.falhas.length} com erro` : ''}</p><button id="novo">Voltar</button>`;
  const e = $('#erros'); e.classList.toggle('hidden', !j.falhas.length); e.textContent = j.falhas.join('\n');
  if (j.rodando) setTimeout(mostrar, 400);
}
document.addEventListener('click', (e) => { if (e.target.id === 'novo') { chrome.runtime.sendMessage({ tipo: 'limpar' }).then(() => location.reload()); } });

preparar().then(async () => { const j = await chrome.runtime.sendMessage({ tipo: 'status' }); if (j.rodando) mostrar(); });
