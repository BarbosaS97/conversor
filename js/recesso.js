/* Módulo do recesso forense: Conferência, Escala, Base salarial e Parâmetros.
   Tudo fica no banco (Supabase), só acessível com a sessão (token) de quem fez login. */
(function (root) {
  'use strict';
  let X; // contexto vindo do app.js
  const VISTAS = { fichas: 'vFichas', conf: 'vConf', escala: 'vEscala', base: 'vBase', param: 'vParam' };
  const ehRecesso = (m) => m && (+m.slice(5, 7) === 12 || +m.slice(5, 7) === 1);

  // dados do banco (cache da sessão)
  const D = { param: null, escala: null, totais: null, baseSt: null, carregando: false, erro: '' };
  const conf = { q: '', sim: 12, mes: '', regra: 'ultimos', res: [], aberto: new Set(), soAvisos: false, quem: 'com', diasOk: false, ocupado: false, status: '', erroDias: '', plan: null };
  const esc_ = { filtro: '', edit: null, limite: 100, soDiv: false, soComp: false, semPar: null };
  const pz = { rascunho: null, sujo: false };
  const bs = { status: '', ocupado: false, q: '', edit: null };
  let vista = 'fichas';

  const cfmt = (v) => Folha.arred(v, 2).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const hm = (m) => Folha.hm(m || 0);
  const clone = (o) => JSON.parse(JSON.stringify(o));
  // número digitado pelo usuário: "1.234,56" ou "1234.56" ou "27,5"
  const pn = (v) => { const s = String(v ?? '').trim(); if (!s) return NaN; const t = s.includes(',') ? s.replace(/\./g, '').replace(',', '.') : s; return parseFloat(t); };
  const pnum = (n) => String(n ?? '').replace('.', ',');

  // ---------------- carga ----------------
  async function carregar(forcar) {
    if (D.carregando) return;
    if (!forcar && D.param && D.escala && D.totais && D.baseSt) return;
    D.carregando = true; D.erro = '';
    try {
      const t = X.getToken();
      const [p, e, b] = await Promise.all([X.rpc('rf_param_obter', { p_token: t }), X.rpc('rf_escala_listar', { p_token: t }), X.rpc('rf_base_status', { p_token: t })]);
      D.param = p; D.escala = e || []; D.baseSt = b;
      D.totais = b && b.servidores ? await X.rpc('rf_base_totais', { p_token: t }) : [];
      if (!pz.rascunho || !pz.sujo) pz.rascunho = clone(D.param?.dados || Folha.PARAM_PADRAO());
    } catch (e) { D.erro = e.message || String(e); }
    D.carregando = false;
  }
  const invalidar = () => { D.totais = null; conf.plan = null; };

  function limpar() {   // sessão encerrada: nada fica na memória
    if (!X) return;
    D.param = D.escala = D.totais = D.baseSt = null; D.erro = ''; conf.plan = null; conf.res = []; conf.q = ''; conf.aberto.clear(); conf.diasOk = false;
    pz.rascunho = null; pz.sujo = false; esc_.edit = null; bs.edit = null; bs.q = '';
    Object.values(VISTAS).forEach((id) => { const e = X.$('#' + id); if (e && id !== 'vFichas') e.innerHTML = ''; });
    mostrar('fichas');
  }

  function mostrar(v) {
    vista = v;
    document.querySelectorAll('#vistas button').forEach((b) => b.classList.toggle('on', b.dataset.vista === v));
    for (const [k, id] of Object.entries(VISTAS)) X.$('#' + id).classList.toggle('hidden', k !== v);
    if (v !== 'fichas') abrir(v);
  }
  async function abrir(v) {
    const el = X.$('#' + VISTAS[v]); if (!D.param) el.innerHTML = '<p class="conf-status" style="margin:22px 26px">Carregando do banco...</p>';
    await carregar(false);
    if (v === 'conf' && !conf.diasOk && !conf.ocupado) await carregarDias();
    render();
  }
  function render() {
    if (vista === 'conf') rConf(); else if (vista === 'escala') rEscala(); else if (vista === 'base') rBase(); else if (vista === 'param') rParam();
  }
  const irPara = (v) => (v === 'recarregar' ? X.$('#btnAtualizar')?.click() : mostrar(v));

  function avisoErro() {
    return D.erro ? `<div class="conf-vazio"><b>Não consegui ler do banco.</b><br>${X.esc(D.erro)}<br><small>O arquivo <b>sql/folha.sql</b> já foi executado no Supabase?</small><br><button class="btn sm" data-act="recarregar" style="margin-top:10px">Tentar de novo</button></div>` : '';
  }

  // ---------------- fichas / dias ----------------
  function fichasMap() {
    const m = new Map();
    // Se o mesmo dia estiver em mais de uma ficha (enviadas antes da regra de não repetir), vale a ficha enviada primeiro:
    // o cálculo fica com a última ocorrência de cada dia, então as fichas vão da mais nova para a mais antiga.
    const ordem = [...X.getHist()].sort((a, b) => String(b.criado_em || '').localeCompare(String(a.criado_em || '')));
    for (const f of ordem) {
      const d = X.diasCache.get(f.id); if (!d) continue;
      const mat = Folha.normMat(f.rf_servidores.matricula);
      let e = m.get(mat); if (!e) { e = { nome: f.rf_servidores.nome, unidade: f.rf_servidores.unidade, dias: [] }; m.set(mat, e); }
      for (const x of d) e.dias.push({ dia: x.dia, minutos: x.minutos || 0 });
    }
    return m;
  }
  function meses() {
    const s = new Set();
    for (const f of X.getHist()) for (const x of X.diasCache.get(f.id) || []) s.add(x.dia.slice(0, 7));
    return [...s].sort().reverse();
  }
  async function carregarDias() {
    const falta = X.getHist().filter((f) => !X.diasCache.has(f.id)); let feitos = 0; conf.ocupado = true; conf.erroDias = ''; conf.prog = [0, falta.length];
    rConf();
    const fila = [...falta];
    await Promise.all(Array.from({ length: 6 }, async () => {
      while (fila.length) {
        const f = fila.shift();
        try { X.diasCache.set(f.id, await X.rpc('rf_dias', { p_token: X.getToken(), p_folha: f.id })); } catch (e) { conf.erroDias = e.message; fila.length = 0; }
        conf.status = `Lendo os dias das fichas: ${++feitos} de ${falta.length}...`; conf.prog = [feitos, falta.length];
        const el = X.$('#cfFichasProg'); if (el) el.textContent = progressoDias();
      }
    }));
    conf.ocupado = false; conf.diasOk = !conf.erroDias; conf.status = '';
    const ms = meses(); if (conf.mes !== TODOS && !ms.includes(conf.mes)) conf.mes = ms[0] || '';
  }
  function aoAtualizar() { if (!X) return; conf.diasOk = false; if (vista === 'conf') abrir('conf'); }
  // fichas salvas começaram (ou falharam) a carregar: o cartão da Conferência mostra o estado na hora
  function aoCarregando() { if (X && vista === 'conf' && D.param) render(); }

  // ---------------- CONFERÊNCIA ----------------
  const TODOS = 'todos';
  const numDe = (m) => (ehRecesso(m) ? +m.slice(5, 7) : conf.sim);
  const mesNum = () => numDe(conf.mes);
  const listaMeses = () => (conf.mes === TODOS ? meses().slice().sort() : conf.mes ? [conf.mes] : []);

  function prontos() {
    const p = D.param?.dados;
    return [
      { ok: !!(p && p.rubricas && p.rubricas.length), t: 'Parâmetros', d: p && p.rubricas ? `${p.rubricas.length} rubricas, divisor ${p.divisor}h, teto ${p.limiteH}h/mês` : 'não carregados', ir: 'param' },
      { ok: !!(D.escala && D.escala.length), t: 'Escala do recesso', d: D.escala ? `${D.escala.length} servidor(es) na escala` : '—', ir: 'escala' },
      { ok: !!(D.baseSt && D.baseSt.servidores), t: 'Base salarial', d: D.baseSt && D.baseSt.servidores ? `${D.baseSt.servidores} servidor(es) na base` : 'ainda não importada', ir: 'base' },
      fichasPronto(),
    ];
  }
  const progressoDias = () => (conf.prog && conf.prog[1] ? `lendo os dias das fichas: ${conf.prog[0]} de ${conf.prog[1]}…` : 'lendo os dias das fichas…');
  function fichasPronto() {
    const st = X.histEstado ? X.histEstado() : 'ok', t = 'Fichas salvas';
    if (st === 'carregando' || st === 'nao') return { ok: false, carregando: true, t, d: 'carregando as fichas do banco…' };
    if (st === 'erro') return { ok: false, t, d: 'não foi possível carregar as fichas (tente Atualizar)', ir: 'recarregar' };
    // os meses saem dos dias de cada ficha, lidos um a um depois da lista: enquanto isso, ainda está carregando
    const nf = X.getHist().length;
    if (nf && conf.erroDias) return { ok: false, t, d: 'erro ao ler os dias das fichas: ' + conf.erroDias, ir: 'recarregar' };
    if (nf && (conf.ocupado || !conf.diasOk)) return { ok: false, carregando: true, t, d: progressoDias() };
    const n = meses().length;
    return { ok: n > 0, t, d: n ? `${X.getHist().length} ficha(s) em ${n} mês(es)` : 'nenhuma ficha salva (aba Importar)', ir: 'fichas' };
  }
  function montar() {
    if (conf.plan) return conf.plan;
    const dados = D.param.dados;
    conf.plan = Folha.montarPlano(dados, D.escala, D.totais);
    conf.cfg = Folha.cfgDe(dados);
    return conf.plan;
  }
  function recalcular() {
    conf.res = [];
    const pr = prontos(); if (!pr[0].ok || !pr[1].ok || !pr[2].ok || !conf.mes) return;
    montar();
    const fm = fichasMap();
    conf.res = listaMeses().flatMap((m) => Folha.calcular(conf.plan, fm, { mes: m, mesNum: numDe(m), simulado: !ehRecesso(m), regra: conf.regra, cfg: conf.cfg }).map((r) => { r.mesRef = m; r.mesN = numDe(m); return r; }));
    if (conf.mes === TODOS) conf.res.sort((a, b) => (a.nome || '').localeCompare(b.nome || '', 'pt-BR') || a.mesRef.localeCompare(b.mesRef));
  }

  function rConf() {
    const el = X.$('#vConf'); if (!el) return;
    if (D.erro) { el.innerHTML = avisoErro(); return; }
    if (!D.param) return;
    const ms = meses(); if (!conf.mes) conf.mes = ms[0] || '';
    recalcular();
    const pr = prontos(), tudo = pr.every((x) => x.ok);
    const cm = conf.mes === TODOS, temTeste = listaMeses().some((m) => !ehRecesso(m));
    const R = conf.res, ok = R.filter((r) => !r.erros.length && r.valor > 0);
    const nAv = R.filter((r) => r.avisos.length).length, nEr = R.filter((r) => r.erros.length).length, nSem = R.filter((r) => r.semFicha).length;
    const tot = (k) => ok.reduce((a, r) => a + (r[k] || 0), 0);
    const nCom = R.filter((r) => !r.semFicha).length;
    // pesquisa (só na tela: não muda o TXT nem as planilhas exportadas)
    const q = semAcento(conf.q), qd = q.replace(/\D/g, '');
    const bate = (r) => !q || semAcento(r.nome).includes(q) || semAcento(r.mat).includes(q.replace(/\s/g, '')) || (qd.length >= 3 && String(r.mat || '').replace(/\D/g, '').includes(qd));
    const doFiltro = R.filter((r) => (conf.quem === 'todos' || (conf.quem === 'sem') === !!r.semFicha) && (!conf.soAvisos || r.avisos.length || r.erros.length));
    const linhas = doFiltro.filter(bate);
    const nOutros = q && !linhas.length ? R.filter(bate).length : 0;
    const vazio = q ? `Ninguém encontrado para <b>${X.esc(conf.q.trim())}</b>${nOutros ? ` neste filtro. Há ${nOutros} em <b>Todos</b>${conf.soAvisos ? ' (desmarque “Só com aviso ou erro”)' : ''}.` : '.'}` : 'Nada para mostrar.';
    el.innerHTML = `
      <ol class="conf-req">${pr.map((x) => `<li class="${x.carregando ? 'carregando' : x.ok ? 'ok' : 'falta'}" ${x.carregando ? 'aria-busy="true"' : ''}><span class="mk">${x.carregando ? '' : x.ok ? '✓' : '!'}</span><div><b>${x.t}</b><small ${x.carregando && x.t === 'Fichas salvas' ? 'id="cfFichasProg"' : ''}>${X.esc(x.d)}</small></div>${x.ok || x.carregando ? '' : `<button class="btn sm" data-ir="${x.ir}">${x.ir === 'fichas' ? 'Ir para Importar' : x.ir === 'recarregar' ? 'Tentar de novo' : 'Preencher'}</button>`}</li>`).join('')}</ol>
      <div class="filters">
        <div class="field"><span>Mês de referência</span>
          <div class="sel"><svg class="ico"><use href="#i-cal"/></svg><select id="cfMes">${ms.length > 1 ? `<option value="todos" ${conf.mes === TODOS ? 'selected' : ''}>Todos os meses</option>` : ''}${ms.map((m) => `<option value="${m}" ${m === conf.mes ? 'selected' : ''}>${X.nomeMes(m)}${ehRecesso(m) ? ' — layout ' + (+m.slice(5) === 12 ? 'dezembro' : 'janeiro') : ' — só para teste'}</option>`).join('') || (pr.some((x) => x.carregando) ? '<option>Carregando…</option>' : '<option>Sem fichas salvas</option>')}</select></div></div>
        ${R.some((r) => r.semPortaria) ? `<div class="field"><span>Compensação (quem não tem portaria)</span>
          <div class="sel"><svg class="ico"><use href="#i-clock"/></svg><select id="cfRegra">
            <option value="ultimos" ${conf.regra === 'ultimos' ? 'selected' : ''}>Os últimos dias (provisório)</option>
            <option value="primeiros" ${conf.regra === 'primeiros' ? 'selected' : ''}>Os primeiros dias</option>
            <option value="menores" ${conf.regra === 'menores' ? 'selected' : ''}>Os dias de menor duração</option></select></div></div>` : ''}
        ${temTeste ? `<div class="field"><span>Simular como</span><div class="sel"><svg class="ico"><use href="#i-clock"/></svg><select id="cfSim"><option value="12" ${conf.sim === 12 ? 'selected' : ''}>Dezembro (layout de dez)</option><option value="1" ${conf.sim === 1 ? 'selected' : ''}>Janeiro (layout de jan)</option></select></div></div>` : ''}
        <div class="spacer"></div>
        <div class="cf-acoes"><button class="btn" id="cfCsv" ${R.length ? '' : 'disabled'}>Conferência (CSV)</button>
        <button class="btn" id="cfXls" ${R.length ? '' : 'disabled'} title="Planilha com dezembro e janeiro juntos: uma aba de conferência e uma de dias para cada mês">Conferência (Excel)</button>
        <button class="btn" id="cfComp" ${R.length ? '' : 'disabled'} title="Nome, total de horas e os dias realizados em compensação, de todo o recesso">Relatório de compensação (Excel)</button>
        <button class="btn primary" id="cfTxt" ${ok.length ? '' : 'disabled'}><svg class="ico"><use href="#i-download"/></svg>${cm ? 'Gerar TXTs (um por mês)' : 'Gerar TXT' + (conf.mes ? ' — ' + X.nomeMes(conf.mes) : '')}</button></div>
      </div>
      ${temTeste ? '<div class="conf-teste"><b>MODO TESTE.</b> Estas fichas não são de dezembro/janeiro: o sistema trata os dias delas como se fossem do mês escolhido em “Simular como”, só para ver o cálculo funcionando. O TXT gerado assim <u>não vale</u> para o Oracle.</div>' : ''}
      ${avisoFora(R)}
      <p class="conf-status" id="cfStatus"></p>
      ${!tudo ? (pr.some((x) => x.carregando) ? '<div class="conf-vazio carregando-fichas">Carregando as fichas salvas… a conferência aparece assim que terminar.</div>' : '<div class="conf-vazio">Complete os itens marcados com <b>!</b> acima para o sistema calcular.</div>') : `
      <div class="conf-cards">
        <div class="stat"><b>${ok.length}</b><span>${cm ? 'lançamento(s) no TXT' : 'servidor(es) no TXT'}</span></div>
        <div class="stat"><b>${hm(tot('horasPec'))}</b><span>horas em pecúnia</span></div>
        <div class="stat"><b>${Folha.brl(Folha.arred(tot('valor'), 2))}</b><span>valor bruto</span></div>
        <div class="stat"><b>${Folha.brl(Folha.arred(tot('ir'), 2))}</b><span>IR</span></div>
        <div class="stat ${nAv ? 'alerta' : ''}"><b>${nAv}</b><span>com aviso</span></div>
        <div class="stat ${nEr ? 'erro' : ''}"><b>${nEr}</b><span>com erro (fora do TXT)</span></div>
      </div>
      <div class="filters" style="padding-top:6px">
        <div class="seg" id="cfQuem">
          <button data-quem="com" class="${conf.quem === 'com' ? 'on' : ''}">Com ficha enviada <b>${nCom}</b></button>
          <button data-quem="sem" class="${conf.quem === 'sem' ? 'on' : ''}">Ainda sem ficha <b>${nSem}</b></button>
          <button data-quem="todos" class="${conf.quem === 'todos' ? 'on' : ''}">Todos <b>${R.length}</b></button>
        </div>
        <div class="busca-caixa cf-busca"><svg class="ico"><use href="#i-busca"/></svg><input type="search" id="cfBusca" value="${X.esc(conf.q)}" placeholder="Pesquisar matrícula ou nome" autocomplete="off" spellcheck="false"></div>
        <div class="spacer"></div>
        <label class="check"><input type="checkbox" id="cfSo" ${conf.soAvisos ? 'checked' : ''}> Só com aviso ou erro</label>
      </div>
      ${q && linhas.length ? `<p class="cf-busca-info">${linhas.length} de ${doFiltro.length} servidor(es) para “${X.esc(conf.q.trim())}”. A pesquisa só filtra a tela: não muda o TXT nem as planilhas.</p>` : ''}
      <div class="tablewrap"><table class="cf stack">
        <thead><tr><th></th><th>Servidor(a)</th>${cm ? '<th>Mês</th>' : ''}<th class="num">Dias</th><th class="num">Comp.</th><th class="num">Horas pec.</th><th class="num" title="Horas em pecúnia que passaram do teto mensal e não são pagas">Acima do teto</th><th class="num">Valor/hora</th><th class="num">Bruto</th><th class="num">IR</th><th>Situação</th></tr></thead>
        <tbody>${linhas.map((r) => linhaConf(r, cm)).join('') || `<tr><td colspan="12" class="vazio">${vazio}</td></tr>`}</tbody>
      </table></div>`}`;
  }

  // Relatório final: por pessoa, dias e horas realizados em compensação (todo o recesso, dezembro e janeiro juntos).
  function relatorioCompensacao() {
    if (!conf.plan) return X.toast('Aguarde o cálculo terminar.', 'err');
    const todos = meses(), rec = todos.filter(ehRecesso), ms = (rec.length ? rec : todos).slice().sort(), teste = !rec.length;
    const fm = fichasMap(), por = new Map();
    for (const m of ms) {
      for (const r of Folha.calcular(conf.plan, fm, { mes: m, mesNum: numDe(m), simulado: !ehRecesso(m), regra: conf.regra, cfg: conf.cfg })) {
        const nDias = r.dias.filter((d) => d.mod === 'comp').length;
        if (!r.tem || !nDias) continue;
        const p = por.get(r.mat) || { mat: r.mat, nome: r.nome, unidade: r.unidade, dez: 0, jan: 0, dDez: 0, dJan: 0, det: [] };
        if (!p.nome && r.nome) p.nome = r.nome;
        if (numDe(m) === 12) { p.dez += r.compMin; p.dDez += nDias; } else { p.jan += r.compMin; p.dJan += nDias; }
        for (const d of r.dias) if (d.mod === 'comp') p.det.push(`${d.dia.slice(8, 10)}/${d.dia.slice(5, 7)} (${hm(d.valido)})`);
        por.set(r.mat, p);
      }
    }
    const lista = [...por.values()].sort((a, b) => (a.nome || '').localeCompare(b.nome || '', 'pt-BR'));
    if (!lista.length) return X.toast('Nenhuma hora de compensação encontrada nas fichas enviadas.', 'err');
    const tM = lista.reduce((a, p) => a + p.dez + p.jan, 0), agora = new Date();
    const blob = Planilha.compensacao(lista, {
      titulo: 'Relatório de compensação' + (teste ? ' — MODO TESTE' : ''),
      subtitulo: `Gerado em ${agora.toLocaleDateString('pt-BR')} às ${agora.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })} · horas contadas como no pagamento: até 6h por dia e só dias dentro da escala`,
      grupoA: 'DEZEMBRO', grupoB: 'JANEIRO',
    });
    Planilha.baixar(`relatorio_compensacao${teste ? '_TESTE' : ''}.xlsx`, blob);
    X.toast(`Relatório gerado: ${lista.length} servidor(es), ${hm(tM)} em compensação${teste ? ' (MODO TESTE)' : ''}.`, 'ok');
  }

  // Conferência em Excel: dezembro e janeiro juntos, cada mês em sua aba (resumo) seguida da aba com os dias do mês.
  // Respeita os filtros da tela (com/sem ficha, só com aviso ou erro); o mês escolhido na tela não importa.
  function conferenciaExcel() {
    if (!conf.plan) return X.toast('Aguarde o cálculo terminar.', 'err');
    const todos = meses(), rec = todos.filter(ehRecesso), ms = (rec.length ? rec : todos).slice().sort(), teste = !rec.length;
    const fm = fichasMap(), agora = new Date();
    const quando = `${agora.toLocaleDateString('pt-BR')} às ${agora.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}`;
    const filtro = [conf.quem === 'com' ? 'servidores com ficha enviada' : conf.quem === 'sem' ? 'servidores ainda sem ficha' : 'todos os servidores', conf.soAvisos ? 'só com aviso ou erro' : ''].filter(Boolean).join(' · ');
    const sufixo = teste ? ' (MODO TESTE)' : '', aviso = teste ? ' · MODO TESTE: não vale para o Oracle' : '';
    const sem = (d) => new Date(d.dia + 'T12:00:00').toLocaleDateString('pt-BR', { weekday: 'short' }).replace('.', '');
    const situ = (r) => (r.erros.length || r.avisos.length ? [...r.erros.map((x) => 'ERRO: ' + x), ...r.avisos].join('\n') : r.semFicha ? 'Sem ficha enviada' : 'OK');
    const temValor = (r) => r.valor != null && r.base != null;
    const abas = []; let nLin = 0, nDias = 0;
    for (const m of ms) {
      const R = Folha.calcular(conf.plan, fm, { mes: m, mesNum: numDe(m), simulado: !ehRecesso(m), regra: conf.regra, cfg: conf.cfg })
        .filter((r) => (conf.quem === 'todos' || (conf.quem === 'sem') === !!r.semFicha) && (!conf.soAvisos || r.avisos.length || r.erros.length))
        .sort((a, b) => (a.nome || '').localeCompare(b.nome || '', 'pt-BR'));
      if (!R.length) continue;
      const rot = X.nomeMes(m), nome = rot.replace(/\s*\/\s*/g, ' '), sub = `Gerado em ${quando} · ${rot} · ${filtro}${aviso}`;
      const noTxt = R.filter((r) => !r.erros.length && r.valor > 0), soma = (k) => noTxt.reduce((a, r) => a + (r[k] || 0), 0);
      const nComp = (r) => r.dias.filter((d) => d.mod === 'comp').length;
      abas.push({
        nome, titulo: `Conferência do recesso — ${rot}${sufixo}`, subtitulo: sub,
        colunas: [{ rot: 'Matrícula', larg: 14, tipo: 'txt' }, { rot: 'Servidor(a)', larg: 38, tipo: 'txt' }, { rot: 'Unidade', larg: 16, tipo: 'txt' }, { rot: 'Dias', larg: 7, tipo: 'int' }, { rot: 'Comp.', larg: 7, tipo: 'int' },
          { rot: 'Horas em pecúnia', larg: 12, tipo: 'hora' }, { rot: 'Acima do teto', larg: 11, tipo: 'hora' }, { rot: 'Valor da hora', larg: 14, tipo: 'brl' }, { rot: 'Bruto', larg: 15, tipo: 'brl' }, { rot: 'IR', larg: 14, tipo: 'brl' }, { rot: 'Líquido', larg: 15, tipo: 'brl' },
          { rot: 'Situação (avisos e erros)', larg: 60, tipo: 'wrap' }],
        linhas: R.map((r) => ({ erro: r.erros.length > 0 || !!(r.fora && r.fora.length),
          v: [r.mat, r.nome, r.unidade, r.dias.length || null, r.dias.length ? nComp(r) : null, r.horasPec != null ? r.horasPec : null, r.acimaTeto > 0 ? r.acimaTeto : null,
            r.vh != null ? r.vh : null, temValor(r) ? r.valor : null, temValor(r) ? r.ir : null, temValor(r) ? r.liquido : null, situ(r)] })),
        total: ['TOTAL NO TXT', `${noTxt.length} servidor(es)`, '', noTxt.reduce((a, r) => a + r.dias.length, 0), noTxt.reduce((a, r) => a + nComp(r), 0), soma('horasPec'), soma('acimaTeto'), '', soma('valor'), soma('ir'), soma('liquido'), 'Só quem entra no TXT (sem erro e com valor)'],
      });
      const dias = R.flatMap((r) => r.dias.map((d) => ({ r, d })));
      abas.push({
        nome: ('Dias ' + nome).slice(0, 31), titulo: `Dias de cada servidor — ${rot}${sufixo}`, subtitulo: sub + ' · horas válidas: até 6h por dia',
        colunas: [{ rot: 'Matrícula', larg: 14, tipo: 'txt' }, { rot: 'Servidor(a)', larg: 38, tipo: 'txt' }, { rot: 'Data', larg: 12, tipo: 'centro' }, { rot: 'Dia', larg: 7, tipo: 'centro' },
          { rot: 'Trabalhado', larg: 12, tipo: 'hora' }, { rot: 'Válido', larg: 10, tipo: 'hora' }, { rot: 'Modalidade', larg: 24, tipo: 'centro' }, { rot: 'Observação', larg: 44, tipo: 'wrap' }],
        linhas: dias.map(({ r, d }) => ({ erro: !!d.foraEscala,
          v: [r.mat, r.nome, X.br(d.dia), sem(d), d.minutos, d.foraEscala ? null : d.valido,
            d.foraEscala ? 'Fora da escala (não pago)' : d.mod === 'comp' ? 'Compensação' : 'Pecúnia',
            d.foraEscala ? 'Dia não está na escala: não conta para pagamento nem compensação' : d.minutos > d.valido ? `Excedente de ${hm(d.minutos - d.valido)} não conta (limite de 6h por dia)` : ''] })),
        total: null,
      });
      nLin += R.length; nDias += dias.length;
    }
    if (!abas.length) return X.toast('Nada para exportar com os filtros atuais.', 'err');
    Planilha.baixar(`conferencia_recesso${teste ? '_TESTE' : ''}.xlsx`, Planilha.livro(abas));
    X.toast(`Conferência gerada: ${abas.length / 2} mês(es), ${nLin} linha(s) e ${nDias} dia(s).`, 'ok');
  }

  const comFora = (lista) => lista.filter((r) => r.fora && r.fora.length);
  function avisoFora(R) {
    const f = comFora(R); if (!f.length) return '';
    return `<div class="conf-fora" role="alert"><span class="cfo-ico" aria-hidden="true">!</span>
      <div class="cfo-corpo"><b class="cfo-tit">${f.length} servidor(es) com dia fora da escala</b>
      <p class="cfo-sub">Esses dias <b>não serão pagos</b>. Confira a escala ou a ficha antes de gerar o TXT.</p>
      <ul>${f.map((r) => `<li><span class="cfo-nome">${X.esc(r.nome)}<small>${X.esc(r.mat)}</small></span><span class="cfo-dias">${r.fora.map((d) => `<i>${X.esc(d)}</i>`).join('')}</span></li>`).join('')}</ul></div></div>`;
  }
  const textoFora = (f) => `ATENÇÃO: dia(s) FORA DA ESCALA não serão pagos:\n\n${f.slice(0, 12).map((r) => `${r.mat} ${r.nome}: ${r.fora.join(', ')}`).join('\n')}${f.length > 12 ? `\n... e mais ${f.length - 12}` : ''}\n\nGerar o TXT assim mesmo?`;

  function linhaConf(r, cm) {
    const chave = r.mat + '|' + r.mesRef, ab = conf.aberto.has(chave);
    const sit = r.erros.length ? '<span class="badge b-err">Erro</span>' : r.fora && r.fora.length ? '<span class="badge b-err">Dia fora da escala</span>' : r.avisos.length ? `<span class="badge b-warn">${r.avisos.length} aviso(s)</span>` : r.semFicha ? '<span class="badge b-info">Sem ficha</span>' : '<span class="badge b-ok">OK</span>';
    const det = ab ? `<tr class="det"><td colspan="12"><div class="cf-det">
        ${[...r.erros.map((x) => `<p class="cf-e">⛔ ${X.esc(x)}</p>`), ...r.avisos.map((x) => `<p class="cf-a">⚠ ${X.esc(x)}</p>`)].join('')}
        ${r.dias.length ? `<table class="dias"><thead><tr><th>Data</th><th class="num">Trabalhado</th><th class="num">Válido</th><th>Modalidade</th></tr></thead><tbody>
          ${r.dias.map((d) => `<tr class="${d.foraEscala ? 'fora' : ''}"><td class="dt">${X.br(d.dia)}</td><td class="num">${hm(d.minutos)}</td><td class="num"><b>${d.foraEscala ? '—' : hm(d.valido)}</b>${!d.foraEscala && d.minutos > d.valido ? ' <span class="muted small">(+' + hm(d.minutos - d.valido) + ' excedente)</span>' : ''}</td>
            <td>${d.foraEscala ? '<span class="badge b-err">Fora da escala: não pago</span>' : d.mod === 'comp' ? 'Compensação' : 'Pecúnia'}</td></tr>`).join('')}
          </tbody></table>` : ''}
        ${r.base != null ? `<p class="muted small">Teto do mês: ${hm(r.capMin)} · soma em pecúnia: ${hm(r.somaPecMin)}${r.acimaTeto > 0 ? ` · <b class="acima-txt">acima do teto (não pago): ${hm(r.acimaTeto)}</b>` : ''} · compensação: ${hm(r.compMin)} · valor da hora: ${Folha.brl(r.vh)}</p>` : ''}
      </div></td></tr>` : '';
    return `<tr class="${r.erros.length || (r.fora && r.fora.length) ? 'cf-erro' : ''}">
      <td class="chk"><button class="f-toggle sm ${ab ? 'on' : ''}" data-cfabrir="${X.esc(chave)}" title="Ver dias"><svg class="ico"><use href="#i-chev-r"/></svg></button></td>
      <td class="nome"><span class="cf-nome">${X.esc(r.nome) || '<span class="muted">—</span>'}</span><span class="cf-mat">${X.esc(r.mat)}</span></td>${cm ? `<td data-l="Mês">${X.nomeMes(r.mesRef)}</td>` : ''}
      <td class="num" data-l="Dias">${r.dias.length || '—'}</td><td class="num" data-l="Compensação">${r.dias.length ? r.dias.filter((d) => d.mod === 'comp').length : '—'}</td>
      <td class="num" data-l="Horas em pecúnia">${r.horasPec != null ? hm(r.horasPec) : '—'}</td><td class="num ${r.acimaTeto > 0 ? 'acima' : ''}" data-l="Acima do teto">${r.acimaTeto > 0 ? '+' + hm(r.acimaTeto) : '—'}</td><td class="num" data-l="Valor/hora">${r.vh != null ? cfmt(r.vh) : '—'}</td>
      <td class="num" data-l="Bruto"><b>${r.valor != null && r.base != null ? cfmt(r.valor) : '—'}</b></td><td class="num" data-l="IR">${r.valor != null && r.base != null ? cfmt(r.ir) : '—'}</td><td data-l="Situação">${sit}</td></tr>${det}`;
  }

  // ---------------- ESCALA ----------------
  const CAMPOS_ESC = ['matricula', 'area', 'unidade', 'secao', 'escala_texto', 'comp_dez', 'pec_dez', 'comp_jan', 'pec_jan', 'he_previas', 'adicional'];
  // Compensação marcada à mão (quem não está na portaria): gravada nos mesmos campos da portaria, com "MANUAL " na frente do
  // período. A leitura das datas ignora o texto, então para o cálculo é igual à portaria; o prefixo só serve para a tela distinguir.
  const MANUAL = 'MANUAL ';
  const ehManual = (r) => String(r?.portaria_periodo || '').startsWith('MANUAL');
  const daPortaria = (r) => !!r?.portaria_periodo && !ehManual(r);
  const precisaComp = (r) => !r.portaria_periodo && ((+r.comp_dez || 0) + (+r.comp_jan || 0)) > 0;
  const ordemDM = (a, b) => (((+a.slice(3, 5) + 5) % 12) * 100 + +a.slice(0, 2)) - (((+b.slice(3, 5) + 5) % 12) * 100 + +b.slice(0, 2));
  const datasEscalaTxt = (txt) => [...Folha.parseEscala(txt)].sort(ordemDM);

  // Datas de cada pessoa separadas em pecúnia e compensação, para ver de relance.
  function celulaDias(r) {
    const d = Folha.diasEscala(r);
    if (!d.dias.length) return '<span class="muted">Sem datas cadastradas</span>';
    const grupo = (mod, rot) => { const l = d.dias.filter((x) => x.mod === mod); return l.length ? `<div class="dg dg-${mod}"><span class="dg-rot">${rot} <b>${l.length}</b></span>${l.map((x) => `<i>${x.dm}</i>`).join('')}</div>` : ''; };
    const nota = precisaComp(r) ? '<small class="esc-pend">Fora da portaria: marque os dias de compensação em Editar.</small>'
      : ehManual(r) ? '<small class="muted">Compensação marcada à mão.</small>' : d.estimado ? '<small class="muted">Compensação estimada: a portaria ainda não foi importada.</small>' : '';
    return grupo('pec', 'Pecúnia') + grupo('comp', 'Compensação') + nota;
  }

  // Quantidades do Painel por mês, numa célula só (só os meses com algum dia).
  function celulaPainel(r) {
    const ln = [['Dez', r.pec_dez, r.comp_dez], ['Jan', r.pec_jan, r.comp_jan]].filter(([, p, c]) => +p || +c)
      .map(([m, p, c]) => `<span><b>${m}</b> ${+p || 0} pec. · ${+c || 0} comp.</span>`);
    return ln.length ? ln.join('') : '<span class="muted">Sem dias</span>';
  }

  // Marcação da compensação no formulário: as datas da escala viram botões (pecúnia / compensação).
  function renderComp() {
    const el = X.$('#esComp'), e = esc_.edit; if (!el || !e) return;
    const campo = (k) => X.$(`#vEscala [data-es="${k}"]`);
    if (daPortaria(e)) {
      const comp = Folha.datasDe(e.comp_datas || '');
      el.innerHTML = `<b>Dias de compensação</b><p class="muted small">Definidos pela portaria: ${comp.length ? comp.join(', ') : 'nenhum'}.</p>`;
      return;
    }
    const datas = datasEscalaTxt(campo('escala_texto')?.value || '');
    if (!e._comp) e._comp = new Set(ehManual(e) ? Folha.datasDe(e.comp_datas || '') : []);
    const quer = { 12: pn(campo('comp_dez')?.value || '0') || 0, 1: pn(campo('comp_jan')?.value || '0') || 0 };
    if (!datas.length) { el.innerHTML = '<b>Dias de compensação</b><p class="muted small">Digite as datas da escala acima para marcar quais dias são de compensação.</p>'; return; }
    const conta = (mes) => datas.filter((dm) => +dm.slice(3, 5) === mes && e._comp.has(dm)).length;
    const mesInfo = [[12, 'Dezembro'], [1, 'Janeiro']].filter(([m]) => quer[m] || datas.some((dm) => +dm.slice(3, 5) === m)).map(([m, nome]) => {
      const n = conta(m), q = quer[m], ok = n === q, mes = nome.toLowerCase();
      const txt = ok ? (q ? `${nome}: ${n} de ${q} dia(s) de compensação marcados ✓` : `${nome}: sem compensação ✓`)
        : n < q ? `${nome}: ${n} de ${q} marcados. O campo "Dias de compensação em ${mes}" diz ${q}, falta marcar ${q - n}.`
        : `${nome}: ${n} marcados, mas o campo "Dias de compensação em ${mes}" diz ${q}. Desmarque ${n - q} ou corrija o campo.`;
      const doMes = datas.filter((dm) => +dm.slice(3, 5) === m);
      const atalho = !ok && q > 0 && q === doMes.length ? ` <button type="button" class="btn sm" data-escomptodos="${m}">Marcar os ${q} dias de ${mes} como compensação</button>` : '';
      return `<span class="${ok ? 'cp-ok' : 'cp-dif'}">${txt}${atalho}</span>`;
    }).join('');
    const definida = e._compMexido || ehManual(e), precisa = !definida && (quer[12] + quer[1]) > 0;
    el.innerHTML = `<b>Dias de compensação</b> ${definida ? '<span class="badge b-info">Marcada à mão</span>' : precisa ? '<span class="badge b-err">Ainda não definida</span>' : ''}
      <p class="muted small">Clique nas datas que são de <b>compensação</b> (folga). As demais são <b>pecúnia</b> (pagas).${precisa || definida ? '' : ' Só é preciso marcar se a pessoa tiver dias de compensação.'}</p>
      <div class="cp-dias">${datas.map((dm) => `<button type="button" class="cp-d ${e._comp.has(dm) ? 'comp' : 'pec'}" data-escomp="${dm}" aria-pressed="${e._comp.has(dm)}">${dm}<small>${e._comp.has(dm) ? 'Compensação' : 'Pecúnia'}</small></button>`).join('')}</div>
      <p class="cp-cont">${mesInfo}</p>`;
  }
  // Valor da hora (com o adicional) de cada pessoa: base ÷ divisor × multiplicador, igual ao cálculo do pagamento.
  function horaCalculada(r) {
    const t = (D.totais || []).find((x) => Folha.normMat(x.matricula) === Folha.normMat(r.matricula)), base = t ? +t.total : 0;
    if (!base) return null;
    const P = D.param || {}, div = +P.divisor || 200, adic = r.adicional === '1.5x', mult = adic ? +P.mult15 || 1.5 : +P.mult2 || 2;
    const vh = Folha.arred(base / div * mult, 4);
    return { vh, tip: `Base ${Folha.brl(base)} ÷ ${div} × ${String(mult).replace('.', ',')} = ${vh.toLocaleString('pt-BR', { minimumFractionDigits: 4 })} por hora` };
  }
  function celulaHora(r) {
    if (+r.valor_hora > 0) return `<b title="Valor informado à mão; a base salarial não é usada para esta pessoa">${Folha.brl(+r.valor_hora)}</b><br><span class="badge b-warn">Informado</span>`;
    const h = horaCalculada(r);
    return h ? `<b title="${X.esc(h.tip)}">${Folha.brl(h.vh)}</b>` : '<span class="muted" title="Sem base salarial cadastrada">Sem base</span>';
  }
  function rEscala() {
    const el = X.$('#vEscala'); if (!el) return;
    if (D.erro) { el.innerHTML = avisoErro(); return; }
    if (!D.escala) return;
    const nomes = new Map(); for (const f of X.getHist()) nomes.set(Folha.normMat(f.rf_servidores.matricula), f.rf_servidores.nome); for (const t of D.totais || []) if (t.nome) nomes.set(t.matricula, t.nome); for (const r of D.escala) if (r.nome) nomes.set(r.matricula, r.nome);
    const f = esc_.filtro.trim().toUpperCase();
    const todos = D.escala.filter((r) => !f || [r.matricula, nomes.get(r.matricula), r.unidade, r.area, r.secao].some((v) => String(v || '').toUpperCase().includes(f)));
    const divs = new Map(D.escala.map((r) => [r.matricula, Folha.divPortaria(r)]));
    const nDiv = [...divs.values()].filter((x) => x.length).length, nPort = D.escala.filter(daPortaria).length;
    const nPend = D.escala.filter(precisaComp).length, nMan = D.escala.filter(ehManual).length;
    const vis = todos.filter((r) => (!esc_.soDiv || divs.get(r.matricula).length) && (!esc_.soComp || precisaComp(r)));
    const lista = vis.slice(0, esc_.limite);
    const e = esc_.edit;
    el.innerHTML = `
      <div class="conf-nota"><svg class="ico"><use href="#i-info"/></svg><span><b>Escala do recesso</b> (a aba “1. Painel Recesso” da planilha): quem trabalha, em quais dias e quantos dias são compensação ou pecúnia. Digite as datas como na planilha, por exemplo <code>21, 22 e 23/12/2026 e 04, 05 e 06/01/2027</code>.</span></div>
      <div class="es-barra">
        <div class="busca-caixa es-busca"><svg class="ico"><use href="#i-busca"/></svg><input type="search" id="esFiltro" value="${X.esc(esc_.filtro)}" placeholder="Matrícula, nome ou unidade" aria-label="Pesquisar na escala" autocomplete="off" spellcheck="false"></div>
        <div class="es-botoes">
          <label class="btn"><svg class="ico"><use href="#i-cloud"/></svg>Importar o Painel (aba 1)<input type="file" id="esArq" accept=".xlsx,.xlsm,.xls" hidden></label>
          <label class="btn"><svg class="ico"><use href="#i-cloud"/></svg>Importar a portaria (dias exatos)<input type="file" id="esPort" accept=".xlsx,.xlsm,.xls" hidden></label>
          <button class="btn primary" data-act="esNovo">Adicionar servidor</button>
        </div>
      </div>
      ${e ? formEsc(e) : ''}
      ${esc_.semPar ? `<div class="conf-vazio" style="text-align:left"><b>Portaria: ${esc_.semPar.length} nome(s) sem correspondência na escala</b> (não foram gravados). Confira se o nome está escrito diferente ou se a pessoa falta na escala:<br>${esc_.semPar.map((x) => X.esc(x)).join(' · ')}<br><button class="btn sm" data-act="esFechaSem" style="margin-top:8px">Fechar aviso</button></div>` : ''}
      ${nPend ? `<div class="esc-aviso-comp" role="alert"><span class="eac-ico" aria-hidden="true">!</span>
        <div class="eac-corpo"><b>${nPend} servidor(es) fora da portaria precisam ter a compensação marcada à mão</b>
        <span>Enquanto isso, ficam fora do TXT de pagamento. Clique em <b>Editar</b> na linha da pessoa e marque quais datas são de compensação.</span></div>
        ${esc_.soComp ? '' : `<button class="btn sm" data-act="esVerComp">Mostrar só esses</button>`}</div>` : ''}
      <div class="es-filtros">
        <div class="es-chips" role="group" aria-label="Filtros da escala">
          <label class="es-chip ${esc_.soDiv ? 'on' : ''}"><input type="checkbox" id="esSoDiv" ${esc_.soDiv ? 'checked' : ''}>Só os que divergem da portaria</label>
          ${nPend || esc_.soComp ? `<label class="es-chip ${esc_.soComp ? 'on' : ''}"><input type="checkbox" id="esSoComp" ${esc_.soComp ? 'checked' : ''}>Só quem precisa marcar a compensação <b>${nPend}</b></label>` : ''}
        </div>
        <div class="es-resumo">${nPort ? `<span class="es-pill">${nPort} com dias da portaria</span>${nMan ? `<span class="es-pill">${nMan} marcado(s) à mão</span>` : ''}<span class="es-pill ${nDiv ? 'warn' : 'ok'}">${nDiv ? `${nDiv} divergem do Painel` : 'Nenhuma divergência com o Painel'}</span>` : '<span class="es-pill">Portaria ainda não importada</span>'}</div>
      </div>
      <p class="conf-status" title="Valor da hora = base salarial ÷ divisor × adicional (1,5x ou 2x)"><span class="dg-leg"><i class="pec">Pecúnia</i><i class="comp">Compensação</i></span> ${D.escala.length} servidor(es) na escala${f ? ` · ${todos.length} no filtro` : ''}${vis.length > lista.length ? ` · mostrando ${lista.length}` : ''}</p>
      <div class="tablewrap"><table class="cf stack">
        <thead><tr><th>Servidor(a)</th><th>Unidade</th><th>Escala</th><th title="Quantidade de dias de pecúnia e de compensação no Painel (aba 1 da planilha)">Dias no Painel</th><th class="num">Valor da hora</th><th></th></tr></thead>
        <tbody>${lista.map((r) => `<tr><td class="nome"><span class="es-nome">${X.esc(nomes.get(r.matricula) || '') || '<span class="muted">—</span>'}</span><small class="es-mat">${X.esc(r.matricula)}</small>${divs.get(r.matricula).length || precisaComp(r) ? `<span class="es-badges">${divs.get(r.matricula).length ? `<span class="badge b-warn" title="${X.esc('Diverge da portaria: ' + divs.get(r.matricula).join('; '))}">Diverge da portaria</span>` : ''}${precisaComp(r) ? '<span class="badge b-err" title="Fora da portaria: marque os dias de compensação em Editar">Marcar compensação</span>' : ''}</span>` : ''}</td>
          <td class="es-uni" data-l="Unidade">${X.esc(r.unidade || '') || '<span class="muted">—</span>'}</td><td class="esc-txt" data-l="Escala" title="${X.esc(r.escala_texto || '')}">${celulaDias(r)}</td>
          <td class="es-cont" data-l="Dias no Painel">${celulaPainel(r)}</td>
          <td class="num es-hora" data-l="Valor da hora">${celulaHora(r)}<small class="es-adic">adicional ${r.adicional === '1.5x' ? '1,5x' : '2x'}</small></td>
          <td class="es-acoes act"><button class="btn sm" data-esedit="${X.esc(r.matricula)}">Editar</button> <button class="btn sm danger icon-only" data-esdel="${X.esc(r.matricula)}" title="Excluir" aria-label="Excluir ${X.esc(r.matricula)}"><svg class="ico"><use href="#i-trash"/></svg></button></td></tr>`).join('') || '<tr><td colspan="6" class="vazio">Nenhum servidor na escala. Importe a aba 1 da planilha ou adicione manualmente.</td></tr>'}</tbody>
      </table></div>
      ${vis.length > lista.length ? `<div class="es-mais"><button class="btn" data-act="esMais">Mostrar mais (${vis.length - lista.length} restantes)</button></div>` : '<div class="es-fim"></div>'}`;
    if (esc_.edit) { dicaBase(); renderComp(); }
  }
  // Enquanto a matrícula é digitada (ou o adicional muda): mostra se a pessoa está na base, preenche o que já se sabe dela
  // (nome da base; unidade das fichas enviadas) e calcula o valor da hora. O que a pessoa digitar à mão nunca é sobrescrito.
  const semAcento = (t) => String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, ' ').trim().toUpperCase();
  function auto(el, valor) {   // preenche só se vazio ou se o valor atual foi posto por esta função; sem valor, limpa o que ela mesma pôs
    if (!el) return;
    const atual = el.value.trim(), foiAuto = el.dataset.auto != null && atual === el.dataset.auto;
    if (valor) { if (!atual || foiAuto) { el.value = valor; el.dataset.auto = valor; } }
    else if (foiAuto) { el.value = ''; delete el.dataset.auto; }
  }
  function dicaBase() {
    const w = X.$('#esBase'), form = X.$('#vEscala'); if (!w || !form) return;
    const campo = (k) => form.querySelector(`[data-es="${k}"]`);
    const mat = Folha.normMat(campo('matricula')?.value || ''), adic = campo('adicional')?.value;
    const vh = campo('valor_hora'), nomeEl = campo('nome'), uniEl = campo('unidade');
    const dicaVh = X.$('#esVhDica');
    const marcaVh = () => {   // valor da hora: verde = calculado pela base; sem destaque = digitado à mão
      if (!vh) return; const auto_ = vh.dataset.auto != null && vh.value.trim() === vh.dataset.auto; vh.classList.toggle('auto', auto_);
      if (dicaVh) dicaVh.textContent = auto_ ? 'Calculado pela base (já com o adicional). Digite outro valor só se quiser fixar à mão.' : vh.value.trim() ? 'Valor fixado à mão: a base não será usada. Apague para voltar ao cálculo pela base.' : 'Deixe vazio para calcular pela base salarial.';
    };
    if (!mat) { w.className = 'esc-base rz-w2'; w.textContent = ''; auto(vh, ''); auto(nomeEl, ''); auto(uniEl, ''); marcaVh(); return; }
    const t = (D.totais || []).find((x) => Folha.normMat(x.matricula) === mat);
    const ficha = X.getHist().find((f) => Folha.normMat(f.rf_servidores.matricula) === mat);
    auto(nomeEl, t && t.nome ? t.nome : ''); auto(uniEl, ficha && ficha.rf_servidores.unidade ? ficha.rf_servidores.unidade : '');
    const h = horaCalculada({ matricula: mat, adicional: adic });
    const difNome = t && t.nome && nomeEl && nomeEl.value.trim() && semAcento(nomeEl.value) !== semAcento(t.nome)
      ? ` Atenção: o nome digitado (${nomeEl.value.trim()}) é diferente do nome da base. Confira se a matrícula está certa.` : '';
    if (!t || !h) {
      w.className = 'esc-base rz-w2 sem'; w.textContent = (t ? 'Esta matrícula está na base, mas com valor zerado. Confira a base ou informe o valor da hora abaixo.' : 'Matrícula não encontrada na base salarial. Cadastre a pessoa em Base salarial ou informe o valor da hora abaixo.') + difNome;
      if (vh) vh.placeholder = 'sem base: informe'; auto(vh, ''); marcaVh(); return;
    }
    w.className = 'esc-base rz-w2 ' + (difNome ? 'sem' : 'ok');
    w.textContent = `✓ Na base: ${t.nome || mat}. Valor da hora ${Folha.brl(h.vh)} (${h.tip.replace(/ = .*/, '')}). Pode deixar o campo "Valor da hora" vazio.${difNome}`;
    if (vh) { auto(vh, pnum(h.vh.toFixed(2))); vh.title = h.tip; marcaVh(); }
  }
  function formEsc(e) {
    const hc = horaCalculada(e);
    const inp = (k, rot, ex = '') => `<label class="rz-f ${ex}">${rot}<input type="text" data-es="${k}" value="${X.esc(e[k] ?? '')}"></label>`;
    return `<div class="rz-card"><h3>${e._novo ? 'Adicionar servidor à escala' : 'Editar ' + X.esc(e.matricula)}</h3>
      <div class="rz-grid">
        <label class="rz-f">Matrícula<input type="text" data-es="matricula" value="${X.esc(e.matricula)}" ${e._novo ? '' : 'readonly'}></label>
        ${inp('nome', 'Nome')}${inp('area', 'Área')}${inp('unidade', 'Unidade')}${inp('secao', 'Seção')}
        <p class="esc-base rz-w2" id="esBase" aria-live="polite"></p>
        <label class="rz-f rz-w2">Datas da escala<input type="text" data-es="escala_texto" value="${X.esc(e.escala_texto || '')}" placeholder="21, 22 e 23/12/2026 e 04, 05 e 06/01/2027"></label>
        <div class="rz-w4 esc-comp" id="esComp"></div>
        ${inp('comp_dez', 'Dias de compensação em dezembro', 'rz-num')}${inp('pec_dez', 'Dias de pecúnia em dezembro', 'rz-num')}
        ${inp('comp_jan', 'Dias de compensação em janeiro', 'rz-num')}${inp('pec_jan', 'Dias de pecúnia em janeiro', 'rz-num')}
        <label class="rz-f">Horas extras prévias<input type="text" data-es="he_previas" value="${X.esc(e.he_previas ?? '')}"><small class="muted">Desconta do teto de dezembro.</small></label>
        <label class="rz-f">Valor da hora (R$)<input type="text" inputmode="decimal" data-es="valor_hora" value="${X.esc(e.valor_hora ? pnum(e.valor_hora) : '')}" placeholder="${X.esc(hc ? pnum(hc.vh.toFixed(2)) + ' (calculado)' : 'sem base: informe')}" title="${X.esc(hc ? hc.tip : 'Sem base salarial cadastrada')}"><small class="muted" id="esVhDica">Deixe vazio para calcular pela base salarial.</small></label>
        <label class="rz-f">Adicional<select data-es="adicional"><option value="2x" ${e.adicional !== '1.5x' ? 'selected' : ''}>2x (100%)</option><option value="1.5x" ${e.adicional === '1.5x' ? 'selected' : ''}>1,5x (50%)</option></select></label>
      </div>
      <details class="rz-ajuda"><summary>Como preencher</summary>
        <dl>
          <dt>Matrícula</dt><dd>com as letras, como <code>DF1234567</code> (maiúscula ou minúscula, tanto faz).</dd>
          <dt>Datas da escala</dt><dd>sempre com dia, mês <u>e ano</u>:
            <ul>
              <li>dias seguidos no mesmo mês: <code>21, 22 e 23/12/2026</code></li>
              <li>dezembro e janeiro: <code>21, 22 e 23/12/2026 e 04, 05 e 06/01/2027</code></li>
              <li>intervalo: <code>20 a 25/12/2026</code></li>
              <li>um dia só: <code>21/12/2026</code></li>
              <li class="no">sem o ano não funciona: <code>21, 22 e 23/12</code> (o sistema não lê nenhuma data)</li>
            </ul></dd>
          <dt>Dias de compensação e de pecúnia</dt><dd>número inteiro por mês: <code>0</code>, <code>1</code>, <code>2</code>… A soma dos dois é o total de dias daquele mês.</dd>
          <dt>Horas extras prévias</dt><dd>em horas, com vírgula se precisar: <code>6</code> ou <code>6,5</code> (6h30). Só desconta do teto de dezembro.</dd>
          <dt>Valor da hora</dt><dd>com vírgula nos centavos, como <code>212,49</code>. É o valor final da hora extra, <u>já com o adicional</u>. Deixe vazio para o sistema calcular pela base salarial.</dd>
          <dt>Nome, área, unidade e seção</dt><dd>texto livre. O nome pode ficar vazio se a pessoa já estiver na base.</dd>
        </dl>
        <p>Se a portaria for importada depois, as datas e a compensação dela passam a valer no lugar das digitadas aqui.</p></details>
      <div class="rz-bt"><button class="btn primary" data-act="esSalvar">Salvar</button><button class="btn" data-act="esCancelar">Cancelar</button></div></div>`;
  }
  function lerFormEsc() {
    const o = {};
    X.$('#vEscala').querySelectorAll('[data-es]').forEach((i) => { o[i.dataset.es] = i.value.trim(); });
    for (const k of ['comp_dez', 'pec_dez', 'comp_jan', 'pec_jan']) { const n = pn(o[k] || '0'); o[k] = isNaN(n) ? 0 : Math.max(0, Math.round(n)); }
    const h = pn(o.he_previas || '0'); o.he_previas = isNaN(h) ? 0 : Math.max(0, h);
    const vhEl = X.$('#vEscala [data-es=valor_hora]'); if (vhEl && vhEl.dataset.auto != null && vhEl.value.trim() === vhEl.dataset.auto) o.valor_hora = '';   // só calculado: continua vindo da base
    const vh = pn(o.valor_hora || ''); o.valor_hora = isNaN(vh) || vh <= 0 ? null : Math.round(vh * 10000) / 10000;
    o.matricula = Folha.normMat(o.matricula);
    const ed = esc_.edit || {};
    let periodo = ed.portaria_periodo ?? null, compDatas = ed.comp_datas ?? null, compMarcada = null;
    // Compensação marcada à mão (só para quem não está na portaria): grava as datas da escala e as de compensação
    if (!daPortaria(ed) && (ed._compMexido || ehManual(ed))) {
      const datas = datasEscalaTxt(o.escala_texto), comp = datas.filter((dm) => ed._comp && ed._comp.has(dm));
      periodo = datas.length ? MANUAL + datas.join(',') : null; compDatas = datas.length ? comp.join(',') : null;
      compMarcada = { datas, comp };
    }
    return { portaria_periodo: periodo, comp_datas: compDatas, ...o, _compMarcada: compMarcada };
  }

  // ---------------- BASE SALARIAL ----------------
  function rBase() {
    const el = X.$('#vBase'); if (!el) return;
    if (D.erro) { el.innerHTML = avisoErro(); return; }
    if (!D.baseSt) return;
    const b = D.baseSt, tem = b.servidores > 0;
    const quando = b.atualizado_em ? new Date(b.atualizado_em).toLocaleString('pt-BR') : '';
    el.innerHTML = `
      <div class="conf-nota"><svg class="ico"><use href="#i-lock"/></svg><span><b>Base salarial</b> (a aba “2. Base_Dados”): matrícula, rubrica e valor de cada servidor. Fica no banco e só é lida por quem fez login. O sistema soma as rubricas listadas em <b>Parâmetros</b> para achar a base da hora extra.</span></div>
      <div class="conf-cards" style="grid-template-columns:repeat(3,1fr)">
        <div class="stat"><b>${b.servidores}</b><span>servidor(es) na base</span></div>
        <div class="stat"><b>${(b.linhas || 0).toLocaleString('pt-BR')}</b><span>linhas de rubrica</span></div>
        <div class="stat"><b style="font-size:15px">${quando || '—'}</b><span>${b.arquivo ? X.esc(b.arquivo) : 'nunca importada'}${b.atualizado_por ? ' · por ' + X.esc(b.atualizado_por) : ''}</span></div>
      </div>
      <div class="filters">
        <label class="btn ${tem ? '' : 'primary'}"><svg class="ico"><use href="#i-cloud"/></svg>${tem ? 'Substituir a base' : 'Importar a base'} (.xlsx ou .csv)<input type="file" id="bsArq" accept=".xlsx,.xlsm,.xls,.csv" hidden ${bs.ocupado ? 'disabled' : ''}></label>
        <div class="spacer"></div>
        ${tem ? '<button class="btn danger" data-act="bsLimpar"><svg class="ico"><use href="#i-trash"/></svg>Apagar a base</button>' : ''}
      </div>
      <p class="conf-status" id="bsStatus">${X.esc(bs.status)}</p>
      <div class="bs-busca">
        <div class="field"><span>Ver ou editar um servidor</span><input type="search" id="bsQ" value="${X.esc(bs.q)}" placeholder="digite a matrícula ou o nome" autocomplete="off"></div>
        <button class="btn" data-act="bsNovo">Adicionar servidor</button>
      </div>
      <div id="bsRes">${resultadosBase()}</div>
      ${bs.edit ? formBase() : ''}
      <div class="conf-vazio" style="text-align:left">Importar de novo <b>substitui</b> a base inteira, inclusive o que foi editado aqui. A planilha precisa ter as colunas <b>MATRÍCULA</b>, <b>SERVIDOR</b> (opcional), <b>RUBRICA</b> e <b>VALOR</b>; a aba “2. Base_Dados” da planilha do recesso já está nesse formato.</div>`;
  }
  function resultadosBase() {
    const q = bs.q.trim().toUpperCase(); if (q.length < 2) return '';
    const achados = (D.totais || []).filter((t) => String(t.matricula).includes(q) || String(t.nome || '').toUpperCase().includes(q));
    if (!achados.length) return '<p class="conf-status">Ninguém encontrado.</p>';
    return `<ul class="bs-lista">${achados.slice(0, 8).map((t) => `<li><button data-bsed="${X.esc(t.matricula)}"><b>${X.esc(t.matricula)}</b><span>${X.esc(t.nome || '—')}</span><em>base ${Folha.brl(+t.total)}</em></button></li>`).join('')}</ul>${achados.length > 8 ? `<p class="conf-status">Mais ${achados.length - 8}: digite mais letras.</p>` : ''}`;
  }
  const rubricasCalculo = () => D.param?.dados?.rubricas || [];
  // soma das rubricas da lista de Parâmetros (código repetido na lista conta de novo, como no cálculo)
  function totalEdit() {
    const v = new Map(); for (const l of bs.edit.linhas) { const n = pn(l.valor); if (!isNaN(n)) v.set(l.rubrica.trim(), (v.get(l.rubrica.trim()) || 0) + n); }
    return Folha.arred(rubricasCalculo().reduce((a, r) => a + (v.get(r.codigo) || 0), 0), 2);
  }
  function resumoEdit() {
    const t = totalEdit(), p = D.param.dados;
    return `Base da hora extra: <b>${Folha.brl(t)}</b> · valor da hora (2x): <b>${Folha.brl(Folha.arred(t / p.divisor * p.mult2, 4))}</b>`;
  }
  function formBase() {
    const e = bs.edit, desc = new Map(rubricasCalculo().map((r) => [r.codigo, r.descricao]));
    return `<div class="rz-card" id="bsForm"><h3>${e.novo ? 'Adicionar servidor à base' : X.esc(e.mat) + ' — ' + X.esc(e.nome || '')}</h3>
      <div class="rz-grid">
        <label class="rz-f">Matrícula<input type="text" data-bs="mat" value="${X.esc(e.mat)}" ${e.novo ? '' : 'readonly'}></label>
        <label class="rz-f rz-w2">Nome<input type="text" data-bs="nome" value="${X.esc(e.nome)}"></label>
      </div>
      <datalist id="bsRubs">${rubricasCalculo().map((r) => `<option value="${X.esc(r.codigo)}">${X.esc(r.descricao)}</option>`).join('')}</datalist>
      <div class="bs-rubs">
        <div class="bs-r bs-cab"><span>Rubrica</span><span>Descrição</span><span>Valor (R$)</span><span></span></div>
        ${e.linhas.map((l, i) => `<div class="bs-r"><input type="text" list="bsRubs" data-bsr="${i}" data-k="rubrica" value="${X.esc(l.rubrica)}" placeholder="código">
          <span class="bs-desc">${desc.has(l.rubrica) ? X.esc(desc.get(l.rubrica)) : '<span class="muted">não entra no cálculo</span>'}</span>
          <input type="text" inputmode="decimal" data-bsr="${i}" data-k="valor" value="${X.esc(l.valor)}">
          <button class="btn sm danger" data-bsrem="${i}" title="Tirar rubrica"><svg class="ico"><use href="#i-trash"/></svg></button></div>`).join('') || '<p class="muted small">Sem rubricas.</p>'}
      </div>
      <p class="bs-total" id="bsTotal">${resumoEdit()}</p>
      <div class="rz-bt"><button class="btn primary" data-act="bsSalvar">Salvar</button><button class="btn" data-act="bsAdd">Adicionar rubrica</button><button class="btn" data-act="bsCancelar">Cancelar</button>
        ${e.novo ? '' : '<span class="spacer"></span><button class="btn danger" data-act="bsExcluir">Excluir da base</button>'}</div></div>`;
  }
  async function abrirServidor(mat) {
    try {
      const r = await X.rpc('rf_base_servidor', { p_token: X.getToken(), p_matricula: mat });
      bs.edit = { novo: false, mat, nome: r.nome || '', linhas: (r.linhas || []).map((l) => ({ rubrica: String(l.rubrica), valor: (+l.valor).toFixed(2).replace('.', ',') })) };
      rBase(); X.$('#bsForm').scrollIntoView({ block: 'start', behavior: 'smooth' });
    } catch (e) { X.toast('Não consegui abrir: ' + e.message, 'err'); }
  }
  async function recarregarBase() { invalidar(); D.baseSt = null; await carregar(true); rBase(); }

  async function importarBase(arq) {
    if (typeof XLSX === 'undefined') return X.toast('Biblioteca de planilhas (XLSX) não carregou. Verifique a internet.', 'err');
    const st = (t) => { bs.status = t; const e = X.$('#bsStatus'); if (e) e.textContent = t; };
    bs.ocupado = true; st('Lendo o arquivo...');
    try {
      const wb = Folha.abrirPlanilha(await arq.arrayBuffer(), XLSX);
      const { linhas, aba } = Folha.importarBase(wb, XLSX);
      if (!linhas.length) throw new Error('Nenhuma linha encontrada.');
      const nMat = new Set(linhas.map((l) => l.matricula)).size;
      const trocar = D.baseSt && D.baseSt.servidores ? `Vai <b>SUBSTITUIR</b> a base atual (${D.baseSt.servidores} servidores) por` : 'Importar a base com';
      if (!await X.liberar('base_importar', 'Importar base salarial', `${trocar} ${nMat} servidores (${linhas.length} linhas, aba “${X.esc(aba)}”). Não feche a página até terminar.`, arq.name, true)) { bs.ocupado = false; st(''); return; }
      const T = 3000;
      for (let i = 0; i < linhas.length; i += T) {
        st(`Enviando para o banco: ${Math.min(i + T, linhas.length)} de ${linhas.length} linhas...`);
        await X.rpc('rf_base_importar', { p_token: X.getToken(), p_linhas: linhas.slice(i, i + T), p_limpar: i === 0, p_arquivo: arq.name });
      }
      invalidar(); D.baseSt = null; await carregar(true);
      st(`Pronto: ${nMat} servidores, ${linhas.length} linhas.`); X.toast('Base salarial importada.', 'ok');
    } catch (e) { st('Erro: ' + e.message); X.toast('Não consegui importar a base: ' + e.message, 'err'); }
    bs.ocupado = false; rBase();
  }

  // ---------------- PARÂMETROS ----------------
  function rParam() {
    const el = X.$('#vParam'); if (!el) return;
    if (D.erro) { el.innerHTML = avisoErro(); return; }
    if (!D.param || !pz.rascunho) return;
    const p = pz.rascunho, meta = D.param;
    const tabela = (p.tabelaIR || []).map((x) => `${x[0] == null ? 'acima' : pnum(x[0])}; ${pnum(+(x[1] * 100).toFixed(4))}; ${pnum(x[2])}`).join('\n');
    const rubs = (p.rubricas || []).map((x) => `${x.codigo}; ${x.descricao || ''}`).join('\n');
    const lay = (k, tit) => `<fieldset class="rz-fs"><legend>${tit}</legend>
        <label class="rz-f">Rubrica das horas extras<input type="text" data-pz="${k}.rubHE" value="${X.esc(p[k].rubHE)}"></label>
        <label class="rz-f">Rubrica do IR<input type="text" data-pz="${k}.rubIR" value="${X.esc(p[k].rubIR)}"></label>
        <label class="rz-f">Cálculo do IR<select data-pz="${k}.ir"><option value="progressiva" ${p[k].ir === 'progressiva' ? 'selected' : ''}>Tabela progressiva (abaixo)</option><option value="fixa" ${p[k].ir === 'fixa' ? 'selected' : ''}>Alíquota fixa</option></select></label></fieldset>`;
    el.innerHTML = `
      <div class="conf-nota"><svg class="ico"><use href="#i-info"/></svg><span><b>Parâmetros</b> (a aba “5. Rubricas_HE” e as regras do cálculo). Qualquer pessoa com acesso pode alterar; fica registrado quem salvou por último${meta.atualizado_por ? ': <b>' + X.esc(meta.atualizado_por) + '</b>' + (meta.atualizado_em ? ' em ' + new Date(meta.atualizado_em).toLocaleString('pt-BR') : '') : ''}.</span></div>
      <div class="filters">
        <label class="btn"><svg class="ico"><use href="#i-cloud"/></svg>Preencher a partir da planilha (aba 5)<input type="file" id="pzArq" accept=".xlsx,.xlsm,.xls" hidden></label>
        <div class="spacer"></div>
        <span class="muted small" id="pzSujo">${pz.sujo ? 'Alterações ainda não salvas' : ''}</span>
        <button class="btn" data-act="pzDesfazer" ${pz.sujo ? '' : 'disabled'}>Descartar</button>
        <button class="btn primary" data-act="pzSalvar"><svg class="ico"><use href="#i-save"/></svg>Salvar parâmetros</button>
      </div>
      <div class="rz-wrap">
        <fieldset class="rz-fs"><legend>Cálculo da hora extra</legend>
          <label class="rz-f">Divisor da hora (mensal)<input type="text" data-pz="divisor" value="${pnum(p.divisor)}"></label>
          <label class="rz-f">Multiplicador “1,5x (50%)”<input type="text" data-pz="mult15" value="${pnum(p.mult15)}"></label>
          <label class="rz-f">Multiplicador “2x (100%)”<input type="text" data-pz="mult2" value="${pnum(p.mult2)}"></label>
          <label class="rz-f">Teto de horas extras por mês<input type="text" data-pz="limiteH" value="${pnum(p.limiteH)}"></label>
          <label class="rz-f">Horas válidas por dia (limite)<input type="text" data-pz="autorizadaH" value="${pnum((p.autorizadaMin || 360) / 60)}"></label>
          <label class="rz-f">IR — alíquota fixa (%)<input type="text" data-pz="aliquota" value="${pnum(+(p.aliquota * 100).toFixed(4))}"></label></fieldset>
        ${lay('dez', 'Layout de dezembro (exercício anterior)')}${lay('jan', 'Layout de janeiro')}
      </div>
      <div class="rz-wrap two">
        <fieldset class="rz-fs"><legend>Tabela progressiva do IR</legend>
          <p class="muted small">Uma faixa por linha: <code>até R$ ; alíquota % ; dedução R$</code>. Na última faixa escreva <code>acima</code>.</p>
          <textarea data-pz="tabelaIR" rows="8" spellcheck="false">${X.esc(tabela)}</textarea></fieldset>
        <fieldset class="rz-fs"><legend>Rubricas que formam a base da hora extra (${(p.rubricas || []).length})</legend>
          <p class="muted small">Uma por linha: <code>código ; descrição</code>. O sistema soma o valor destas rubricas de cada servidor na Base salarial. Código repetido conta duas vezes (como na planilha).</p>
          <textarea data-pz="rubricas" rows="14" spellcheck="false">${X.esc(rubs)}</textarea></fieldset>
      </div>`;
  }
  function lerCampoParam(t) {
    const p = pz.rascunho, k = t.dataset.pz, v = t.value;
    if (k === 'tabelaIR') {
      p.tabelaIR = v.split(/\r?\n/).map((l) => l.trim()).filter(Boolean).map((l) => {
        const [a, b, c] = l.split(';').map((s) => s.trim());
        return [/^(acima|inf|∞)?$/i.test(a) ? null : pn(a), pn(b) / 100, pn(c || '0') || 0];
      });
    } else if (k === 'rubricas') {
      p.rubricas = v.split(/\r?\n/).map((l) => l.trim()).filter(Boolean).map((l) => { const i = l.indexOf(';'); return i < 0 ? { codigo: l, descricao: '' } : { codigo: l.slice(0, i).trim(), descricao: l.slice(i + 1).trim() }; });
    } else if (k.includes('.')) { const [a, b] = k.split('.'); p[a][b] = v.trim(); }
    else if (k === 'autorizadaH') { const n = pn(v); if (!isNaN(n) && n > 0) p.autorizadaMin = Math.round(n * 60); }
    else if (k === 'aliquota') { const n = pn(v); if (!isNaN(n)) p.aliquota = n / 100; }
    else { const n = pn(v); if (!isNaN(n)) p[k] = n; }
    pz.sujo = true; const s = X.$('#pzSujo'); if (s) s.textContent = 'Alterações ainda não salvas';
    const b = X.$('#vParam [data-act="pzDesfazer"]'); if (b) b.disabled = false;
  }
  function validarParam(p) {
    const err = [];
    if (!(p.divisor > 0)) err.push('O divisor precisa ser maior que zero.');
    if (!(p.limiteH > 0)) err.push('O teto de horas precisa ser maior que zero.');
    if (!(p.mult15 > 0) || !(p.mult2 > 0)) err.push('Os multiplicadores precisam ser maiores que zero.');
    if (!(p.aliquota >= 0 && p.aliquota < 1)) err.push('Alíquota fixa inválida (use, por exemplo, 27,5).');
    for (const k of ['dez', 'jan']) if (!p[k].rubHE || !p[k].rubIR) err.push(`Informe as rubricas do layout de ${k === 'dez' ? 'dezembro' : 'janeiro'}.`);
    if (!p.rubricas.length) err.push('A lista de rubricas da base está vazia.');
    if ((p.tabelaIR || []).some((x) => (x[0] != null && isNaN(x[0])) || isNaN(x[1]) || isNaN(x[2]))) err.push('A tabela do IR tem uma linha inválida.');
    else if (p.tabelaIR.length && p.tabelaIR[p.tabelaIR.length - 1][0] != null) err.push('A última faixa da tabela do IR deve ser “acima”.');
    return err;
  }

  // ---------------- eventos ----------------
  async function acao(a, alvo) {
    try {
      if (a === 'recarregar') { D.erro = ''; await carregar(true); return render(); }
      if (a === 'esNovo') { esc_.edit = { _novo: true, matricula: '', adicional: '2x', comp_dez: 0, pec_dez: 0, comp_jan: 0, pec_jan: 0, he_previas: 0 }; return rEscala(); }
      if (a === 'esFechaSem') { esc_.semPar = null; return rEscala(); }
      if (a === 'esVerComp') { esc_.soComp = true; esc_.limite = 100; return rEscala(); }
      if (a === 'esCancelar') { esc_.edit = null; return rEscala(); }
      if (a === 'esMais') { esc_.limite += 200; return rEscala(); }
      if (a === 'esSalvar') {
        const o = lerFormEsc(); if (!o.matricula) return X.toast('Informe a matrícula.', 'err');
        if (X.$('#vEscala [data-es=valor_hora]')?.value.trim() && o.valor_hora == null) return X.toast('Valor da hora inválido. Use um número maior que zero, como 184,33.', 'err');
        const cm = o._compMarcada; delete o._compMarcada;
        let cTxt = '';
        if (cm) {   // confere a marcação com a quantidade de compensação da escala, mês a mês
          const dif = [[12, 'dezembro', o.comp_dez], [1, 'janeiro', o.comp_jan]].map(([m, nome, q]) => [nome, cm.comp.filter((dm) => +dm.slice(3, 5) === m).length, q]).filter(([, n, q]) => n !== q);
          if (dif.length && !confirm(`Os dias marcados não batem com os campos "Dias de compensação":\n\n${dif.map(([nome, n, q]) => `${nome}: ${n} dia(s) marcado(s), o campo diz ${q}`).join('\n')}\n\nO cálculo vai usar os dias marcados. Salvar assim mesmo?`)) return;
          cTxt = ` Compensação marcada à mão: <b>${cm.comp.length ? cm.comp.join(', ') : 'nenhum dia'}</b>.`;
        }
        const hTxt = o.valor_hora ? ` Valor da hora informado à mão: <b>${Folha.brl(o.valor_hora)}</b> (a base salarial deixa de ser usada para esta pessoa).` : '';
        if (!await X.liberar('escala_salvar', 'Salvar escala', `Gravar a escala de <b>${X.esc(o.matricula)}</b>.${cTxt}${hTxt}`, o.matricula + (cm ? ' · compensação: ' + (cm.comp.join(',') || 'nenhuma') : '') + (o.valor_hora ? ' · valor da hora R$ ' + String(o.valor_hora).replace('.', ',') : ''))) return;
        await X.rpc('rf_escala_salvar', { p_token: X.getToken(), p_linha: o });
        D.escala = await X.rpc('rf_escala_listar', { p_token: X.getToken() }); conf.plan = null; esc_.edit = null; X.toast('Escala salva.', 'ok'); return rEscala();
      }
      if (a === 'bsNovo') { bs.edit = { novo: true, mat: '', nome: '', linhas: [{ rubrica: '', valor: '' }] }; return rBase(); }
      if (a === 'bsCancelar') { bs.edit = null; return rBase(); }
      if (a === 'bsAdd') { bs.edit.linhas.push({ rubrica: '', valor: '' }); return rBase(); }
      if (a === 'bsSalvar') {
        const e = bs.edit, mat = Folha.normMat(e.mat);
        if (!mat) return X.toast('Informe a matrícula.', 'err');
        if (e.novo && (D.totais || []).some((t) => t.matricula === mat)) return X.toast('Essa matrícula já está na base: busque por ela para editar.', 'err');
        const linhas = e.linhas.filter((l) => l.rubrica.trim() || String(l.valor).trim()).map((l) => ({ rubrica: l.rubrica.trim(), valor: pn(l.valor) }));
        if (linhas.some((l) => !l.rubrica || isNaN(l.valor))) return X.toast('Há rubrica sem código ou valor inválido.', 'err');
        if (!await X.liberar('base_salvar', 'Salvar base salarial', `Gravar a base salarial de <b>${X.esc(mat)}</b>.`, mat)) return;
        await X.rpc('rf_base_salvar_servidor', { p_token: X.getToken(), p_matricula: mat, p_nome: e.nome.trim(), p_linhas: linhas });
        bs.edit = null; bs.q = mat; await recarregarBase(); return X.toast('Base do servidor salva.', 'ok');
      }
      if (a === 'bsExcluir') {
        if (!await X.liberar('base_excluir', 'Excluir da base', `Excluir <b>${X.esc(bs.edit.mat)}</b> da base salarial.`, bs.edit.mat, true)) return;
        await X.rpc('rf_base_excluir_servidor', { p_token: X.getToken(), p_matricula: bs.edit.mat });
        bs.edit = null; bs.q = ''; await recarregarBase(); return X.toast('Removido da base.', 'ok');
      }
      if (a === 'bsLimpar') {
        if (!await X.liberar('base_limpar', 'Apagar toda a base', 'Apagar <b>TODA a base salarial</b> do banco. Será preciso importar de novo.', 'base inteira', true)) return;
        await X.rpc('rf_base_limpar', { p_token: X.getToken() }); invalidar(); D.baseSt = null; await carregar(true); bs.status = ''; X.toast('Base apagada.', 'ok'); return rBase();
      }
      if (a === 'pzDesfazer') { pz.rascunho = clone(D.param.dados); pz.sujo = false; return rParam(); }
      if (a === 'pzSalvar') {
        document.activeElement?.blur?.();
        const err = validarParam(pz.rascunho); if (err.length) return X.toast(err[0], 'err');
        if (!await X.liberar('param_salvar', 'Salvar parâmetros', 'Alterar os parâmetros do cálculo (vale para todos os servidores).', 'parâmetros')) return;
        await X.rpc('rf_param_salvar', { p_token: X.getToken(), p_dados: pz.rascunho });
        pz.sujo = false; invalidar(); D.param = null; await carregar(true); X.toast('Parâmetros salvos.', 'ok'); return rParam();
      }
    } catch (e) { X.toast(e.message || String(e), 'err'); }
  }

  function ligar() {
    document.querySelectorAll('#vistas button').forEach((b) => b.addEventListener('click', () => mostrar(b.dataset.vista)));
    for (const id of ['vConf', 'vEscala', 'vBase', 'vParam']) {
      const el = X.$('#' + id);
      el.addEventListener('click', async (e) => {
        const t = e.target;
        const ir = t.closest('[data-ir]'); if (ir) return irPara(ir.dataset.ir);
        const a = t.closest('[data-act]'); if (a) return acao(a.dataset.act, a);
        const qm = t.closest('[data-quem]'); if (qm) { conf.quem = qm.dataset.quem; return rConf(); }
        const ab = t.closest('[data-cfabrir]'); if (ab) { const m = ab.dataset.cfabrir; conf.aberto.has(m) ? conf.aberto.delete(m) : conf.aberto.add(m); return rConf(); }
        const be = t.closest('[data-bsed]'); if (be) return abrirServidor(be.dataset.bsed);
        const br_ = t.closest('[data-bsrem]'); if (br_) { bs.edit.linhas.splice(+br_.dataset.bsrem, 1); return rBase(); }
        const et = t.closest('[data-escomptodos]');
        if (et && esc_.edit) {
          const m = +et.dataset.escomptodos, s = esc_.edit._comp || (esc_.edit._comp = new Set());
          datasEscalaTxt(X.$('#vEscala [data-es="escala_texto"]')?.value || '').filter((dm) => +dm.slice(3, 5) === m).forEach((dm) => s.add(dm));
          esc_.edit._compMexido = true; return renderComp();
        }
        const ec = t.closest('[data-escomp]'); if (ec && esc_.edit) { const s = esc_.edit._comp || (esc_.edit._comp = new Set()); s.has(ec.dataset.escomp) ? s.delete(ec.dataset.escomp) : s.add(ec.dataset.escomp); esc_.edit._compMexido = true; return renderComp(); }
        const ed = t.closest('[data-esedit]'); if (ed) { const r = D.escala.find((x) => x.matricula === ed.dataset.esedit); if (r) { esc_.edit = { ...r }; rEscala(); X.$('#vEscala').scrollIntoView({ block: 'start' }); } return; }
        const dl = t.closest('[data-esdel]');
        if (dl) {
          try {
            if (!await X.liberar('escala_excluir', 'Excluir da escala', `Excluir <b>${X.esc(dl.dataset.esdel)}</b> da escala.`, dl.dataset.esdel, true)) return; await X.rpc('rf_escala_excluir', { p_token: X.getToken(), p_matricula: dl.dataset.esdel }); D.escala = D.escala.filter((x) => x.matricula !== dl.dataset.esdel); conf.plan = null; X.toast('Removido da escala.', 'ok'); rEscala(); }
          catch (er) { X.toast(er.message, 'err'); }
          return;
        }
        if (t.closest('#cfTxt')) {
          const nEr = conf.res.filter((r) => r.erros.length && (r.dias.length || r.noPainel)).length;
          if (nEr && !confirm(`${nEr} servidor(es) com erro ficarão FORA do TXT. Gerar mesmo assim?`)) return;
          const f = comFora(conf.res); if (f.length && !confirm(textoFora(f))) return;
          let n = 0, gerados = 0;
          for (const m of listaMeses()) {
            const rs = conf.res.filter((r) => r.mesRef === m), qtd = rs.filter((r) => !r.erros.length && r.valor > 0).length;
            if (!qtd) continue;
            const txt = Folha.gerarTxt(rs, m, conf.cfg, numDe(m)), nome = `recesso_${m}${ehRecesso(m) ? '' : '_TESTE'}.txt`;
            setTimeout(() => X.Txt.baixar(nome, txt, true), 450 * gerados++); n += qtd;
          }
          return n ? X.toast(gerados > 1 ? `${gerados} TXTs gerados (um por mês), ${n} lançamento(s).` : `TXT gerado: ${n} servidor(es).`, 'ok') : X.toast('Nada para gerar.', 'err');
        }
        if (t.closest('#cfComp')) return relatorioCompensacao();
        if (t.closest('#cfXls')) return conferenciaExcel();
        if (t.closest('#cfCsv')) {
          const L = ['mes;matricula;servidor;dias;comp;horas_pecunia;valor_hora;bruto;ir;situacao'];
          for (const r of conf.res) L.push([r.mesRef, r.mat, r.nome, r.dias.length, r.dias.filter((d) => d.mod === 'comp').length, r.horasPec != null ? hm(r.horasPec) : '', String(r.vh ?? '').replace('.', ','), String(r.valor ?? '').replace('.', ','), String(r.ir ?? '').replace('.', ','), [...r.erros, ...r.avisos].join(' | ')].join(';'));
          return X.Txt.baixar(`conferencia_${conf.mes}.csv`, '﻿' + L.join('\r\n'));
        }
      });
      el.addEventListener('input', (e) => {
        const t = e.target;
        if (t.id === 'bsQ') { bs.q = t.value; X.$('#bsRes').innerHTML = resultadosBase(); return; }
        if (t.dataset && (t.dataset.es === 'matricula' || t.dataset.es === 'adicional' || t.dataset.es === 'nome' || t.dataset.es === 'valor_hora')) { dicaBase(); return; }
        if (t.dataset && (t.dataset.es === 'escala_texto' || t.dataset.es === 'comp_dez' || t.dataset.es === 'comp_jan')) { renderComp(); return; }
        if (!bs.edit) return;
        if (t.dataset.bs) bs.edit[t.dataset.bs] = t.value;
        if (t.dataset.bsr != null) {
          bs.edit.linhas[+t.dataset.bsr][t.dataset.k] = t.value;
          if (t.dataset.k === 'rubrica') { const r = rubricasCalculo().find((x) => x.codigo === t.value.trim()); t.parentElement.querySelector('.bs-desc').textContent = r ? r.descricao : 'não entra no cálculo'; }
          X.$('#bsTotal').innerHTML = resumoEdit();
        }
      });
      el.addEventListener('keydown', (e) => { if (e.target.id === 'cfBusca' && e.key === 'Escape' && e.target.value) { e.target.value = ''; conf.q = ''; rConf(); X.$('#cfBusca')?.focus(); } });
      el.addEventListener('input', (e) => { if (e.target.id === 'cfBusca') { conf.q = e.target.value; const p = e.target.selectionStart; rConf(); const n = X.$('#cfBusca'); if (n) { n.focus(); n.setSelectionRange(p, p); } return; } if (e.target.id === 'esFiltro') { esc_.filtro = e.target.value; esc_.limite = 100; const p = e.target.selectionStart; rEscala(); const n = X.$('#esFiltro'); n.focus(); n.setSelectionRange(p, p); } });
      el.addEventListener('change', async (e) => {
        const t = e.target;
        if (t.id === 'cfSim') { conf.sim = +t.value; return rConf(); }
        if (t.id === 'cfMes') { conf.mes = t.value; conf.aberto.clear(); return rConf(); }
        if (t.id === 'cfRegra') { conf.regra = t.value; return rConf(); }
        if (t.id === 'esSoDiv') { esc_.soDiv = t.checked; return rEscala(); }
        if (t.id === 'esSoComp') { esc_.soComp = t.checked; esc_.limite = 100; return rEscala(); }
        if (t.id === 'cfSo') { conf.soAvisos = t.checked; return rConf(); }
        if (t.dataset.pz) return lerCampoParam(t);
        if (t.id === 'bsArq') { const f = t.files[0]; t.value = ''; return f && importarBase(f); }
        if (t.id === 'pzArq') {
          const f = t.files[0]; t.value = ''; if (!f) return;
          try {
            if (typeof XLSX === 'undefined') throw new Error('Biblioteca de planilhas (XLSX) não carregou.');
            const novo = Folha.importarParametros(Folha.abrirPlanilha(await f.arrayBuffer(), XLSX), XLSX);
            const p = pz.rascunho; Object.assign(p, { divisor: novo.divisor, mult15: novo.mult15, mult2: novo.mult2, limiteH: novo.limiteH, aliquota: novo.aliquota, rubricas: novo.rubricas });
            pz.sujo = true; rParam(); X.toast(`Lido da planilha: ${novo.rubricas.length} rubricas. Confira e clique em Salvar.`, 'ok');
          } catch (er) { X.toast('Não consegui ler: ' + er.message, 'err'); }
          return;
        }
        if (t.id === 'esPort') {
          const f = t.files[0]; t.value = ''; if (!f) return;
          try {
            if (typeof XLSX === 'undefined') throw new Error('Biblioteca de planilhas (XLSX) não carregou.');
            const itens = Folha.importarPortaria(Folha.abrirPlanilha(await f.arrayBuffer(), XLSX), XLSX);
            if (!itens.length) throw new Error('Nenhum servidor encontrado na planilha.');
            const nomes = new Map();
            for (const fi of X.getHist()) nomes.set(Folha.normMat(fi.rf_servidores.matricula), fi.rf_servidores.nome);
            for (const tt of D.totais || []) if (tt.nome) nomes.set(tt.matricula, tt.nome);
            for (const r of D.escala) if (r.nome) nomes.set(r.matricula, r.nome);
            const emEscala = new Set(D.escala.map((r) => r.matricula));
            for (const k of [...nomes.keys()]) if (!emEscala.has(k)) nomes.delete(k);
            const c = Folha.casarNomes(itens, nomes);
            if (!c.pares.length) throw new Error('Nenhum nome casou. Importe o Painel (aba 1) de novo para trazer os nomes e tente outra vez.');
            const aprox = c.pares.filter((x) => x.aprox).length;
            if (!await X.liberar('escala_portaria', 'Importar portaria', `Portaria: ${itens.length} servidor(es) lidos.<br>${c.pares.length} casaram com a escala${aprox ? ` (${aprox} com nome aproximado, por causa de acento perdido)` : ''}.<br>${c.sem.length + c.ambiguos.length} sem correspondência.<br>Gravar os dias exatos de pecúnia e compensação?`, f.name)) return;
            await X.rpc('rf_escala_portaria', { p_token: X.getToken(), p_linhas: c.pares.map((x) => ({ matricula: x.matricula, periodo: x.item.periodo, comp: x.item.comp })) });
            D.escala = await X.rpc('rf_escala_listar', { p_token: X.getToken() }); conf.plan = null;
            esc_.semPar = [...c.sem, ...c.ambiguos].map((x) => x.nome); if (!esc_.semPar.length) esc_.semPar = null;
            esc_.soDiv = false; X.toast(`Portaria gravada para ${c.pares.length} servidor(es).`, 'ok'); rEscala();
          } catch (er) { X.toast('Não consegui importar a portaria: ' + er.message, 'err'); }
          return;
        }
        if (t.id === 'esArq') {
          const f = t.files[0]; t.value = ''; if (!f) return;
          try {
            if (typeof XLSX === 'undefined') throw new Error('Biblioteca de planilhas (XLSX) não carregou.');
            const linhas = Folha.importarEscala(Folha.abrirPlanilha(await f.arrayBuffer(), XLSX), XLSX);
            if (!linhas.length) throw new Error('Nenhum servidor encontrado na aba 1.');
            const rep = linhas.filter((l) => l.repetida).length;
            if (!await X.liberar('escala_substituir', 'Importar a escala', `Importar ${linhas.length} servidor(es) da planilha. Isso <b>SUBSTITUI</b> a escala atual (${D.escala.length}).${rep ? `<br>${rep} matrícula(s) repetidas na planilha foram unidas em uma só.` : ''}`, f.name, true)) return;
            const n = await X.rpc('rf_escala_substituir', { p_token: X.getToken(), p_linhas: linhas.map(({ repetida, ...r }) => r) });
            D.escala = await X.rpc('rf_escala_listar', { p_token: X.getToken() }); conf.plan = null; X.toast(`Escala importada: ${n} servidor(es).`, 'ok'); rEscala();
          } catch (er) { X.toast('Não consegui importar a escala: ' + er.message, 'err'); }
        }
      });
    }
  }

  // TXT de pagamento das fichas escolhidas (mesmo cálculo e layout da Conferência), um arquivo por mês.
  // O valor é o do mês inteiro de cada servidor, para o teto de horas valer certo.
  async function exportarPagamento(ids) {
    await carregar(true);
    if (D.erro) throw new Error(D.erro);
    const falta = prontos().slice(0, 3).filter((x) => !x.ok);
    if (falta.length) throw new Error('Preencha antes: ' + falta.map((x) => x.t).join(', ') + '.');
    await carregarDias();
    if (conf.erroDias) throw new Error(conf.erroDias);
    conf.plan = null; montar();
    const sel = X.getHist().filter((f) => ids.includes(f.id));
    const mats = new Set(sel.map((f) => Folha.normMat(f.rf_servidores.matricula)));
    const ms = [...new Set(sel.flatMap((f) => (X.diasCache.get(f.id) || []).map((d) => d.dia.slice(0, 7))))].sort();
    const fm = new Map([...fichasMap()].filter(([k]) => mats.has(k)));
    const out = { arquivos: [], comErro: [], fora: [], teste: false };
    for (const m of ms) {
      const res = Folha.calcular(conf.plan, fm, { mes: m, mesNum: numDe(m), simulado: !ehRecesso(m), regra: conf.regra, cfg: conf.cfg }).filter((r) => mats.has(r.mat) && r.tem);
      out.fora.push(...comFora(res));
      for (const r of res) if (r.erros.length) out.comErro.push({ mat: r.mat, nome: r.nome, mes: m, msg: r.erros.join(' ') });
      const qtd = res.filter((r) => !r.erros.length && r.valor > 0).length;
      if (!qtd) continue;
      if (!ehRecesso(m)) out.teste = true;
      out.arquivos.push({ nome: `recesso_${m}${ehRecesso(m) ? '' : '_TESTE'}.txt`, txt: Folha.gerarTxt(res, m, conf.cfg, numDe(m)), qtd });
    }
    return out;
  }

  // Para o lançamento manual de ponto (aba Importar): servidores já conhecidos na escala e na base. Só leitura.
  const carregarDados = () => carregar(false);
  const conhecidos = () => [
    ...(D.escala || []).map((r) => ({ matricula: r.matricula, nome: r.nome || '', unidade: r.unidade || '' })),
    ...(D.totais || []).map((t) => ({ matricula: t.matricula, nome: t.nome || '', unidade: '' })),
  ];

  root.Recesso = { init(ctx) { X = ctx; ligar(); }, limpar, aoAtualizar, aoCarregando, exportarPagamento, textoFora, carregarDados, conhecidos };
})(window);
