(() => {
  const $ = (s) => document.querySelector(s);
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const hm = Parser.minToHm;
  const br = (iso) => (iso ? iso.split('-').reverse().join('/') : '');
  // "ANGELO JOSE FALEIRO" -> "Angelo"
  const primeiroNome = (n) => {
    const p = String(n || '').trim().split(/\s+/)[0] || '';
    return p.charAt(0).toLocaleUpperCase('pt-BR') + p.slice(1).toLocaleLowerCase('pt-BR');
  };
  const periodo = (a, b) => `${br(a)} a ${br(b)}`;

  const sb = supabase.createClient(CONFIG.SUPABASE_URL, CONFIG.SUPABASE_KEY);
  let items = [];       // folhas lidas, ainda não (ou já) salvas
  let hist = [];        // histórico carregado do banco
  let histEstado = 'nao';   // fichas salvas: 'nao' (ainda não pedidas), 'carregando', 'ok' ou 'erro'
  let seq = 0;
  const histSel = new Set();

  // Ícones e caixa dos avisos (tela de acesso e notificações).
  function icoAviso(tipo) {
    const d = tipo === 'err' ? '<path d="M12 4.2 21 19.5H3z"/><path d="M12 10v4M12 16.8v.1"/>'
      : tipo === 'ok' ? '<circle cx="12" cy="12" r="9"/><path d="m8 12.4 2.7 2.7L16.2 9.6"/>'
      : '<circle cx="12" cy="12" r="9"/><path d="M12 11v5.5M12 7.6v.1"/>';
    return `<i class="aviso-ico" aria-hidden="true"><svg viewBox="0 0 24 24">${d}</svg></i>`;
  }
  function tituloAviso(msg, tipo) {
    if (tipo === 'ok') return 'Tudo certo';
    if (tipo !== 'err') return 'Atenção';
    if (/não está autorizada/i.test(msg)) return 'Acesso não liberado';
    if (/muitas/i.test(msg)) return 'Acesso bloqueado por alguns minutos';
    if (/senha/i.test(msg)) return 'Confira a senha';
    return 'Não foi possível continuar';
  }
  const caixaAviso = (msg, tipo) => `${icoAviso(tipo)}<span><b>${tituloAviso(msg, tipo)}</b>${esc(msg)}</span>`;

  function toast(msg, tipo = '') {
    const t = $('#toast'), txt = document.createElement('span'); txt.textContent = msg;
    t.innerHTML = icoAviso(tipo); t.appendChild(txt); t.className = 'toast ' + tipo;
    t.setAttribute('role', tipo === 'err' ? 'alert' : 'status');
    clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.add('hidden'), tipo ? 4500 : 3500);
  }

  // ---------- chamadas ao banco (tudo passa por funções RPC) ----------
  let token = sessionStorage.getItem('rf_token');
  async function rpc(nome, args) {
    const { data, error } = await sb.rpc(nome, args);
    if (error) {
      if (/sessao_invalida/.test(error.message)) { semSessao('Sua sessão expirou. Entre novamente.', 'info'); throw new Error('Sessão expirada. Entre novamente.'); }
      if (/sem_acesso_servidores/.test(error.message)) { sessionStorage.setItem('rf_srv', '0'); abrirApp(); throw new Error('Sua matrícula não tem acesso à aba Servidores.'); }
      throw new Error(error.message);
    }
    return data;
  }

  // ---------- pdf.js ----------
  // O worker é carregado por <script> no index.html (window.pdfjsWorker), então o pdf.js
  // roda na própria página e não precisa criar Web Worker (que falha com file://).
  async function iniciarPdfjs() {
    const lib = window['pdfjsLib'];
    if (!lib) throw new Error('biblioteca não carregou (sem internet ou CDN bloqueado)');
    if (!window.pdfjsWorker) throw new Error('worker do pdf.js não carregou (sem internet ou CDN bloqueado)');
    lib.GlobalWorkerOptions.workerSrc = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';
    return lib;
  }
  const pdfjsPronto = iniciarPdfjs();
  pdfjsPronto.catch(() => {});
  window.addEventListener('unhandledrejection', (e) => toast('Erro: ' + (e.reason?.message || e.reason)));
  window.addEventListener('error', (e) => toast('Erro: ' + e.message));

  // ---------- abas ----------
  const temServidores = () => sessionStorage.getItem('rf_srv') === '1';
  function mostrarAba(nome) {
    document.querySelectorAll('.tab').forEach((x) => x.classList.toggle('active', x.dataset.tab === nome));
    document.querySelectorAll('.pane').forEach((p) => p.classList.toggle('hidden', p.id !== 'tab-' + nome));
    if (nome === 'servidores') entrarServidores();
    if (nome === 'importar') surgirSedes();
  }
  // Reinicia a animação dos prédios: eles já estão na tela no login e não surgiriam de novo ao entrar.
  function surgirSedes() {
    const s = $('.sedes'); if (!s) return;
    s.style.display = 'none'; void s.offsetWidth; s.style.display = '';
  }
  // Sem acesso, a aba Servidores aparece com cadeado. Ao clicar, confere no banco (o acesso pode ter sido liberado agora).
  async function abaTravada() {
    const { error } = await sb.rpc('rf_listar', { p_token: token });
    if (!error) { sessionStorage.setItem('rf_srv', '1'); abrirApp(); return mostrarAba('servidores'); }
    if (/sessao_invalida/.test(error.message)) return semSessao('Sua sessão expirou. Entre novamente.', 'info');
    toast('Sua matrícula não tem acesso à aba Servidores. Peça ao administrador.', 'err');
  }
  document.querySelectorAll('.tab').forEach((b) => b.addEventListener('click', () => (b.dataset.tab === 'servidores' && !temServidores() ? abaTravada() : mostrarAba(b.dataset.tab))));

  // ---------- importar ----------
  const drop = $('#drop');
  ['dragenter', 'dragover'].forEach((ev) => drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.add('over'); }));
  ['dragleave', 'drop'].forEach((ev) => drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.remove('over'); }));
  drop.addEventListener('drop', (e) => lerArquivos(e.dataTransfer.files));
  $('#arquivos').addEventListener('change', (e) => { lerArquivos(e.target.files); e.target.value = ''; });

  async function lerArquivos(files) {
    let pdfs = [...files].filter((f) => /\.pdf$/i.test(f.name));
    if (!pdfs.length) return toast('Nenhum PDF selecionado.');
    const grandes = pdfs.filter((f) => f.size > 10 * 1024 * 1024);
    if (grandes.length) { toast(`${grandes.length} arquivo(s) acima de 10MB ignorado(s).`); pdfs = pdfs.filter((f) => f.size <= 10 * 1024 * 1024); }
    if (!pdfs.length) return;
    let lib;
    try { lib = await pdfjsPronto; } catch (err) { return toast('Falha ao carregar o leitor de PDF (pdf.js): ' + err.message); }
    toast(`Lendo ${pdfs.length} arquivo(s)...`);
    for (const f of pdfs) {
      const it = { id: ++seq, status: 'novo', msg: '', aberto: false, sel: true };
      try { it.d = await Parser.lerPdf(f, lib); }
      catch (err) { it.d = { arquivo: f.name, dias: [], avisos: [] }; it.status = 'erro'; it.msg = 'Não foi possível ler o PDF: ' + err.message; console.error(err); }
      items.push(it);
    }
    renderImport();               // mostra já; a checagem de duplicados vem depois
    try { await marcarDuplicados(); renderImport(); }
    catch (err) { toast('Lido, mas não consegui consultar o banco: ' + err.message); }
  }

  // Marca folhas que já existem no banco (mesma matrícula + período).
  async function marcarDuplicados() {
    const alvo = items.filter((i) => i.status === 'novo' && i.d.matricula);
    const mats = [...new Set(alvo.map((i) => i.d.matricula))];
    if (!mats.length) return;
    let data;
    try { data = await rpc('rf_folhas_existentes', { p_token: token, p_matriculas: mats }); }
    catch (err) { toast('Não foi possível consultar o banco: ' + err.message); return; }
    const existe = new Set(data.map((f) => `${f.matricula}|${f.periodo_inicio}|${f.periodo_fim}`));
    for (const i of alvo) {
      if (existe.has(`${i.d.matricula}|${i.d.periodo_inicio}|${i.d.periodo_fim}`)) i.status = 'duplicado';
    }
    // duplicados dentro do próprio lote
    const vistos = new Set();
    for (const i of items) {
      const k = `${i.d.matricula}|${i.d.periodo_inicio}|${i.d.periodo_fim}`;
      if (i.d.matricula && vistos.has(k) && i.status === 'novo') { i.status = 'erro'; i.msg = 'Repetido neste lote.'; }
      vistos.add(k);
    }
  }

  function situacao(i) {
    const s = situacaoBase(i);
    return i.manual ? `<span class="badge b-new" title="Lançado à mão, sem ficha em PDF">Manual</span> ${s}` : s;
  }
  function situacaoBase(i) {
    const div = i.diverg && i.diverg.length ? ` <span class="badge b-warn" title="Clique no nome para ver os dias">${i.diverg.length} dia(s) com horas diferentes do salvo</span>` : '';
    const msg = i.msg ? `<br><span class="small">${esc(i.msg)}</span>` : '';
    if (i.status === 'salvo') return `<span class="badge b-ok">Salvo</span>${div}${msg}`;
    if (i.status === 'nada') return `<span class="badge b-info">Nada novo</span>${div}${msg}`;
    if (i.status === 'duplicado') return `<span class="badge b-info" title="Ao salvar, só os dias que ainda não estão no banco são acrescentados à ficha já salva">Já existe: só dias novos serão gravados</span>${msg}`;
    if (i.status === 'erro') return `<span class="badge b-err">Erro</span>${msg}`;
    const n = i.d.avisos.length + i.d.dias.reduce((a, x) => a + x.avisos.length, 0);
    return n ? `<span class="badge b-warn">${n} aviso(s)</span>` : '<span class="badge b-ok">OK</span>';
  }

  function detalhe(i) {
    const av = [...(i.diverg || []).map((x) => `${br(x.dia)}: já estava salvo com ${hm(x.salvo)}; esta ficha diz ${hm(x.novo)}. Foi mantido o que já estava salvo.`),
      ...i.d.avisos, ...i.d.dias.flatMap((x) => x.avisos.map((a) => `Dia ${x.dia}: ${a}`))];
    return `<tr class="det"><td colspan="9">
      ${av.length ? `<ul class="av">${av.map((a) => `<li>${esc(a)}</li>`).join('')}</ul>` : ''}
      <table><thead><tr><th>Data</th><th>Dia</th><th>Batidas</th><th class="num">Total</th></tr></thead><tbody>
      ${i.d.dias.map((x) => `<tr><td>${br(x.data) || x.dia}</td><td>${esc(x.rotulo)}</td><td>${x.batidas.join(' · ')}</td><td class="num">${hm(x.minutos)}</td></tr>`).join('')}
      </tbody></table></td></tr>`;
  }

  function renderImport() {
    $('#resultado').classList.toggle('hidden', !items.length);
    $('#lista').innerHTML = items.map((i) => `
      <tr>
        <td class="chk"><input type="checkbox" data-sel="${i.id}" ${i.sel ? 'checked' : ''}></td>
        <td data-l="Matrícula">${esc(i.d.matricula)}</td>
        <td class="nome"><a href="#" data-det="${i.id}">${esc(i.d.nome || i.d.arquivo)}</a></td>
        <td data-l="Unidade">${esc(i.d.unidade)}</td>
        <td data-l="Período">${i.d.periodo_inicio ? periodo(i.d.periodo_inicio, i.d.periodo_fim) : ''}</td>
        <td class="num" data-l="Dias">${i.d.dias.length}</td>
        <td class="num" data-l="Horas">${i.d.total_min != null ? hm(i.d.total_min) : ''}</td>
        <td data-l="Situação">${situacao(i)}</td>
        <td class="act"><button class="btn sm danger" data-rem="${i.id}">Remover</button></td>
      </tr>${i.aberto ? detalhe(i) : ''}`).join('');
    const tot = items.reduce((a, i) => a + (i.d.total_min || 0), 0);
    const n = items.filter((i) => i.sel && validas(i)).length;
    $('#resumo').textContent = `${items.length} arquivo(s) · ${hm(tot)} no total · ${n} selecionado(s)`;
    $('#selTodos').checked = items.length > 0 && items.every((i) => i.sel);
    $('#btnTxt span').textContent = n ? `Exportar batidas (${n})` : 'Exportar batidas';
    const nSalvar = items.filter((i) => i.sel && validas(i) && i.status !== 'salvo' && i.status !== 'nada').length;
    if (!$('#btnSalvar').classList.contains('loading')) $('#btnSalvar span').textContent = nSalvar ? `Salvar no banco (${nSalvar})` : 'Salvar no banco';
  }
  $('#lista').addEventListener('click', (e) => {
    const a = e.target.closest('[data-det]'), r = e.target.closest('[data-rem]');
    if (e.target.matches('[data-sel]')) { items.find((x) => x.id == e.target.dataset.sel).sel = e.target.checked; renderImport(); return; }
    if (a) { e.preventDefault(); const i = items.find((x) => x.id == a.dataset.det); i.aberto = !i.aberto; renderImport(); }
    if (r) { items = items.filter((x) => x.id != r.dataset.rem); renderImport(); }
  });
  $('#selTodos').addEventListener('change', (e) => { items.forEach((i) => (i.sel = e.target.checked)); renderImport(); });
  $('#btnLimpar').addEventListener('click', () => { items = []; renderImport(); });

  const validas = (i) => i.d.matricula && i.d.periodo_inicio && i.d.dias.length && i.status !== 'erro';
  function folhaParaTxt(d) { return { ...d, dias: d.dias.filter((x) => x.data) }; }

  $('#btnTxt').addEventListener('click', async () => {
    const ok = items.filter((i) => i.sel && validas(i));
    if (!ok.length) return toast('Marque ao menos um servidor com folha válida.');
    const nome = `folhas_${new Date().toISOString().slice(0, 10)}.txt`;
    Txt.baixar(nome, Txt.gerarTxt(ok.map((i) => folhaParaTxt(i.d))), true);
  });

  $('#btnSalvar').addEventListener('click', async () => {
    const substituir = $('#substituir').checked;
    const btn = $('#btnSalvar'), rot = $('#btnSalvar span');
    const fila = items.filter((x) => x.sel && validas(x) && x.status !== 'salvo' && x.status !== 'nada');
    if (!fila.length) return toast('Marque ao menos um servidor com folha válida.');
    btn.classList.add('loading'); btn.disabled = true;
    document.querySelectorAll('#resultado .btn:not(#btnSalvar)').forEach((b) => (b.disabled = true));
    let salvos = 0, nada = 0, pulados = 0, falhas = 0, feitos = 0, diasNovos = 0, nDiv = 0;
    for (const i of fila) {
      rot.textContent = `Salvando ${++feitos} de ${fila.length}...`;
      try {
        const r = await salvarFolha(i.d, substituir) || {};
        i.diverg = (r.repetidos || []).filter((x) => x.salvo !== x.novo); nDiv += i.diverg.length;
        const rep = (r.repetidos || []).length;
        if (r.nada_novo) { i.status = 'nada'; i.msg = `Todos os ${rep} dia(s) já estavam salvos. Nada foi alterado.`; nada++; }
        else {
          i.status = 'salvo'; salvos++;
          if (r.gravados != null) {
            diasNovos += r.gravados;
            i.msg = `${r.gravados} dia(s) novo(s)${r.acrescentou ? ' acrescentado(s) à ficha já salva' : ''}${rep ? ` · ${rep} já estava(m) salvo(s) e foi(ram) mantido(s)` : ''}`;
          }
        }
      } catch (err) {
        // banco ainda na versão antiga: ficha com o mesmo período é recusada (como antes)
        if (/periodo_inicio_periodo_fim_key|duplicate key/i.test(err.message)) { i.status = 'duplicado'; i.msg = 'Não gravada: o banco ainda está na versão antiga (rode sql/rf_importar_v2.sql no Supabase).'; pulados++; }
        else { i.status = 'erro'; i.msg = err.message; falhas++; }
      }
    }
    btn.classList.remove('loading'); btn.disabled = false;
    document.querySelectorAll('#resultado .btn').forEach((b) => (b.disabled = false));
    renderImport();
    // mostra "Salvo" por instantes e tira da lista; quem tem aviso (horas diferentes, nada novo) fica para conferir
    if (salvos) setTimeout(() => { items = items.filter((i) => !(i.status === 'salvo' && !(i.diverg && i.diverg.length))); renderImport(); }, 1200);
    const partes = [`${salvos} ficha(s) salva(s)`];
    if (diasNovos) partes.push(`${diasNovos} dia(s) novo(s)`); if (nada) partes.push(`${nada} sem nada novo`);
    if (nDiv) partes.push(`${nDiv} dia(s) com horas diferentes do salvo (mantido o salvo)`);
    if (pulados) partes.push(`${pulados} já existente(s) ignorada(s)`); if (falhas) partes.push(`${falhas} com erro`);
    toast(partes.join(' · '), falhas ? 'err' : nDiv ? undefined : salvos || nada ? 'ok' : undefined);
  });

  async function salvarFolha(d, substituir) {
    return rpc('rf_importar', { p_token: token, p_dados: { ...d, dias: d.dias.filter((x) => x.data) }, p_substituir: substituir });
  }

  // ---------- lançamento manual de ponto ----------
  // Monta uma "ficha" com os dias digitados, no mesmo formato que o leitor de PDF produz, e a coloca na lista acima.
  // Ela é gravada pelo mesmo botão "Salvar no banco" (mesma função do banco, mesma checagem de ficha repetida).
  const man = { aberto: false, sel: null, pronto: false, carregando: false, seqCheca: 0, linhas: [], verErros: false };
  const DIAS_SEM = ['Domingo', 'Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado'];
  const semAc = (t) => String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, ' ').trim().toUpperCase();

  // Servidores conhecidos: fichas já salvas (matrícula escrita como no banco), fichas da lista, escala e base salarial.
  function diretorio() {
    const m = new Map();
    const put = (mat, nome, unidade, fonte) => {
      const k = Folha.normMat(mat); if (!k) return;
      const e = m.get(k) || { k, mat: String(mat).trim(), nome: '', unidade: '', fontes: [] };
      if (!e.nome && nome) e.nome = String(nome).trim();
      if (!e.unidade && unidade) e.unidade = String(unidade).trim();
      if (!e.fontes.includes(fonte)) e.fontes.push(fonte);
      m.set(k, e);
    };
    for (const f of hist) put(f.rf_servidores.matricula, f.rf_servidores.nome, f.rf_servidores.unidade, 'fichas');
    for (const i of items) if (!i.manual && i.d.matricula) put(i.d.matricula, i.d.nome, i.d.unidade, 'fichas');
    for (const s of Recesso.conhecidos()) put(s.matricula, s.nome, s.unidade, 'escala/base');
    return m;
  }
  function buscarServidor(q) {
    const t = q.trim(); if (t.length < 2) return [];
    const k = Folha.normMat(t), n = semAc(t);
    return [...diretorio().values()].filter((s) => s.k.includes(k) || semAc(s.nome).includes(n))
      .sort((a, b) => (b.k === k) - (a.k === k) || (b.k.startsWith(k)) - (a.k.startsWith(k)) || a.nome.localeCompare(b.nome, 'pt-BR'));
  }

  // ----- formulário: um servidor, vários dias -----
  let mnSeq = 0;
  const diaSem = (iso) => DIAS_SEM[new Date(iso + 'T12:00:00').getDay()];
  // Recesso: dia útil é feriado forense; sábado e domingo ficam como tal (igual à ficha em PDF). Não entra no cálculo.
  const tipoDoDia = (iso) => { const w = new Date(iso + 'T12:00:00').getDay(); return w === 6 ? ['SABADO', 'Sábado'] : w === 0 ? ['DOMINGO', 'Domingo'] : ['FERIADO', DIAS_SEM[w] + ' (FERIADO)']; };
  const proxDia = (iso) => { const d = new Date(iso + 'T12:00:00'); d.setDate(d.getDate() + 1); return d.toLocaleDateString('sv-SE'); };
  const novaLinha = (base = {}) => ({ id: ++mnSeq, data: '', e1: '', s1: '', e2: '', s2: '', conflito: '', ...base });
  const HORAS = [['e1', '1ª entrada'], ['s1', '1ª saída'], ['e2', '2ª entrada'], ['s2', '2ª saída']];

  function abrirManual() {
    man.aberto = true; man.sel = null; man.linhas = [novaLinha()]; man.verErros = false;
    const el = $('#manual');
    el.innerHTML = `<div class="manual-cab"><div><h2><svg class="ico"><use href="#i-clock"/></svg>Lançar ponto manualmente</h2>
        <p class="muted small">Os dias entram na lista abaixo e só vão para o banco quando você clicar em <b>Salvar no banco</b>.</p></div>
        <button type="button" class="btn sm icon-only" data-mn="fechar" title="Fechar" aria-label="Fechar"><svg class="ico"><use href="#i-x"/></svg></button></div>

      <section class="mn-passo"><h3><i>1</i>Servidor</h3>
        <div class="rz-grid">
          <label class="rz-f rz-w2">Matrícula ou nome<input type="search" id="mnBusca" placeholder="DF1234567 ou parte do nome" autocomplete="off" spellcheck="false"></label>
          <p class="esc-base rz-w2" id="mnInfo"></p>
          <div class="rz-w4" id="mnRes"></div>
          <label class="rz-f rz-w2">Nome<input type="text" id="mnNome" autocomplete="off"></label>
          <label class="rz-f rz-w2">Unidade<input type="text" id="mnUni" autocomplete="off"></label>
        </div></section>

      <section class="mn-passo"><h3><i>2</i>Dias trabalhados</h3>
        <div class="mn-dias">
          <div class="mn-cab" aria-hidden="true"><span>Data</span>${HORAS.map(([, r]) => `<span>${r}</span>`).join('')}<span class="num">Total</span><span></span></div>
          <div id="mnLinhas"></div>
        </div>
        <div class="mn-acoes">
          <button type="button" class="btn sm" data-mn="addDia" title="Novo dia com os mesmos horários do último, no dia seguinte">+ Adicionar dia</button>
          <button type="button" class="btn sm" data-mn="periodo" aria-expanded="false">Mesmo horário em vários dias</button>
          <span class="muted small">2ª entrada e 2ª saída só se houve intervalo.</span>
        </div>
        <div class="mn-per hidden" id="mnPer">
          <label class="rz-f">De<input type="date" id="mnDe"></label>
          <label class="rz-f">Até<input type="date" id="mnAte"></label>
          ${HORAS.map(([k, r]) => `<label class="rz-f">${r}<input type="time" id="mnP${k}"></label>`).join('')}
          <label class="check"><input type="checkbox" id="mnPulaFds"> Pular sábados e domingos</label>
          <button type="button" class="btn sm primary" data-mn="gerar">Preencher os dias</button>
        </div></section>

      <section class="mn-passo"><h3><i>3</i>Motivo <small class="muted">(opcional)</small></h3>
        <input type="text" class="mn-motivo" id="mnMotivo" maxlength="80" placeholder="ex.: relógio de ponto com defeito" aria-label="Motivo"></section>

      <div class="mn-rodape"><p id="mnResumo"></p>
        <div class="rz-bt"><button type="button" class="btn" data-mn="fechar">Cancelar</button><button type="button" class="btn primary" data-mn="add" id="mnAdd"><svg class="ico"><use href="#i-save"/></svg><span>Adicionar à lista</span></button></div></div>`;
    el.classList.remove('hidden'); $('#manualAbrir').classList.add('hidden');
    renderLinhas(); $('#mnBusca').focus(); atualizarBusca();
    // Quem tem a aba Servidores: carrega fichas, escala e base para achar o servidor pela matrícula (só leitura).
    if (temServidores() && !man.pronto && !man.carregando) {
      man.carregando = true; atualizarBusca();
      Promise.all([hist.length ? null : carregarHistorico(), Recesso.carregarDados()]).catch(() => {})
        .finally(() => { man.carregando = false; man.pronto = true; if (man.aberto) atualizarBusca(); });
    }
  }
  function fecharManual() {
    man.aberto = false; man.sel = null; man.linhas = [];
    const el = $('#manual'); el.classList.add('hidden'); el.innerHTML = ''; $('#manualAbrir').classList.remove('hidden');
  }

  // nome e unidade: preenche só se vazio ou se o valor foi posto aqui; nunca apaga o que a pessoa digitou
  function autoCampo(el, valor) {
    const atual = el.value.trim(), foiAuto = el.dataset.auto != null && atual === el.dataset.auto;
    if (valor) { if (!atual || foiAuto) { el.value = valor; el.dataset.auto = valor; } }
    else if (foiAuto) { el.value = ''; delete el.dataset.auto; }
  }
  function escolher(s) {
    man.sel = s;
    autoCampo($('#mnNome'), s ? s.nome : ''); autoCampo($('#mnUni'), s ? s.unidade : '');
  }
  function atualizarBusca() {
    if (!man.aberto) return;
    const q = $('#mnBusca').value, k = Folha.normMat(q), achados = buscarServidor(q);
    const exato = achados.find((s) => s.k === k);
    if (man.sel && man.sel.k !== k) escolher(null);
    if (exato && !man.sel) escolher(exato);
    const info = $('#mnInfo');
    if (man.sel) {
      const s = man.sel;
      info.className = 'esc-base rz-w2 ok';
      info.textContent = `✓ ${s.nome || 'Sem nome cadastrado'} · ${s.mat}${s.unidade ? ' · ' + s.unidade : ''}`;
    } else if (k.length >= 2 && !achados.length && !man.carregando) {
      info.className = 'esc-base rz-w2 sem';
      info.textContent = temServidores()
        ? 'Não encontrei esta matrícula nas fichas, na escala nem na base. Confira; se estiver certa, preencha o nome abaixo.'
        : 'Você não tem acesso à lista de servidores: confira a matrícula e preencha o nome abaixo.';
    } else { info.className = 'esc-base rz-w2'; info.textContent = man.carregando ? 'Carregando a lista de servidores...' : ''; }
    const lista = man.sel ? [] : achados.slice(0, 8);
    $('#mnRes').innerHTML = lista.length ? `<ul class="bs-lista">${lista.map((s) => `<li><button type="button" data-mnsel="${esc(s.k)}"><b>${esc(s.mat)}</b><span>${esc(s.nome || '—')}</span><em>${esc(s.unidade || '')}</em></button></li>`).join('')}</ul>${achados.length > 8 ? `<p class="conf-status">Mais ${achados.length - 8}: digite mais.</p>` : ''}` : '';
    checarConflitos();
  }

  // horários de um dia -> { vazia } | { erro } | { batidas:['07:00','13:00'], minutos }
  function lerBatidas(l) {
    const mi = Parser.hmToMin, { e1, s1, e2, s2 } = l;
    if (!l.data && !e1 && !s1 && !e2 && !s2) return { vazia: true };
    if (!l.data) return { erro: 'Informe a data.' };
    if (!e1 || !s1) return { erro: 'Informe a 1ª entrada e a 1ª saída.' };
    if (mi(s1) <= mi(e1)) return { erro: 'A 1ª saída precisa ser depois da 1ª entrada.' };
    const batidas = [e1, s1];
    if (e2 || s2) {
      if (!e2 || !s2) return { erro: 'Preencha a 2ª entrada e a 2ª saída, ou deixe as duas vazias.' };
      if (mi(e2) < mi(s1)) return { erro: 'A 2ª entrada precisa ser depois da 1ª saída.' };
      if (mi(s2) <= mi(e2)) return { erro: 'A 2ª saída precisa ser depois da 2ª entrada.' };
      batidas.push(e2, s2);
    }
    let minutos = 0; for (let i = 0; i < batidas.length; i += 2) minutos += mi(batidas[i + 1]) - mi(batidas[i]);
    return { batidas, minutos };
  }

  function renderLinhas() {
    $('#mnLinhas').innerHTML = man.linhas.map((l) => `<div class="mn-dia" data-row="${l.id}">
        <span class="mn-c mn-data" data-l="Data"><input type="date" data-k="data" value="${esc(l.data)}" aria-label="Data"></span>
        ${HORAS.map(([k, r]) => `<span class="mn-c" data-l="${r}"><input type="time" data-k="${k}" value="${esc(l[k])}" aria-label="${r}"></span>`).join('')}
        <span class="mn-tot" data-tot></span>
        <button type="button" class="btn sm danger icon-only" data-mnrem="${l.id}" title="Tirar este dia" aria-label="Tirar este dia"><svg class="ico"><use href="#i-trash"/></svg></button>
        <p class="mn-msg" data-msg></p></div>`).join('');
    atualizarLinhas();
  }
  // total, avisos e erros de cada dia + resumo do rodapé (sem redesenhar os campos, para não perder o foco)
  function atualizarLinhas() {
    if (!man.aberto) return;
    const vistos = new Map(); for (const l of man.linhas) if (l.data) vistos.set(l.data, (vistos.get(l.data) || 0) + 1);
    let nOk = 0, nErr = 0, min = 0;
    for (const l of man.linhas) {
      const row = $(`#mnLinhas [data-row="${l.id}"]`); if (!row) continue;
      const b = lerBatidas(l), rep = l.data && vistos.get(l.data) > 1;
      const erro = rep ? 'Esta data aparece mais de uma vez.' : b.erro;
      const mostra = !!erro && (man.verErros || rep || (l.e1 && l.s1) || ((l.e1 || l.s1) && !l.data));
      if (!b.vazia) { if (erro) nErr++; else { nOk++; min += b.minutos; } }
      row.querySelector('[data-tot]').innerHTML = b.batidas && !rep ? `<b>${hm(b.minutos)}</b>${l.data ? `<small>${esc(diaSem(l.data))}</small>` : ''}` : l.data ? `<b class="muted">—</b><small>${esc(diaSem(l.data))}</small>` : '<b class="muted">—</b>';
      const msg = row.querySelector('[data-msg]');
      msg.textContent = mostra ? erro : l.conflito ? '⚠ ' + l.conflito : '';
      row.classList.toggle('err', !!mostra); row.classList.toggle('warn', !mostra && !!l.conflito);
    }
    $('#mnResumo').innerHTML = nOk ? `<b>${nOk}</b> dia(s) · <b>${hm(min)}</b> no total${nErr ? ` · <span class="manual-err">${nErr} dia(s) para corrigir</span>` : ''}` : nErr ? `<span class="manual-err">${nErr} dia(s) para corrigir</span>` : '<span class="muted">Preencha a data e os horários de cada dia.</span>';
    $('#mnAdd span').textContent = nOk ? `Adicionar ${nOk} dia(s) à lista` : 'Adicionar à lista';
  }

  // Algum dos dias já existe para esta matrícula? (fichas salvas e fichas da lista). Só consulta, não grava nada.
  async function checarConflitos() {
    if (!man.aberto) return;
    const k = man.sel ? man.sel.k : Folha.normMat($('#mnBusca')?.value || ''), n = ++man.seqCheca;
    const datas = [...new Set(man.linhas.map((l) => l.data).filter(Boolean))], achou = new Map();
    if (k && datas.length) {
      const add = (iso, t) => { if (!achou.has(iso)) achou.set(iso, []); achou.get(iso).push(t); };
      for (const i of items) if (Folha.normMat(i.d.matricula) === k) for (const x of i.d.dias) if (datas.includes(x.data)) add(x.data, 'na lista abaixo');
      const cobre = hist.filter((f) => Folha.normMat(f.rf_servidores.matricula) === k && datas.some((iso) => f.periodo_inicio <= iso && iso <= f.periodo_fim));
      for (const f of cobre) {
        if (!diasCache.has(f.id)) { try { diasCache.set(f.id, await rpc('rf_dias', { p_token: token, p_folha: f.id })); } catch { continue; } }
        if (n !== man.seqCheca) return;   // a pessoa já mudou a data ou o servidor
        for (const d of diasCache.get(f.id) || []) if (datas.includes(d.dia)) add(d.dia, `já salvo (${hm(d.minutos)})`);
      }
    }
    if (n !== man.seqCheca || !man.aberto) return;
    for (const l of man.linhas) l.conflito = l.data && achou.has(l.data) ? `Dia ${achou.get(l.data).join(' e ')}: ao salvar, o que já existe é mantido e este dia é ignorado.` : '';
    atualizarLinhas();
  }

  function gerarPeriodo() {
    const de = $('#mnDe').value, ate = $('#mnAte').value, pula = $('#mnPulaFds').checked;
    const h = Object.fromEntries(HORAS.map(([k]) => [k, $('#mnP' + k).value]));
    if (!de || !ate) return toast('Informe as datas "De" e "Até".', 'err');
    if (ate < de) return toast('A data "Até" precisa ser igual ou depois de "De".', 'err');
    const teste = lerBatidas({ data: de, ...h }); if (teste.erro) return toast(teste.erro, 'err');
    const datas = []; for (let d = de; d <= ate && datas.length <= 40; d = proxDia(d)) { const w = new Date(d + 'T12:00:00').getDay(); if (!pula || (w !== 0 && w !== 6)) datas.push(d); }
    if (datas.length > 40) return toast('No máximo 40 dias de uma vez.', 'err');
    const ja = new Set(man.linhas.map((l) => l.data).filter(Boolean));
    const novas = datas.filter((d) => !ja.has(d)).map((d) => novaLinha({ data: d, ...h }));
    if (!novas.length) return toast('Esses dias já estão na lista.', 'err');
    man.linhas = [...man.linhas.filter((l) => !lerBatidas(l).vazia), ...novas].sort((a, b) => (a.data || '9').localeCompare(b.data || '9'));
    $('#mnPer').classList.add('hidden'); $('[data-mn="periodo"]').setAttribute('aria-expanded', 'false');
    renderLinhas(); checarConflitos();
    toast(`${novas.length} dia(s) preenchido(s). Confira e ajuste o que for diferente.`, 'ok');
  }

  function adicionarManual() {
    const q = $('#mnBusca').value.trim(), s = man.sel;
    const mat = s ? s.mat : Folha.normMat(q), nome = $('#mnNome').value.trim().replace(/\s+/g, ' '), unidade = $('#mnUni').value.trim();
    const motivo = $('#mnMotivo').value.trim().replace(/[\t\r\n]+/g, ' ');
    if (!mat) { $('#mnBusca').focus(); return toast('Informe a matrícula do servidor.', 'err'); }
    if (!/^[A-Z0-9]{4,20}$/.test(Folha.normMat(mat))) return toast('Matrícula inválida: use só letras e números, como DF1234567.', 'err');
    if (!nome) { $('#mnNome').focus(); return toast('Informe o nome do servidor.', 'err'); }
    const cheias = man.linhas.filter((l) => !lerBatidas(l).vazia);
    if (!cheias.length) return toast('Preencha pelo menos um dia.', 'err');
    const datas = cheias.map((l) => l.data);
    if (cheias.some((l) => lerBatidas(l).erro) || new Set(datas).size !== datas.length) { man.verErros = true; atualizarLinhas(); return toast('Confira os dias marcados em vermelho.', 'err'); }
    if (!s && !confirm(`A matrícula ${mat} não foi encontrada no sistema.\nConfira se está certa: ao salvar, ela será gravada como um servidor novo.\n\nAdicionar mesmo assim?`)) return;
    const conf = cheias.filter((l) => l.conflito);
    if (conf.length && !confirm(`${conf.length} dia(s) já existem para esta matrícula (${conf.map((l) => br(l.data)).join(', ')}).\nAo salvar, o que já existe é mantido e esses dias são ignorados.\n\nAdicionar mesmo assim?`)) return;
    const dias = cheias.map((l) => {
      const b = lerBatidas(l);
      return { dia: +l.data.slice(8, 10), data: l.data, rotulo: tipoDoDia(l.data)[1], tipo: tipoDoDia(l.data)[0], batidas: b.batidas, minutos: b.minutos, avisos: [] };
    }).sort((a, b) => a.data.localeCompare(b.data));
    const ini = dias[0].data, fim = dias[dias.length - 1].data, total = dias.reduce((a, x) => a + x.minutos, 0);
    const d = {
      matricula: mat, nome, unidade, periodo_inicio: ini, periodo_fim: fim, jornada: '', dias,
      total_min: total, excedente_min: null, avisos: [], paginas: 0,
      arquivo: `Lançamento manual ${br(ini)}${fim !== ini ? ' a ' + br(fim) : ''}${motivo ? ' - ' + motivo : ''}`,
    };
    items.push({ id: ++seq, status: 'novo', msg: '', aberto: false, sel: true, manual: true, d });
    renderImport();
    marcarDuplicados().then(renderImport).catch(() => {});
    toast(`${dias.length} dia(s) de ${primeiroNome(nome)} (${hm(total)}) na lista. Clique em "Salvar no banco" para gravar.`, 'ok');
    // pronto para o próximo servidor
    ['#mnBusca', '#mnNome', '#mnUni', '#mnMotivo'].forEach((q2) => { $(q2).value = ''; delete $(q2).dataset.auto; });
    man.sel = null; man.verErros = false; man.linhas = [novaLinha()];
    renderLinhas(); atualizarBusca(); $('#mnBusca').focus();
  }

  $('#btnManual').addEventListener('click', abrirManual);
  $('#manual').addEventListener('click', (e) => {
    const b = e.target.closest('[data-mn]'), sl = e.target.closest('[data-mnsel]'), rm = e.target.closest('[data-mnrem]');
    const a = b && b.dataset.mn;
    if (a === 'fechar') return fecharManual();
    if (a === 'add') return adicionarManual();
    if (a === 'gerar') return gerarPeriodo();
    if (a === 'periodo') {
      const p = $('#mnPer'), abrir = p.classList.contains('hidden'); p.classList.toggle('hidden', !abrir); b.setAttribute('aria-expanded', String(abrir));
      if (abrir) { const u = man.linhas[man.linhas.length - 1]; HORAS.forEach(([k]) => { if (!$('#mnP' + k).value && u[k]) $('#mnP' + k).value = u[k]; }); $('#mnDe').focus(); }
      return;
    }
    if (a === 'addDia') {
      const u = man.linhas[man.linhas.length - 1], data = u && u.data ? proxDia(u.data) : '';
      man.linhas.push(novaLinha({ data, e1: u?.e1 || '', s1: u?.s1 || '', e2: u?.e2 || '', s2: u?.s2 || '' }));
      renderLinhas(); checarConflitos(); $(`#mnLinhas [data-row="${man.linhas[man.linhas.length - 1].id}"] input`).focus();
      return;
    }
    if (rm) {
      man.linhas = man.linhas.filter((l) => l.id !== +rm.dataset.mnrem); if (!man.linhas.length) man.linhas = [novaLinha()];
      renderLinhas(); checarConflitos(); return;
    }
    if (sl) { const s = diretorio().get(sl.dataset.mnsel); if (s) { $('#mnBusca').value = s.mat; escolher(s); atualizarBusca(); $('#mnLinhas input').focus(); } }
  });
  $('#manual').addEventListener('input', (e) => {
    const t = e.target;
    if (t.id === 'mnBusca') return atualizarBusca();
    const row = t.closest('[data-row]'); if (!row || !t.dataset.k) return;
    const l = man.linhas.find((x) => x.id === +row.dataset.row); if (!l) return;
    l[t.dataset.k] = t.value;
    if (t.dataset.k === 'data') checarConflitos();
    atualizarLinhas();
  });
  $('#manual').addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' || !e.target.matches('input')) return;
    e.preventDefault();   // Enter não envia nada sozinho: evita adicionar à lista sem querer
    if (e.target.id === 'mnBusca') { const p = $('#mnRes [data-mnsel]'); if (p && !man.sel) p.click(); }
    else if (e.ctrlKey || e.metaKey) adicionarManual();
  });

  // ---------- servidores ----------
  const POR_PAGINA = 10;
  let pagina = 1;
  let aba = 'novas';
  const diaEnvio = (f) => new Date(f.criado_em).toLocaleDateString('sv-SE');
  let modalId = null;
  const abertaFolha = new Set();   // fichas com os dias expandidos (na janela)
  const diasCache = new Map();     // folha_id -> dias
  let ajuste = null;               // dia sendo ajustado na janela: { fid, dia, pares: [['07:00','13:00'], ...] }
  const MESES = ['Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho', 'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro'];
  const nomeMes = (ym) => `${MESES[+ym.slice(5, 7) - 1]}/${ym.slice(0, 4)}`;

  function preencherSelect(sel, vazio, opcoes) {   // opcoes: [[valor, rótulo]]
    const atual = sel.value;
    sel.innerHTML = `<option value="">${vazio}</option>` + opcoes.map(([v, t]) => `<option value="${esc(v)}">${esc(t)}</option>`).join('');
    sel.value = opcoes.some(([v]) => v === atual) ? atual : '';
  }

  async function carregarHistorico() {
    if (!token) return mostrarGate();
    let data;
    histEstado = 'carregando'; Recesso.aoCarregando();
    try { data = await rpc('rf_listar', { p_token: token }); }
    catch (err) { histEstado = 'erro'; Recesso.aoCarregando(); if (token) toast('Erro ao carregar do banco: ' + err.message); return; }
    hist = data; histEstado = 'ok';
    const meses = [...new Set(hist.map((f) => f.periodo_inicio.slice(0, 7)))].sort().reverse();
    preencherSelect($('#fMes'), 'Todos os meses', meses.map((m) => [m, nomeMes(m)]));
    const srvs = new Map(hist.map((f) => [f.rf_servidores.id, f.rf_servidores.nome]));
    preencherSelect($('#fServidor'), 'Todos os servidores', [...srvs].sort((a, b) => a[1].localeCompare(b[1], 'pt-BR')));
    const unis = [...new Set(hist.map((f) => f.rf_servidores.unidade).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'pt-BR'));
    preencherSelect($('#fUnidade'), 'Todas as unidades', unis.map((u) => [u, u]));
    const envios = [...new Set(hist.map(diaEnvio))].sort().reverse();
    preencherSelect($('#fEnvio'), 'Todas as datas', envios.map((d) => [d, br(d)]));
    renderServidores();
    if (modalId) renderModal();
    Recesso.aoAtualizar();
  }

  function filtrado(ignorarAba) {
    const mes = $('#fMes').value, sv = $('#fServidor').value, un = $('#fUnidade').value, env = $('#fEnvio').value;
    const q = semAc($('#fBusca').value), qd = q.replace(/\D/g, '');
    const bate = (s) => !q || semAc(s.nome).includes(q) || semAc(s.unidade).includes(q) || semAc(s.matricula).includes(q.replace(/\s/g, '')) || (qd.length >= 3 && String(s.matricula || '').replace(/\D/g, '').includes(qd));
    return hist.filter((f) => (!mes || f.periodo_inicio.startsWith(mes)) && (!sv || f.rf_servidores.id === sv)
      && (!un || f.rf_servidores.unidade === un) && (!env || diaEnvio(f) === env) && bate(f.rf_servidores)
      && (ignorarAba || aba === 'todas' || (aba === 'novas') === !f.exportada_em));
  }

  function agrupado(folhas) {
    const m = new Map();
    for (const f of folhas) {
      const s = f.rf_servidores;
      const x = m.get(s.id) || { ...s, folhas: [], total: 0, envio: '' };
      x.folhas.push(f); x.total += f.total_minutos; if (f.criado_em > x.envio) x.envio = f.criado_em; m.set(s.id, x);
    }
    // mais recentemente enviados primeiro; empate: ordem alfabética
    return [...m.values()].sort((a, b) => b.envio.localeCompare(a.envio) || a.nome.localeCompare(b.nome, 'pt-BR'));
  }

  function numerosPagina(total) {
    if (total <= 7) return Array.from({ length: total }, (_, i) => i + 1);
    const set = new Set([1, total, pagina - 1, pagina, pagina + 1]);
    return [...set].filter((n) => n >= 1 && n <= total).sort((a, b) => a - b);
  }

  function renderServidores() {
    const l = filtrado(), grupos = agrupado(l);
    const paginas = Math.max(1, Math.ceil(grupos.length / POR_PAGINA));
    pagina = Math.min(pagina, paginas);
    for (const id of [...histSel]) if (!grupos.some((g) => g.id === id)) histSel.delete(id);   // só marcados visíveis no filtro
    const ini = (pagina - 1) * POR_PAGINA, vis = grupos.slice(ini, ini + POR_PAGINA);

    $('#srvLista').innerHTML = vis.map((s) => `<tr>
      <td class="chk"><input type="checkbox" data-ssel="${s.id}" ${histSel.has(s.id) ? 'checked' : ''}></td>
      <td data-l="Matrícula">${esc(s.matricula)}</td>
      <td class="nome"><a href="#" data-view="${s.id}">${esc(s.nome)}</a></td>
      <td data-l="Unidade">${esc(s.unidade)}</td><td class="ctr" data-l="Fichas">${s.folhas.length}</td><td class="ctr" data-l="Horas">${hm(s.total)}</td>
      <td class="ctr small" data-l="Enviado em">${br(diaEnvio({ criado_em: s.envio }))}</td>
      <td class="ctr act"><div class="acoes"><button class="btn sm view" data-view="${s.id}"><svg class="ico"><use href="#i-eye"/></svg><span>Exibir servidor</span></button>
        <button class="btn sm danger icon-only" data-excl="${s.id}" title="Excluir ${s.folhas.length} ficha(s) deste servidor${aba === 'todas' && !$('#fMes').value && !$('#fEnvio').value ? '' : ' (conforme o filtro atual)'}"><svg class="ico"><use href="#i-trash"/></svg></button></div></td></tr>`).join('')
      || `<tr><td colspan="8" class="vazio">${$('#fBusca').value.trim() ? 'Nenhuma ficha ' + (aba === 'novas' ? 'nova ' : aba === 'exportadas' ? 'exportada ' : '') + 'encontrada para <b>' + esc($('#fBusca').value.trim()) + '</b>.' + (aba !== 'todas' && filtrado(true).length ? ` Há ${filtrado(true).length} na aba <b>Todas</b>.` : '') : aba === 'novas' ? 'Nenhuma ficha nova. Tudo já foi exportado.' : 'Nenhuma ficha para este filtro.'}</td></tr>`;

    const cn = filtrado(true);
    const nNovas = cn.filter((f) => !f.exportada_em).length;
    $('#cNovas').textContent = nNovas; $('#cNovas').classList.toggle('tem', nNovas > 0);
    $('#cExp').textContent = cn.length - nNovas; $('#cTodas').textContent = cn.length;
    document.querySelectorAll('#abas button').forEach((b) => b.classList.toggle('on', b.dataset.aba === aba));
    $('#hSelTodos').checked = grupos.length > 0 && grupos.every((g) => histSel.has(g.id));
    $('#histResumo').textContent = `${grupos.length} servidor(es) • ${l.length} ficha(s) • ${hm(l.reduce((a, f) => a + f.total_minutos, 0))} no total`;
    $('#btnExcluirSel').classList.toggle('hidden', !histSel.size);
    $('#btnExcluirSel span').textContent = `Excluir fichas (${histSel.size} marcado(s))`;
    $('#btnHistTxt span').textContent =histSel.size ? `Exportar TXT (${histSel.size} marcado(s))` : 'Exportar TXT (todos do filtro)';

    $('#pagInfo').textContent = grupos.length ? `Mostrando ${ini + 1} a ${ini + vis.length} de ${grupos.length} resultados` : 'Nenhum resultado';
    const nums = numerosPagina(paginas); let ant = 0, h = `<button class="pg" data-pg="${pagina - 1}" ${pagina === 1 ? 'disabled' : ''}><svg class="ico"><use href="#i-chev-l"/></svg></button>`;
    for (const n of nums) { if (ant && n - ant > 1) h += '<span class="pg" style="border:0;background:none">…</span>'; h += `<button class="pg ${n === pagina ? 'on' : ''}" data-pg="${n}">${n}</button>`; ant = n; }
    h += `<button class="pg" data-pg="${pagina + 1}" ${pagina === paginas ? 'disabled' : ''}><svg class="ico"><use href="#i-chev-r"/></svg></button>`;
    $('#pagBtns').innerHTML = h;
  }

  document.querySelectorAll('#abas button').forEach((b) => b.addEventListener('click', () => { aba = b.dataset.aba; histSel.clear(); pagina = 1; renderServidores(); }));
  ['#fMes', '#fServidor', '#fUnidade', '#fEnvio'].forEach((q) => $(q).addEventListener('change', () => { pagina = 1; renderServidores(); }));
  $('#fBusca').addEventListener('input', () => { pagina = 1; renderServidores(); });
  $('#fBusca').addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.target.value = ''; pagina = 1; renderServidores(); } });
  $('#btnAtualizar').addEventListener('click', () => { carregarHistorico(); toast('Dados atualizados.'); });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'F5' && !$('#srvConteudo').classList.contains('hidden') && !$('#tab-servidores').classList.contains('hidden')) { e.preventDefault(); $('#btnAtualizar').click(); }
    if (e.key === 'Escape') { if (ajuste && modalId) { ajuste = null; renderModal(); } else fecharModal(); }   // com um ajuste aberto, Esc só cancela o ajuste
  });
  $('#pagBtns').addEventListener('click', (e) => { const b = e.target.closest('[data-pg]'); if (b && !b.disabled) { pagina = +b.dataset.pg; renderServidores(); } });
  $('#srvLista').addEventListener('change', (e) => {
    if (!e.target.matches('[data-ssel]')) return;
    e.target.checked ? histSel.add(e.target.dataset.ssel) : histSel.delete(e.target.dataset.ssel);
    renderServidores();
  });
  $('#hSelTodos').addEventListener('change', (e) => {
    agrupado(filtrado()).forEach((g) => (e.target.checked ? histSel.add(g.id) : histSel.delete(g.id)));
    renderServidores();
  });
  $('#srvLista').addEventListener('click', (e) => {
    const v = e.target.closest('[data-view]'); if (v) { e.preventDefault(); abrirModal(v.dataset.view); }
    const x = e.target.closest('[data-excl]');
    if (x) { const g = agrupado(filtrado()).find((s) => s.id === x.dataset.excl); if (g) excluirFichas(g.folhas.map((f) => f.id), `${g.folhas.length} ficha(s) de ${g.nome}`); }
  });
  $('#btnExcluirSel').addEventListener('click', () => {
    const fs = filtrado().filter((f) => histSel.has(f.rf_servidores.id));
    excluirFichas(fs.map((f) => f.id), `${fs.length} ficha(s) de ${histSel.size} servidor(es) marcado(s)`);
  });
  async function excluirFichas(ids, desc) {
    if (!ids.length) return toast('Nada para excluir.');
    const ok = await confirmarComSenha({
      titulo: 'Excluir fichas', texto: `Você vai excluir <b>${esc(desc)}</b>. As fichas serão apagadas do banco e não dá para desfazer.`,
      acao: (senha) => rpc('rf_excluir_folhas', { p_token: token, p_ids: ids, p_senha: senha }),
    });
    if (!ok) return;
    histSel.clear(); toast(`${ok.qtd ?? ids.length} ficha(s) excluída(s).`, 'ok'); carregarHistorico();
  }

  // Janela "digite sua senha para excluir". Fica aberta até acertar a senha ou cancelar.
  // acao(senha) deve devolver {ok, erro}; resolve com o resultado ou null se cancelou.
  const AVISO_RASTREIO = '<p class="aviso-rastreio">⚠ Esta ação é rastreada: a sua matrícula, a data e a hora ficam gravadas no sistema.</p>';
  function confirmarComSenha({ titulo, texto, acao, botao = 'Excluir definitivamente', andamento = 'Excluindo...', perigo = true, rastreio = AVISO_RASTREIO }) {
    return new Promise((resolve) => {
      const ov = $('#modalSenha'), corpo = $('#senhaCorpo');
      corpo.innerHTML = `<form id="sForm" class="adm-gate">
        <div class="adm-icone ${perigo ? 'perigo' : ''}"><svg class="ico"><use href="#${perigo ? 'i-trash' : 'i-lock'}"/></svg></div>
        <h2>${titulo}</h2><p class="adm-sub">${texto}</p>${rastreio}
        ${campoSenha('sSenha', 'Digite a sua senha para confirmar', 'current-password')}
        <button class="btn ${perigo ? 'danger-solid' : 'primary'}" type="submit" data-rot="${botao}">${botao}</button>
        <button class="btn adm-cancelar" type="button" id="sCancelar">Cancelar</button>
        <p class="msg" id="sMsg" role="alert"></p></form>`;
      ov.classList.remove('hidden'); $('#sSenha').focus();
      const fechar = (v) => { ov.classList.add('hidden'); corpo.innerHTML = ''; ov.removeEventListener('mousedown', fora); document.removeEventListener('keydown', esc_, true); resolve(v); };
      const fora = (e) => { if (e.target === ov) fechar(null); };
      const esc_ = (e) => { if (e.key === 'Escape') { e.stopImmediatePropagation(); fechar(null); } };
      ov.addEventListener('mousedown', fora); document.addEventListener('keydown', esc_, true);
      $('#sCancelar').onclick = () => fechar(null);
      $('#sForm').onsubmit = async (e) => {
        e.preventDefault();
        const btn = e.target.querySelector('button[type=submit]'), senha = $('#sSenha').value;
        const erro = (m) => {
          const el = $('#sMsg'); el.className = 'msg err'; el.innerHTML = caixaAviso(m, 'err');
          const f = $('#sForm'); f.classList.remove('shake'); void f.offsetWidth; f.classList.add('shake'); $('#sSenha').focus(); $('#sSenha').select();
        };
        if (!senha) return erro('Digite a sua senha.');
        carregando(btn, true, andamento);
        try {
          const r = await acao(senha);
          if (r && r.ok) return fechar(r);
          carregando(btn, false); erro(r?.erro || 'Não foi possível concluir.');
        } catch (err) {
          if (/^Sessão expirada/.test(err.message)) return fechar(null);   // o aviso e a tela de login já foram mostrados
          carregando(btn, false); erro('Erro: ' + err.message);
        }
      };
    });
  }

  // Pede a senha antes de uma alteração. O banco só aceita a alteração depois desta liberação.
  async function liberar(acao, titulo, texto, detalhe, perigo = false) {
    const ok = await confirmarComSenha({
      titulo, texto, perigo, botao: 'Confirmar', andamento: 'Conferindo...',
      acao: (senha) => rpc('rf_liberar', { p_token: token, p_senha: senha, p_acao: acao, p_detalhe: detalhe }),
    });
    return !!ok;
  }

  // ----- exportação -----
  // TXT de pagamento, no mesmo layout da aba Conferência (um arquivo por mês).
  async function baixarFichas(ids) {
    if (!ids.length) return toast('Nada para exportar.');
    let r;
    try { toast('Calculando...'); r = await Recesso.exportarPagamento(ids); }
    catch (err) { return toast('Não consegui gerar o TXT: ' + err.message, 'err'); }
    if (r.comErro.length && !confirm(`Ficarão FORA do TXT:\n\n${r.comErro.slice(0, 12).map((x) => `${x.mat} ${x.nome}: ${x.msg}`).join('\n')}${r.comErro.length > 12 ? `\n... e mais ${r.comErro.length - 12}` : ''}\n\nGerar assim mesmo?`)) return;
    if (r.fora.length && !confirm(Recesso.textoFora(r.fora))) return;
    if (!r.arquivos.length) return toast('Nenhum pagamento a lançar: só compensação, sem horas em pecúnia ou fora do TXT.', 'err');
    r.arquivos.forEach((a, i) => setTimeout(() => Txt.baixar(a.nome, a.txt, true), 450 * i));
    const fora = new Set(r.comErro.map((x) => x.mat));
    const feitas = hist.filter((f) => ids.includes(f.id) && !fora.has(Folha.normMat(f.rf_servidores.matricula)));
    const aviso = `TXT gerado (${r.arquivos.map((a) => a.nome).join(', ')})${r.teste ? ' — MODO TESTE, não vale para o Oracle' : ''}.`;
    const novas = feitas.filter((f) => !f.exportada_em).map((f) => f.id);
    try {
      await rpc('rf_exportar', { p_token: token, p_ids: feitas.map((f) => f.id), p_nome: r.arquivos.map((a) => a.nome).join(', ') });   // registra a exportação
      if (novas.length) await rpc('rf_marcar', { p_token: token, p_ids: novas, p_exportada: true });
    } catch (err) { return toast('TXT gerado, mas não consegui marcar como exportada: ' + err.message, 'err'); }
    toast(aviso, 'ok');
    if (novas.length) { histSel.clear(); carregarHistorico(); }
  }

  $('#btnHistTxt').addEventListener('click', () => {
    const l = filtrado();
    baixarFichas((histSel.size ? l.filter((f) => histSel.has(f.rf_servidores.id)) : l).map((f) => f.id));
  });
  $('#btnCsv').addEventListener('click', () => {
    const linhas = ['matricula;nome;unidade;fichas;total_hhmm'];
    for (const s of agrupado(filtrado())) linhas.push([s.matricula, s.nome, s.unidade ?? '', s.folhas.length, hm(s.total)].join(';'));
    Txt.baixar('totais_servidores.csv', '\ufeff' + linhas.join('\r\n'));
  });

  // ----- ajuste de um dia já salvo (corrigir horários ou remover o dia) -----
  const AVISO_AJUSTE = '<p class="aviso-rastreio">⚠ Este ajuste fica registrado no banco de dados (sua matrícula, a data, a hora e os horários de antes e de depois) para possível consulta, se necessário.</p>';
  const paresDe = (b) => { const o = []; for (let i = 0; i < (b || []).length; i += 2) o.push([b[i] || '', b[i + 1] || '']); return o.length ? o : [['', '']]; };
  // pares digitados -> { batidas, minutos } | { erro }. Períodos totalmente vazios são ignorados.
  function lerAjuste(pares) {
    const mi = Parser.hmToMin, usados = pares.filter((p) => p[0] || p[1]);
    if (!usados.length) return { erro: 'Informe pelo menos uma entrada e uma saída (ou use “Remover este dia”).' };
    const batidas = []; let minutos = 0, ult = -1;
    for (let i = 0; i < usados.length; i++) {
      const [e, s] = usados[i], n = `${i + 1}º período`;
      if (!e || !s) return { erro: `Preencha a entrada e a saída do ${n}.` };
      if (mi(e) < ult) return { erro: `A entrada do ${n} precisa ser depois da saída anterior.` };
      if (mi(s) <= mi(e)) return { erro: `A saída do ${n} precisa ser depois da entrada.` };
      batidas.push(e, s); minutos += mi(s) - mi(e); ult = mi(s);
    }
    return { batidas, minutos };
  }
  const ajTotalTxt = () => { const r = lerAjuste(ajuste ? ajuste.pares : []); return r.erro ? '—' : hm(r.minutos); };
  const txtBatidas = (b, min) => `${(b || []).length ? b.join(' ') : 'sem batidas'} (${hm(min)})`;
  async function rpcAjuste(args) {
    try { return await rpc('rf_ajustar_dia', { p_token: token, ...args }); }
    catch (err) {
      if (/rf_ajustar_dia|could not find the function|schema cache/i.test(err.message)) return { ok: false, erro: 'O ajuste ainda não foi instalado no banco: falta rodar o arquivo sql/rf_ajustar_dia.sql no Supabase.' };
      throw err;
    }
  }
  async function depoisDoAjuste(fid, msg) {
    ajuste = null; diasCache.delete(fid);
    await carregarDias(fid); toast(msg, 'ok'); await carregarHistorico();
    if (modalId) renderModal();
  }

  // ----- janela do servidor -----
  function abrirModal(id) { modalId = id; $('#modal').classList.remove('hidden'); document.body.style.overflow = 'hidden'; renderModal(); }
  function fecharModal() { modalId = null; ajuste = null; $('#modal').classList.add('hidden'); document.body.style.overflow = ''; }
  $('#mFechar').addEventListener('click', fecharModal);
  $('#modal').addEventListener('mousedown', (e) => { if (e.target.id === 'modal') fecharModal(); });

  function renderModal() {
    const folhas = hist.filter((f) => f.rf_servidores.id === modalId).sort((a, b) => b.periodo_inicio.localeCompare(a.periodo_inicio));
    if (!folhas.length) return fecharModal();
    const s = folhas[0].rf_servidores;
    const total = folhas.reduce((a, f) => a + f.total_minutos, 0);
    const dias = folhas.reduce((a, f) => a + (f.rf_folha_dias[0]?.count ?? 0), 0);
    const diaSemana = (iso) => { const t = new Date(iso + 'T12:00:00').toLocaleDateString('pt-BR', { weekday: 'long' }); return t.charAt(0).toUpperCase() + t.slice(1).replace(/-feira$/, ''); };
    const tipoDia = (x) => /FERIAD/i.test(x.rotulo || '') ? '<span class="badge b-new">Feriado</span>'
      : new Date(x.dia + 'T12:00:00').getDay() === 6 ? '<span class="badge b-info">Sábado</span>'
      : new Date(x.dia + 'T12:00:00').getDay() === 0 ? '<span class="badge b-warn">Domingo</span>' : '';
    const pares = (b) => { const o = []; for (let i = 0; i < (b || []).length; i += 2) o.push(`<span class="par">${esc(b[i])}<i>→</i>${b[i + 1] ? esc(b[i + 1]) : '<em>?</em>'}</span>`); return o.join(''); };
    const diasHtml = (fid) => {
      const d = diasCache.get(fid);
      if (!d) return '<div class="f-dias muted">Carregando dias...</div>';
      const editando = (x) => ajuste && ajuste.fid === fid && ajuste.dia === x.dia;
      return `<div class="f-dias"><table class="dias"><thead><tr><th>Data</th><th class="dsem">Dia</th><th class="dtipo">Tipo</th><th>Batidas</th><th class="num">Horas</th><th class="aj-th"><span class="sr-only">Ajustar</span></th></tr></thead><tbody>
        ${d.map((x) => `<tr class="${editando(x) ? 'aj-ativo' : ''}"><td class="dt">${br(x.dia)}<small class="dt-sem">${diaSemana(x.dia)} ${tipoDia(x)}</small></td><td class="dsem">${diaSemana(x.dia)}</td><td class="dtipo">${tipoDia(x)}</td><td>${pares(x.batidas)}</td><td class="num"><b>${hm(x.minutos)}</b></td>
          <td class="aj-td">${editando(x) ? '' : `<button class="btn sm aj-btn" data-ajd="${fid}|${x.dia}" title="Corrigir os horários ou remover este dia"><svg class="ico"><use href="#i-edit"/></svg><span>Ajustar</span></button>`}</td></tr>
          ${editando(x) ? `<tr class="aj-linha"><td colspan="6">${editorAjuste(x, d.length)}</td></tr>` : ''}`).join('')}
        </tbody><tfoot><tr><td>Total de ${d.length} dia(s)</td><td class="dsem"></td><td class="dtipo"></td><td></td><td class="num">${hm(d.reduce((a, x) => a + x.minutos, 0))}</td><td></td></tr></tfoot></table></div>`;
    };
    const editorAjuste = (x, nDias) => `<div class="aj-box" role="group" aria-label="Ajustar ${br(x.dia)}">
      <div class="aj-tit"><b>Ajustar ${br(x.dia)} · ${diaSemana(x.dia)}</b><span>Hoje no banco: ${pares(x.batidas) || '<em>sem batidas</em>'} <b>${hm(x.minutos)}</b></span></div>
      <div class="aj-pares">${ajuste.pares.map((p, i) => `<div class="aj-par"><span class="aj-rot">${i + 1}º período</span>
        <input type="time" data-ajk="${i}-0" value="${esc(p[0])}" aria-label="Entrada do ${i + 1}º período"><i>→</i><input type="time" data-ajk="${i}-1" value="${esc(p[1])}" aria-label="Saída do ${i + 1}º período">
        ${ajuste.pares.length > 1 ? `<button type="button" class="btn sm icon-only aj-menos" data-ajmenos="${i}" title="Tirar este período" aria-label="Tirar o ${i + 1}º período">×</button>` : ''}</div>`).join('')}
        ${ajuste.pares.length < 6 ? '<button type="button" class="btn sm aj-mais" data-ajmais>+ Período</button>' : ''}</div>
      <div class="aj-res"><span>Novo total do dia: <b id="ajTotal">${ajTotalTxt()}</b></span><p class="aj-msg" id="ajMsg" role="alert"></p></div>
      ${AVISO_AJUSTE}
      <div class="aj-acoes">${nDias > 1 ? '<button type="button" class="btn sm danger" data-ajrem>Remover este dia</button>' : '<span class="muted small">Único dia da ficha: para tirá-lo, exclua a ficha.</span>'}
        <div class="spacer"></div><button type="button" class="btn sm" data-ajcanc>Cancelar</button><button type="button" class="btn sm primary" data-ajsalvar>Salvar ajuste</button></div></div>`;
    $('#mCorpo').innerHTML = `
      <div class="m-head"><h2>${esc(s.nome)}</h2><p>${esc(s.matricula)} · ${esc(s.unidade)}</p></div>
      <div class="m-stats">
        <div class="stat"><b>${folhas.length}</b><span>ficha(s) enviada(s)</span></div>
        <div class="stat"><b>${dias}</b><span>dia(s) trabalhado(s)</span></div>
        <div class="stat"><b>${hm(total)}</b><span>horas no total</span></div>
      </div>
      <div class="m-actions">
        <button class="btn primary" data-stxt="${s.id}"><svg class="ico"><use href="#i-download"/></svg>Exportar TXT do servidor</button>
        <div class="spacer"></div>
        <button class="btn danger" data-delsrv="${s.id}"><svg class="ico"><use href="#i-trash"/></svg>Excluir servidor</button>
      </div>
      <div class="fichas">
        ${folhas.map((f) => { const aberta = abertaFolha.has(f.id), n = f.rf_folha_dias[0]?.count ?? 0; return `
        <article class="ficha ${aberta ? 'aberta' : ''}">
          <div class="f-topo">
            <button class="f-toggle" data-tfolha="${f.id}" aria-expanded="${aberta}" title="${aberta ? 'Recolher dias' : 'Ver dias'}"><svg class="ico"><use href="#i-chev-r"/></svg></button>
            <div class="f-per" data-tfolha="${f.id}"><b>${periodo(f.periodo_inicio, f.periodo_fim)}</b>
              <span>Enviada em ${new Date(f.criado_em).toLocaleDateString('pt-BR')}${f.enviado_por ? ' por ' + esc(f.enviado_por) : ''} · ${esc(f.arquivo_nome)}</span></div>
            <div class="f-num"><span><b>${n}</b>dias</span><span><b>${hm(f.total_minutos)}</b>horas</span></div>
            ${f.exportada_em ? `<span class="badge b-ok">Exportada ${new Date(f.exportada_em).toLocaleDateString('pt-BR')}</span>` : '<span class="badge b-new">Nova</span>'}
            <div class="acoes">
              <button class="btn sm" data-tog="${f.id}" title="${f.exportada_em ? 'Voltar para Novas' : 'Marcar como exportada'}">${f.exportada_em ? 'Marcar nova' : 'Marcar exportada'}</button>
              <button class="btn sm" data-ftxt="${f.id}" title="Exportar TXT desta ficha"><svg class="ico"><use href="#i-download"/></svg>TXT</button>
              <button class="btn sm danger icon-only" data-del="${f.id}" title="Excluir ficha"><svg class="ico"><use href="#i-trash"/></svg></button>
            </div>
          </div>
          ${aberta ? diasHtml(f.id) : ''}
        </article>`; }).join('')}
      </div>`;
  }

  async function carregarDias(fid) {
    if (diasCache.has(fid)) return;
    try { diasCache.set(fid, await rpc('rf_dias', { p_token: token, p_folha: fid })); }
    catch (err) { toast('Erro: ' + err.message); }
  }

  // horários digitados no ajuste: guarda no estado e atualiza o total sem redesenhar (não perde o foco)
  $('#mCorpo').addEventListener('input', (e) => {
    const k = e.target.dataset.ajk; if (!k || !ajuste) return;
    const [i, j] = k.split('-').map(Number); if (ajuste.pares[i]) ajuste.pares[i][j] = e.target.value;
    const t = $('#ajTotal'); if (t) t.textContent = ajTotalTxt();
    const m = $('#ajMsg'); if (m) m.textContent = '';
  });
  $('#mCorpo').addEventListener('click', async (e) => {
    const tf = e.target.closest('[data-tfolha]'), ft = e.target.closest('[data-ftxt]'), st = e.target.closest('[data-stxt]');
    const del = e.target.closest('[data-del]'), dsrv = e.target.closest('[data-delsrv]');
    // ajuste de dia
    const ajd = e.target.closest('[data-ajd]');
    if (ajd) {
      const [fid, dia] = ajd.dataset.ajd.split('|'), x = (diasCache.get(fid) || []).find((d) => d.dia === dia);
      if (!x) return;
      ajuste = { fid, dia, pares: paresDe(x.batidas) }; renderModal();
      return $('#mCorpo [data-ajk="0-0"]')?.focus();
    }
    if (ajuste && e.target.closest('[data-ajcanc]')) { ajuste = null; return renderModal(); }
    if (ajuste && e.target.closest('[data-ajmais]')) { ajuste.pares.push(['', '']); renderModal(); return $(`#mCorpo [data-ajk="${ajuste.pares.length - 1}-0"]`)?.focus(); }
    const ajm = ajuste && e.target.closest('[data-ajmenos]');
    if (ajm) { ajuste.pares.splice(+ajm.dataset.ajmenos, 1); return renderModal(); }
    if (ajuste && (e.target.closest('[data-ajsalvar]') || e.target.closest('[data-ajrem]'))) {
      const remover = !!e.target.closest('[data-ajrem]'), { fid, dia } = ajuste;
      const x = (diasCache.get(fid) || []).find((d) => d.dia === dia), nome = hist.find((f) => f.id === fid)?.rf_servidores?.nome || '';
      if (!x) return;
      const antes = txtBatidas(x.batidas, x.minutos);
      if (remover) {
        const ok = await confirmarComSenha({
          titulo: 'Remover dia da ficha', perigo: true, botao: 'Remover dia', andamento: 'Removendo...', rastreio: AVISO_AJUSTE,
          texto: `<b>${esc(nome)}</b> · ${br(dia)}<br>O dia <b>${esc(antes)}</b> sai da ficha, e as horas da ficha são recalculadas. A ficha volta para “Novas”.`,
          acao: (senha) => rpcAjuste({ p_folha: fid, p_dia: dia, p_batidas: null, p_remover: true, p_senha: senha }),
        });
        if (ok) await depoisDoAjuste(fid, `Dia ${br(dia)} removido da ficha.`);
        return;
      }
      const r = lerAjuste(ajuste.pares);
      if (r.erro) { const m = $('#ajMsg'); if (m) m.textContent = r.erro; return; }
      if (r.batidas.join(' ') === (x.batidas || []).join(' ') && r.minutos === x.minutos) { const m = $('#ajMsg'); if (m) m.textContent = 'Nada mudou: os horários estão iguais aos do banco.'; return; }
      const ok = await confirmarComSenha({
        titulo: 'Ajustar dia', perigo: false, botao: 'Salvar ajuste', andamento: 'Salvando...', rastreio: AVISO_AJUSTE,
        texto: `<b>${esc(nome)}</b> · ${br(dia)}<br>Antes: <b>${esc(antes)}</b><br>Depois: <b>${esc(txtBatidas(r.batidas, r.minutos))}</b><br>A ficha volta para “Novas”.`,
        acao: (senha) => rpcAjuste({ p_folha: fid, p_dia: dia, p_batidas: r.batidas, p_remover: false, p_senha: senha }),
      });
      if (ok) await depoisDoAjuste(fid, `Dia ${br(dia)} ajustado: ${hm(r.minutos)}.`);
      return;
    }
    if (tf) {
      e.preventDefault(); const id = tf.dataset.tfolha;
      if (abertaFolha.has(id)) { abertaFolha.delete(id); if (ajuste?.fid === id) ajuste = null; renderModal(); }
      else { abertaFolha.add(id); renderModal(); await carregarDias(id); renderModal(); }
    }
    const tg = e.target.closest('[data-tog]');
    if (tg) {
      const f = hist.find((x) => x.id === tg.dataset.tog);
      try { await rpc('rf_marcar', { p_token: token, p_ids: [f.id], p_exportada: !f.exportada_em }); }
      catch (err) { return toast('Erro: ' + err.message); }
      carregarHistorico();
    }
    if (ft) baixarFichas([ft.dataset.ftxt]);
    if (st) baixarFichas(hist.filter((f) => f.rf_servidores.id === st.dataset.stxt).map((f) => f.id));
    if (del) {
      const ok = await confirmarComSenha({
        titulo: 'Excluir ficha', texto: 'Esta ficha será apagada do banco e não dá para desfazer.',
        acao: (senha) => rpc('rf_excluir_folhas', { p_token: token, p_ids: [del.dataset.del], p_senha: senha }),
      });
      if (ok) { toast('Ficha excluída.', 'ok'); carregarHistorico(); }
    }
    if (dsrv) {
      const ok = await confirmarComSenha({
        titulo: 'Excluir servidor', texto: 'O servidor e <b>todas as fichas dele</b> serão apagados e não dá para desfazer.',
        acao: (senha) => rpc('rf_excluir_servidor', { p_token: token, p_id: dsrv.dataset.delsrv, p_senha: senha }),
      });
      if (ok) { histSel.delete(dsrv.dataset.delsrv); fecharModal(); toast('Servidor excluído.', 'ok'); carregarHistorico(); }
    }
  });

  // ---------- acesso à aba Servidores (matrícula autorizada + senha própria) ----------
  const gate = { etapa: 'matricula', matricula: '', aviso: null };
  const IDLE_MS = 30 * 60 * 1000;
  let idleT;

  function resetIdle() {
    clearTimeout(idleT);
    if (token) idleT = setTimeout(() => semSessao('Sessão encerrada por inatividade. Entre novamente.', 'info'), IDLE_MS);
  }
  ['click', 'keydown', 'scroll'].forEach((ev) => document.addEventListener(ev, resetIdle, { passive: true }));

  // Sem login nada do sistema aparece: só esta tela.
  function mostrarGate(msg, tipo) {
    fecharModal();
    document.querySelectorAll('.pane').forEach((p) => p.classList.add('hidden'));
    ['#menu', '#quem', '#btnSairTopo'].forEach((q) => $(q).classList.add('hidden'));
    document.body.classList.add('no-login');
    $('#gate').classList.remove('hidden');
    renderGate(msg, tipo);
  }
  function semSessao(msg, tipo) {
    token = null; clearTimeout(idleT);
    ['rf_token', 'rf_nome', 'rf_mat', 'rf_srv'].forEach((k) => sessionStorage.removeItem(k));
    $('#fBusca').value = '';
    hist = []; histEstado = 'nao'; histSel.clear(); items = []; renderImport(); diasCache.clear(); gate.etapa = 'matricula'; Recesso.limpar();
    fecharManual(); man.pronto = false;
    gate.aviso = msg ? { msg, tipo: tipo || 'info' } : null;
    mostrarGate();
  }
  // Depois do login: monta o que a matrícula pode usar.
  function abrirApp() {
    const srv = temServidores();
    document.body.classList.remove('no-login');
    $('#gate').classList.add('hidden'); $('#menu').classList.remove('hidden');
    const aba = document.querySelector('.tab[data-tab=servidores]');
    aba.classList.toggle('travada', !srv); aba.title = srv ? '' : 'Acesso restrito: peça ao administrador';
    aba.querySelector('use').setAttribute('href', srv ? '#i-clock' : '#i-lock');
    $('#substituir').closest('label').classList.toggle('hidden', !srv); if (!srv) { $('#substituir').checked = false; Recesso.limpar(); hist = []; histEstado = 'nao'; }
    const nome = String(sessionStorage.getItem('rf_nome') || '').trim().split(/\s+/);
    $('#quemIni').textContent = ((nome[0] || '?')[0] + (nome.length > 1 ? nome[nome.length - 1][0] : '')).toUpperCase();
    $('#quemNome').textContent = primeiroNome(nome[0]); $('#quemMat').textContent = sessionStorage.getItem('rf_mat') || '';
    $('#quem').classList.remove('hidden'); $('#btnSairTopo').classList.remove('hidden');
    resetIdle(); mostrarAba('importar');
  }

  function entrarServidores() {
    if (!token) return mostrarGate();
    if (!temServidores()) return mostrarAba('importar');
    $('#gate').classList.add('hidden'); $('#srvConteudo').classList.remove('hidden');
    $('#sNome').textContent = 'Olá, ' + (primeiroNome(sessionStorage.getItem('rf_nome')) || 'usuário') + '!';
    $('#sMat').textContent = '· ' + (sessionStorage.getItem('rf_mat') || '');
    resetIdle(); carregarHistorico();
  }

  const campoSenha = (id, rotulo, auto) => `<label>${rotulo}
    <span class="pw"><input type="password" id="${id}" autocomplete="${auto}" spellcheck="false">
    <button type="button" class="olho" data-olho="${id}" title="Mostrar senha" aria-label="Mostrar senha"><svg class="ico"><use href="#i-eye"/></svg></button></span></label>
    <div class="caps" data-caps>⚠ Caps Lock está ativado</div>`;
  const msgHtml = (m, tipo) => `<p class="msg ${m ? tipo : ''}" id="gMsg" role="alert" aria-live="polite">${m ? caixaAviso(m, tipo) : ''}</p>`;
  const passos = (n) => `<div class="passos" aria-hidden="true"><i class="${n >= 1 ? 'on' : ''}"></i><i class="${n >= 2 ? 'on' : ''}"></i></div>`;

  function renderGate(msg, tipo = 'err') {
    if (!msg && gate.aviso) { msg = gate.aviso.msg; tipo = gate.aviso.tipo; }
    gate.aviso = null;
    const g = $('#gateCorpo');
    if (gate.etapa === 'matricula') {
      const lembrada = localStorage.getItem('rf_mat') || '';
      g.innerHTML = `${passos(1)}<h2>Entrar no sistema</h2>
        <p>Informe a sua matrícula para continuar.</p>
        <label>Matrícula<input type="text" class="mat" id="gMat" placeholder="DF1234567" autocomplete="username" autocapitalize="characters" spellcheck="false" value="${esc(gate.matricula || lembrada)}"></label>
        <label class="check mini"><input type="checkbox" id="gLembrar" ${lembrada || !localStorage.getItem('rf_mat_off') ? 'checked' : ''}> Lembrar minha matrícula neste computador</label>
        <button class="btn primary" type="submit" data-rot="Continuar">Continuar</button>${msgHtml(msg, tipo)}
        <p class="ajuda">Ainda não tem acesso? Peça ao administrador para autorizar a sua matrícula.</p>`;
    } else if (gate.etapa === 'criar') {
      g.innerHTML = `${passos(2)}<h2>Primeiro acesso</h2>
        <p>A matrícula <b>${esc(gate.matricula)}</b> está autorizada. Crie a sua senha para entrar.</p>
        ${campoSenha('gSenha', 'Nova senha', 'new-password')}
        <div class="forca" id="gForca" data-n="0"><i></i><i></i><i></i><i></i></div>
        <div class="forca-txt"><span id="gForcaTxt">Digite uma senha</span></div>
        ${campoSenha('gSenha2', 'Confirmar senha', 'new-password')}
        <ul class="reqs"><li id="rq1">Pelo menos 8 caracteres</li><li id="rq2">As duas senhas são iguais</li></ul>
        <button class="btn primary" type="submit" data-rot="Criar senha e entrar" disabled>Criar senha e entrar</button>${msgHtml(msg, tipo)}
        <a href="#" class="voltar" data-voltar>← Usar outra matrícula</a>`;
    } else {
      g.innerHTML = `${passos(2)}<h2>Bem-vindo(a) de volta</h2><p>Matrícula <b>${esc(gate.matricula)}</b></p>
        ${campoSenha('gSenha', 'Senha', 'current-password')}
        <button class="btn primary" type="submit" data-rot="Entrar">Entrar</button>${msgHtml(msg, tipo)}
        <a href="#" class="voltar" data-esqueci>Esqueci minha senha</a>
        <a href="#" class="voltar" data-voltar>← Usar outra matrícula</a>
        <p class="ajuda hidden" id="gEsqueci">Peça ao administrador para <b>redefinir sua senha</b>. No próximo acesso você cria uma nova.</p>`;
    }
    const f = g.querySelector('input'); if (f) { f.focus(); f.select?.(); }
  }

  const FORCA_TXT = ['Digite uma senha', 'Fraca', 'Razoável', 'Boa', 'Forte'];
  function forcaSenha(s) {
    if (!s) return 0;
    if (s.length < 8) return 1;
    const n = (s.length >= 12) + (/[a-z]/.test(s) && /[A-Z]/.test(s)) + /\d/.test(s) + /[^A-Za-z0-9]/.test(s);
    return Math.min(4, Math.max(2, 1 + n));
  }
  function atualizarCriar() {
    const a = $('#gSenha')?.value ?? '', b = $('#gSenha2')?.value ?? '';
    if (!$('#gForca')) return;
    const n = forcaSenha(a);
    $('#gForca').dataset.n = n; $('#gForcaTxt').textContent = FORCA_TXT[n];
    const ok1 = a.length >= 8, ok2 = a !== '' && a === b;
    $('#rq1').classList.toggle('ok', ok1); $('#rq2').classList.toggle('ok', ok2);
    $('#gateForm button[type=submit]').disabled = !(ok1 && ok2);
  }

  function carregando(btn, on, txt) {
    btn.classList.toggle('loading', on);
    btn.textContent = on ? txt : btn.dataset.rot;
    btn.disabled = on;
  }
  function falhou(msg, focoId) {
    renderGateMsg(msg, 'err');
    const f = $('#gateForm'); f.classList.remove('shake'); void f.offsetWidth; f.classList.add('shake');
    const el = focoId && $('#' + focoId); if (el) { el.focus(); el.select?.(); }
  }
  function renderGateMsg(msg, tipo) {
    const el = $('#gMsg'); el.className = 'msg ' + tipo;
    el.innerHTML = caixaAviso(msg, tipo);
  }

  $('#gateCorpo').addEventListener('click', (e) => {
    if (e.target.closest('[data-voltar]')) { e.preventDefault(); gate.etapa = 'matricula'; renderGate(); }
    if (e.target.closest('[data-esqueci]')) { e.preventDefault(); $('#gEsqueci').classList.toggle('hidden'); }
  });
  // mostrar/ocultar senha (serve também para a janela do administrador)
  document.addEventListener('click', (e) => {
    const o = e.target.closest('[data-olho]'); if (!o) return;
    const i = document.getElementById(o.dataset.olho); const mostrar = i.type === 'password';
    i.type = mostrar ? 'text' : 'password'; o.classList.toggle('on', mostrar);
    o.title = o.ariaLabel = mostrar ? 'Ocultar senha' : 'Mostrar senha'; i.focus();
  });
  // aviso de Caps Lock
  const capsAviso = (e) => {
    if (!e.target.matches?.('input[type=password]') || !e.getModifierState) return;
    const aviso = e.target.closest('label')?.nextElementSibling; if (aviso?.matches('[data-caps]')) aviso.classList.toggle('on', e.getModifierState('CapsLock'));
  };
  document.addEventListener('keydown', capsAviso); document.addEventListener('keyup', capsAviso);
  $('#gateCorpo').addEventListener('input', (e) => {
    if (e.target.id === 'gMat') { const p = e.target.selectionStart; e.target.value = e.target.value.toUpperCase(); e.target.setSelectionRange(p, p); }
    if (e.target.id === 'gSenha' || e.target.id === 'gSenha2') atualizarCriar();
    const m = $('#gMsg'); if (m && m.textContent) { m.className = 'msg'; m.textContent = ''; }   // some o erro ao voltar a digitar
  });

  $('#gateForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = e.target.querySelector('button[type=submit]');
    try {
      if (gate.etapa === 'matricula') {
        const m = $('#gMat').value.trim().toUpperCase();
        if (!m) return falhou('Informe a sua matrícula.', 'gMat');
        carregando(btn, true, 'Verificando...');
        const r = await rpc('rf_acesso_status', { p_matricula: m });
        gate.matricula = m;
        if ($('#gLembrar').checked) { localStorage.setItem('rf_mat', m); localStorage.removeItem('rf_mat_off'); }
        else { localStorage.removeItem('rf_mat'); localStorage.setItem('rf_mat_off', '1'); }
        if (!r.autorizada) { carregando(btn, false); return falhou('Esta matrícula não está autorizada. Procure o administrador.', 'gMat'); }
        gate.etapa = r.tem_senha ? 'entrar' : 'criar'; renderGate();
      } else {
        const senha = $('#gSenha').value;
        if (!senha) return falhou('Digite a senha.', 'gSenha');
        if (gate.etapa === 'criar' && senha !== $('#gSenha2').value) return falhou('As senhas não conferem.', 'gSenha2');
        carregando(btn, true, gate.etapa === 'criar' ? 'Criando...' : 'Entrando...');
        const r = await rpc(gate.etapa === 'criar' ? 'rf_criar_senha' : 'rf_entrar', { p_matricula: gate.matricula, p_senha: senha });
        if (!r.ok) { carregando(btn, false); if (gate.etapa === 'criar') atualizarCriar(); return falhou(r.erro, 'gSenha'); }
        token = r.token; sessionStorage.setItem('rf_token', token);
        sessionStorage.setItem('rf_nome', r.nome); sessionStorage.setItem('rf_mat', gate.matricula); sessionStorage.setItem('rf_srv', r.servidores ? '1' : '0');
        toast(gate.etapa === 'criar' ? `Senha criada! Bem-vindo(a), ${primeiroNome(r.nome)}.` : `Bem-vindo(a), ${primeiroNome(r.nome)}.`, 'ok');
        gate.etapa = 'matricula'; abrirApp();
      }
    } catch (err) {
      const b = e.target.querySelector('button[type=submit]'); if (b) carregando(b, false);
      if (gate.etapa === 'criar') atualizarCriar();
      falhou('Não foi possível concluir: ' + err.message);
    }
  });

  async function sair() {
    const t = token; semSessao('Você saiu com segurança.', 'ok');
    try { await sb.rpc('rf_sair', { p_token: t }); } catch {}
  }
  $('#btnSair').addEventListener('click', sair);
  $('#btnSairTopo').addEventListener('click', sair);

  // ---------- autorizações (engrenagem; senha de administrador = secret SENHA_SERVIDORES) ----------
  let senhaAdm = '';
  const dataBr = (iso) => new Date(iso).toLocaleDateString('pt-BR');

  function abrirAdm() { senhaAdm = ''; $('#modalAdm').classList.remove('hidden'); document.body.style.overflow = 'hidden'; renderAdmGate(); }
  function fecharAdm() { senhaAdm = ''; $('#modalAdm').classList.add('hidden'); if (!modalId) document.body.style.overflow = ''; }
  $('#btnEngrenagem').addEventListener('click', abrirAdm);
  $('#btnGateAdm').addEventListener('click', abrirAdm);
  $('#admFechar').addEventListener('click', fecharAdm);
  $('#modalAdm').addEventListener('mousedown', (e) => { if (e.target.id === 'modalAdm') fecharAdm(); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') fecharAdm(); });

  function renderAdmGate(msg = '') {
    $('#admCorpo').innerHTML = `<form id="admForm" class="adm-gate">
      <div class="adm-icone"><svg class="ico"><use href="#i-lock"/></svg></div>
      <h2>Autorizações</h2>
      <p class="adm-sub">Área restrita ao administrador. Informe a senha para gerenciar quem pode acessar o sistema.</p>
      ${campoSenha('aSenha', 'Senha de administrador', 'off')}
      <button class="btn primary" type="submit" data-rot="Entrar">Entrar</button>
      <button class="btn adm-cancelar" type="button" id="admCancelar">Cancelar</button>
      <p class="msg ${msg ? 'err' : ''}" role="alert">${msg ? caixaAviso(msg, 'err') : ''}</p></form>`;
    if (msg) { const f = $('#admForm'); f.classList.add('shake'); }
    $('#aSenha').focus();
  }

  async function admChamar(nome, args) {
    try {
      const r = await rpc(nome, { p_senha: senhaAdm, ...args });
      if (!r.ok) { if (/Senha|Muitas|secret|Vault/i.test(r.erro)) { senhaAdm = ''; renderAdmGate(r.erro); } else toast(r.erro, 'err'); return null; }
      return r;
    } catch (err) { toast('Erro: ' + err.message, 'err'); return null; }
  }

  $('#admCorpo').addEventListener('click', (e) => { if (e.target.id === 'admCancelar') fecharAdm(); });
  $('#admCorpo').addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = e.target.querySelector('button[type=submit]');
    if (e.target.id === 'admForm') {
      senhaAdm = $('#aSenha').value; if (!senhaAdm) return;
      carregando(btn, true, 'Verificando...');
      await carregarAdm();
      if (document.getElementById('admForm')) carregando(btn, false);   // ainda na tela de senha = falhou
      else if (!senhaAdm) { /* voltou à tela de senha, já com a mensagem */ }
      return;
    }
    if (e.target.id === 'admLote') {
      const linhas = $('#aLote').value.split(/\r?\n/).map((l) => l.split(/[;\t]/)).filter((c) => c.length >= 2 && c[0].trim() && c[1].trim())
        .map((c) => ({ matricula: c[0].trim().toUpperCase(), nome: c[1].trim() }));
      if (!linhas.length) return toast('Uma pessoa por linha, no formato: matrícula; nome', 'err');
      carregando(btn, true, 'Autorizando...');
      const r = await admChamar('rf_adm_lote', { p_linhas: linhas });
      if (r) { toast(`${r.qtd} matrícula(s) autorizada(s) para enviar fichas.`, 'ok'); await carregarAdm(); } else if (btn.isConnected) carregando(btn, false);
      return;
    }
    if (e.target.id === 'admAdd') {
      const mat = $('#aMat').value.trim().toUpperCase(), nome = $('#aNome').value.trim();
      if (!mat || !nome) return;
      carregando(btn, true, 'Autorizando...');
      const r = await admChamar('rf_adm_autorizar', { p_matricula: mat, p_nome: nome, p_servidores: $('#aSrv').checked });
      if (r) { toast(`Matrícula ${mat} autorizada.`, 'ok'); await carregarAdm(mat); $('#aMat').focus(); } else if (btn.isConnected) carregando(btn, false);
    }
  });
  $('#admCorpo').addEventListener('input', (e) => { if (e.target.id === 'aMat') e.target.value = e.target.value.toUpperCase(); });

  async function carregarAdm(destacar) {
    const r = await admChamar('rf_adm_listar', {}); if (!r) return;
    const n = r.dados.length, sem = r.dados.filter((a) => !a.tem_senha).length;
    $('#admCorpo').innerHTML = `
      <div class="m-head"><h2><svg class="ico"><use href="#i-gear"/></svg> Autorizações</h2>
        <p>Só as matrículas listadas aqui entram no sistema. Marque <b>Aba Servidores</b> apenas para quem calcula e gera o TXT. No primeiro acesso, a pessoa informa a matrícula e cria a própria senha.</p></div>
      <form id="admAdd" class="adm-form">
        <label>Matrícula<input type="text" class="mat" id="aMat" autocomplete="off" required></label>
        <label>Nome<input type="text" id="aNome" placeholder="Nome da pessoa" autocomplete="off" required></label>
        <label class="check"><input type="checkbox" id="aSrv"> Aba Servidores</label>
        <button class="btn primary" type="submit" data-rot="Autorizar">Autorizar</button>
      </form>
      <details class="adm-lote"><summary>Autorizar várias de uma vez (só envio de fichas)</summary>
        <form id="admLote"><textarea id="aLote" rows="5" placeholder="DF0000000; NOME DA PESSOA" spellcheck="false"></textarea>
        <button class="btn" type="submit" data-rot="Autorizar lista">Autorizar lista</button></form></details>
      <div class="info" style="padding:8px 0 0"><svg class="ico"><use href="#i-info"/></svg><span>${n} autorizada(s)${sem ? ` • ${sem} aguardando o primeiro acesso` : ''}</span></div>
      <div class="tablewrap"><table><thead><tr><th>Matrícula</th><th>Nome</th><th>Aba Servidores</th><th>Situação</th><th>Último acesso</th><th class="ctr">Ações</th></tr></thead><tbody>
        ${r.dados.map((a) => `<tr class="${a.matricula === destacar ? 'novo' : ''}"><td>${esc(a.matricula)}</td><td>${esc(a.nome)}</td>
          <td><input type="checkbox" data-acesso="${esc(a.matricula)}" ${a.servidores ? 'checked' : ''} title="Acesso à aba Servidores"></td>
          <td>${a.tem_senha ? '<span class="badge b-ok">Senha criada</span>' : '<span class="badge b-warn">Aguardando 1º acesso</span>'}</td>
          <td style="white-space:nowrap">${a.ultimo_acesso ? esc(new Date(a.ultimo_acesso).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' })) : '<span class="muted">Nunca entrou</span>'}</td>
          <td class="ctr" style="white-space:nowrap">
            ${a.tem_senha ? `<button class="btn sm" data-redef="${esc(a.matricula)}" title="Apaga a senha; a pessoa cria outra no próximo acesso">Redefinir senha</button>` : ''}
            <button class="btn sm danger" data-rev="${esc(a.matricula)}">Revogar</button></td></tr>`).join('')
          || '<tr><td colspan="6" class="vazio">Nenhuma matrícula autorizada ainda. Use o formulário acima.</td></tr>'}
      </tbody></table></div>`;
  }
  $('#admCorpo').addEventListener('change', async (e) => {
    const c = e.target.closest('[data-acesso]'); if (!c) return;
    if (await admChamar('rf_adm_acesso', { p_matricula: c.dataset.acesso, p_servidores: c.checked })) toast(c.checked ? 'Acesso à aba Servidores liberado.' : 'Acesso à aba Servidores retirado.', 'ok');
    else if (c.isConnected) c.checked = !c.checked;
  });
  $('#admCorpo').addEventListener('click', async (e) => {
    const rv = e.target.closest('[data-rev]'), rd = e.target.closest('[data-redef]');
    if (rv) {
      if (!confirm(`Revogar o acesso da matrícula ${rv.dataset.rev}?\nA senha e as sessões abertas dela serão apagadas.`)) return;
      if (await admChamar('rf_adm_remover', { p_matricula: rv.dataset.rev })) { toast('Acesso revogado.', 'ok'); carregarAdm(); }
    }
    if (rd) {
      if (!confirm(`Redefinir a senha da matrícula ${rd.dataset.redef}?\nEla criará uma nova no próximo acesso.`)) return;
      if (await admChamar('rf_adm_redefinir', { p_matricula: rd.dataset.redef })) { toast('Senha redefinida. A pessoa criará outra no próximo acesso.', 'ok'); carregarAdm(rd.dataset.redef); }
    }
  });

  // ---------- Recesso (Conferência, Escala, Base salarial, Parâmetros) ----------
  Recesso.init({ $, rpc, liberar, toast, esc, br, nomeMes, Txt, diasCache, getToken: () => token, getHist: () => hist, histEstado: () => histEstado });

  // ---------- inicialização ----------
  if (token) abrirApp(); else mostrarGate();
  sb.rpc('rf_ping').then(({ error }) => {
    const st = $('#status'); st.className = 'dot ' + (error ? 'off' : 'on');
    $('#btnEngrenagem').title = error ? 'Autorizações — sem conexão com o banco' : 'Autorizações (administrador)';
    if (error) toast('Banco não respondeu: ' + error.message + ' (o sql/acesso.sql já foi executado?)');
  });



})();
