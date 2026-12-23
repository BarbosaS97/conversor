/* Cálculo do recesso forense: lê a planilha (Painel + Base), cruza com as fichas e gera o TXT.
   Tudo roda no navegador. Nada daqui é enviado ou gravado.
   MODELO PARA TESTE: as regras abaixo reproduzem a planilha RECESSO_FORENSE_2026-2027.xlsx. */
(function (root) {
  'use strict';

  // ===== CONFIGURAÇÃO (rubricas e IR podem ser trocadas na tela) =====
  const CFG_PADRAO = () => ({
    autorizadaMin: 360,                                   // 6h por dia (coluna "AUTORIZADA" da planilha)
    dez: { rubHE: '261094', rubIR: '511157', ir: 'progressiva' },   // exemplo "txt dezembro" (exercício anterior)
    jan: { rubHE: '114050', rubIR: '511001', ir: 'fixa' },          // exemplo "txt janeiro"
  });
  // Tabela progressiva que reproduz o exemplo de dezembro (100/100 registros): [limite, alíquota, dedução]
  const TABELA_IR = [[2112, 0, 0], [2826.65, 0.075, 158.40], [3751.05, 0.15, 370.40], [4664.68, 0.225, 651.73], [Infinity, 0.275, 884.96]];

  // ===== utilitários =====
  const normMat = (s) => String(s == null ? '' : s).replace(/[\s ]+/g, '').toUpperCase();
  const arred = (x, d) => { const f = 10 ** d; return Math.sign(x) * Math.round((Math.abs(x) + 1e-9) * f) / f; };   // ROUND do Excel (meio para longe do zero)
  const num = (v) => { if (typeof v === 'number') return v; const n = parseFloat(String(v == null ? '' : v).replace(/\./g, '').replace(',', '.')); return Number.isFinite(n) ? n : 0; };
  const hm = (min) => `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(Math.round(min % 60)).padStart(2, '0')}`;
  const brl = (v) => v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

  // "21, 22, 23 e 24/12/2026 e 04, 05 e 06/01/2027"  ->  Set de "DD/MM" (o ano é ignorado: a planilha tem erros de digitação nele)
  function parseEscala(txt) {
    const out = new Set(); const s = String(txt == null ? '' : txt).replace(/º/g, '');
    const re = /((?:\d{1,2}\s*(?:,|e|a|\s)\s*)*\d{1,2})\s*\/\s*(\d{1,2})\s*\/\s*\d{2,4}/g; let m;
    const p2 = (n) => String(n).padStart(2, '0');
    while ((m = re.exec(s))) {
      const tk = m[1].match(/\d{1,2}|\ba\b/g) || [], mes = +m[2];
      for (let i = 0; i < tk.length; i++) {
        if (tk[i] === 'a') continue;
        const ini = +tk[i];
        if (tk[i + 1] === 'a' && tk[i + 2]) { for (let d = ini; d <= +tk[i + 2]; d++) out.add(`${p2(d)}/${p2(mes)}`); i += 2; }
        else out.add(`${p2(ini)}/${p2(mes)}`);
      }
    }
    return out;
  }

  // ===== leitura da planilha =====
  function lerPlanilha(buffer, XLSX) {
    const wb = XLSX.read(buffer, { type: 'array' });
    const aba = (pref) => { const n = wb.SheetNames.find((x) => x.trim().startsWith(pref)); if (!n) throw new Error(`Não achei a aba "${pref}..." na planilha.`); return XLSX.utils.sheet_to_json(wb.Sheets[n], { header: 1, raw: true, defval: null }); };
    const pn = aba('1.'), bs = aba('2.'), rb = aba('5.');
    if (!/MATR/i.test(String(pn[7]?.[3] || ''))) throw new Error('A aba 1 (Painel) não está no formato esperado (coluna D = MATRÍCULA na linha 8).');
    if (!/MATR/i.test(String(bs[3]?.[0] || ''))) throw new Error('A aba 2 (Base_Dados) não está no formato esperado (cabeçalho na linha 4).');

    const param = {}; for (let i = 4; i <= 8; i++) param[i] = rb[i]?.[4];
    const params = { divisor: num(param[4]) || 200, mult15: num(param[5]) || 1.5, mult2: num(param[6]) || 2, limiteH: num(param[7]) || 44, aliquota: num(param[8]) || 0.275 };
    const rubricas = []; for (let i = 4; i < rb.length; i++) { const c = rb[i]?.[0]; if (c != null && String(c).trim() !== '') rubricas.push(String(c).trim()); }

    const porMat = new Map();   // matrícula -> Map(rubrica -> soma)
    for (let i = 4; i < bs.length; i++) {
      const r = bs[i]; if (!r || r[0] == null) continue;
      const m = normMat(r[0]), rub = String(r[2] == null ? '' : r[2]).trim();
      let e = porMat.get(m); if (!e) { e = { nome: r[1] || '', rub: new Map() }; porMat.set(m, e); }
      e.rub.set(rub, (e.rub.get(rub) || 0) + num(r[3]));
    }
    const baseDe = (m) => { const e = porMat.get(m); if (!e) return null; let t = 0; for (const c of rubricas) t += e.rub.get(c) || 0; return t; };   // como o SUMPRODUCT(SUMIFS) da planilha

    const painel = new Map();
    for (let i = 8; i < pn.length; i++) {
      const r = pn[i]; if (!r || !r[3]) continue;
      const m = normMat(r[3]); if (!m) continue;
      let p = painel.get(m);
      if (!p) { p = { mat: m, area: r[0], unidade: r[1], secao: r[2], escala: new Set(), comp: { 12: 0, 1: 0 }, pec: { 12: 0, 1: 0 }, adicional: r[14] || '2x (100%)', hePrev: 0, linhas: 0 }; painel.set(m, p); }
      p.linhas++;
      parseEscala(r[5]).forEach((d) => p.escala.add(d));
      p.comp[12] += num(r[9]); p.comp[1] += num(r[10]); p.pec[12] += num(r[11]); p.pec[1] += num(r[12]);
      p.hePrev = Math.max(p.hePrev, num(r[8]));
      if (!p.nome) p.nome = r[4] && r[4] !== 'NÃO ENCONTRADO' ? r[4] : '';
    }
    return { painel, params, rubricas, baseDe, nBase: porMat.size, nomeBase: (m) => porMat.get(m)?.nome || '' };
  }

  // ===== cálculo =====
  function irDe(valor, tipo, aliquota, tabela) {
    if (tipo === 'fixa') return arred(valor * aliquota, 2);
    for (const [lim, a, d] of (tabela && tabela.length ? tabela : TABELA_IR)) if (lim == null || valor <= lim) return arred(Math.max(0, valor * a - d), 2);
    return 0;
  }

  /* fichas: Map(matrícula -> {nome, unidade, dias:[{dia:'AAAA-MM-DD', minutos}]})
     opcoes: {mes:'AAAA-MM', regra:'ultimos'|'primeiros'|'menores', cfg}. Só dias da escala são pagos. */
  function calcular(plan, fichas, op) {
    const cfg = op.cfg, mesNum = op.mesNum || +op.mes.slice(5, 7), ano = +op.mes.slice(0, 4);   // mesNum: coluna do Painel / layout (no modo teste pode diferir do mês real das fichas)
    const conf = mesNum === 12 ? cfg.dez : cfg.jan;
    const hoje = op.hoje || new Date().toLocaleDateString('sv-SE');   // AAAA-MM-DD no horário local
    const res = [];
    const mats = new Set([...plan.painel.keys(), ...fichas.keys()]);
    for (const m of mats) {
      const p = plan.painel.get(m), f = fichas.get(m);
      const r = { mat: m, nome: f?.nome || p?.nome || plan.nomeBase(m) || '', unidade: f?.unidade || p?.unidade || '', avisos: [], erros: [], dias: [], tem: !!f, noPainel: !!p };
      const dias = [...new Map((f?.dias || []).filter((d) => d.dia.startsWith(op.mes)).map((d) => [d.dia, d])).values()].sort((a, b) => a.dia.localeCompare(b.dia));
      const port = !!(p && p.compDatas && !op.simulado);   // dias exatos da portaria (no modo teste as datas não valem)
      const nComp = !p ? 0 : port ? [...p.compDatas].filter((d) => mesDe(d) === mesNum).length : p.comp[mesNum] || 0;
      const nPecPrev = !p ? 0 : port ? p.periodoPort.filter((d) => mesDe(d) === mesNum && !p.compDatas.has(d)).length : p.pec[mesNum] || 0;
      r.nComp = nComp; r.previstos = nComp + nPecPrev;
      // Recesso em andamento: as comparações de quantidade de dias só consideram os dias da escala que já passaram.
      // O dia de hoje só conta se a ficha já trouxer esse dia (ninguém manda a ficha de um dia que ainda está trabalhando).
      // Dias da escala ainda por vir não geram aviso. Não muda o cálculo dos valores. No modo teste as datas não valem.
      const isoDe = (dm) => `${ano}-${dm.slice(3, 5)}-${dm.slice(0, 2)}`;
      const temHoje = dias.some((d) => d.dia === hoje);
      const futuros = !p || op.simulado ? [] : [...p.escala].filter((dm) => mesDe(dm) === mesNum && (isoDe(dm) > hoje || (isoDe(dm) === hoje && !temHoje)));
      const prevHoje = Math.max(0, r.previstos - futuros.length);
      const compHoje = !p ? 0 : port ? [...p.compDatas].filter((dm) => mesDe(dm) === mesNum && !futuros.includes(dm) && isoDe(dm) <= hoje).length : futuros.length ? null : nComp;   // null: ainda não dá para saber
      r.previstosAteHoje = prevHoje; r.diasFuturos = futuros.length;
      if (p && !f && !r.previstos) continue;            // do Painel, sem dias neste mês: não interessa aqui
      res.push(r);
      if (!p) { if (dias.length) r.erros.push('Não está no Painel: não será incluído no TXT.'); else continue; }
      if (p && !f) { if (prevHoje) r.avisos.push(`Painel prevê ${prevHoje} dia(s) até hoje em ${String(mesNum).padStart(2, '0')}/${ano} e não há ficha enviada.`); r.semFicha = true; }
      if (!dias.length) { if (f) r.avisos.push('Ficha sem dias neste mês.'); r.horasPec = 0; r.valor = 0; r.ir = 0; continue; }

      // validade do dia e modalidade
      const dmDe = (d) => d.dia.slice(8, 10) + '/' + d.dia.slice(5, 7);
      for (const d of dias) {
        d.valido = Math.min(d.minutos, cfg.autorizadaMin);
        d.foraEscala = !op.simulado && !!p && !p.escala.has(dmDe(d));
      }
      const dentro = dias.filter((d) => !d.foraEscala);       // só eles contam para pagamento e compensação
      const ordem = dentro.map((d, i) => i);
      if (op.regra === 'menores') ordem.sort((a, b) => dentro[a].valido - dentro[b].valido || b - a);
      else if (op.regra === 'primeiros') ordem.sort((a, b) => a - b);
      else ordem.sort((a, b) => b - a);
      const comp = new Set(ordem.slice(0, Math.min(nComp, dentro.length)).map((i) => dentro[i]));
      // Sem os dias exatos (portaria ou marcação à mão), a compensação é estimada nas DATAS DA ESCALA do mês (os últimos ou os
      // primeiros dias dela, como mostra a aba Escala), e não nos dias que já chegaram: assim, no meio do recesso, os dias já
      // enviados não viram compensação só por serem os mais recentes. "Menores" depende das horas, então usa os dias enviados.
      let compEsc = null;
      if (p && !port && !op.simulado && op.regra !== 'menores') {
        const doMes = [...p.escala].filter((dm) => mesDe(dm) === mesNum).sort((a, b) => +a.slice(0, 2) - +b.slice(0, 2));
        const n = Math.min(nComp, doMes.length);
        compEsc = new Set(op.regra === 'primeiros' ? doMes.slice(0, n) : doMes.slice(doMes.length - n));
      }
      for (const d of dias) d.mod = d.foraEscala ? 'fora' : (port ? p.compDatas.has(dmDe(d)) : compEsc ? compEsc.has(dmDe(d)) : comp.has(d)) ? 'comp' : 'pec';
      r.dias = dias;
      r.semPortaria = !!p && !port && nComp > 0;
      r.fora = dias.filter((d) => d.foraEscala).map(dmDe);

      if (p && !op.simulado && !p.escala.size) r.erros.push('Sem datas de escala cadastradas: não será incluído no TXT.');
      else if (r.fora.length) r.avisos.push(`ATENÇÃO: ${r.fora.length} dia(s) fora da escala NÃO foram pagos: ${r.fora.join(', ')}.`);
      const nCompReal = dentro.filter((d) => d.mod === 'comp').length;   // como a "CONFERÊNCIA COMP." da planilha
      if (p && compHoje != null && nCompReal !== compHoje && compHoje <= dentro.length) r.avisos.push(`Compensação nos dias trabalhados (${nCompReal} dia(s)) difere do Painel (${compHoje} dia(s)${futuros.length ? ' até hoje' : ''}).`);
      if (p && compHoje != null && compHoje > dentro.length) r.avisos.push(`Painel prevê ${compHoje} dia(s) de compensação${futuros.length ? ' até hoje' : ''}, mas só há ${dentro.length} dia(s) trabalhado(s) na escala.`);
      if (p && prevHoje && prevHoje !== dentro.length) r.avisos.push(`Dias trabalhados na escala (${dentro.length}) diferem dos previstos no Painel até hoje (${prevHoje}).`);
      // Fora da portaria e com compensação na escala: alguém precisa marcar os dias à mão (aba Escala). Até lá, fica fora do TXT.
      if (r.semPortaria && !op.simulado) { r.compIndefinida = true; r.erros.push('Compensação não definida: esta pessoa não está na portaria. Marque os dias de compensação na aba Escala (Editar). Fica fora do TXT até lá; os valores mostrados são uma estimativa.'); }
      else if (r.semPortaria) r.avisos.push('Sem datas da portaria: os dias de compensação foram estimados.');
      if (dentro.some((d) => d.minutos > cfg.autorizadaMin)) r.excedente = dentro.reduce((a, d) => a + Math.max(0, d.minutos - cfg.autorizadaMin), 0);

      const somaPec = dias.filter((d) => d.mod === 'pec').reduce((a, d) => a + d.valido, 0);
      const capMin = Math.max(0, mesNum === 12 ? plan.params.limiteH - (p ? p.hePrev : 0) : plan.params.limiteH) * 60;
      const pecMin = Math.min(somaPec, capMin);
      r.somaPecMin = somaPec; r.capMin = capMin; r.pecMin = pecMin; r.acimaTeto = Math.max(0, somaPec - capMin); r.compMin = dias.filter((d) => d.mod === 'comp').reduce((a, d) => a + d.valido, 0);
      if (somaPec > capMin) r.avisos.push(`Pecúnia (${hm(somaPec)}) passa do teto do mês (${hm(capMin)}): pagas só ${hm(capMin)}; ${hm(somaPec - capMin)} acima do teto não são pagas.`);

      const base = plan.baseDe(m);
      const vhFixo = p && p.valorHora > 0 ? p.valorHora : 0;   // valor da hora informado à mão na Escala: dispensa a base salarial
      if (base == null && !vhFixo) { r.erros.push('Matrícula não encontrada na Base_Dados (sem base salarial).'); r.valor = 0; r.ir = 0; continue; }
      if (!base && !vhFixo) r.erros.push(`Base de cálculo zerada (nenhuma das ${plan.rubricas.length} rubricas tem valor).`);
      if (vhFixo) r.avisos.push(`Valor da hora informado manualmente na Escala: ${brl(vhFixo)} (a base salarial não foi usada).`);
      const mult = /1[,.]5/.test(String(p?.adicional || '')) ? plan.params.mult15 : plan.params.mult2;
      const vh = vhFixo ? arred(vhFixo, 4) : arred(base / plan.params.divisor * mult, 4);
      const H = Math.floor(pecMin / 60), M = pecMin - H * 60;
      r.base = base || 0; r.vh = vh; r.horas = H; r.minutos = M; r.horasPec = pecMin;
      r.valor = arred(H * vh + M * (vh / 60), 2);
      r.ir = irDe(r.valor, conf.ir, plan.params.aliquota, plan.params.tabelaIR);
      r.liquido = arred(r.valor - r.ir, 2);
    }
    for (const r of res) { const p = plan.painel.get(r.mat); if (p && p.divPort && p.divPort.length) r.avisos.unshift('Painel diverge da portaria: ' + p.divPort.join('; ') + '.' + (p.compDatas && !op.simulado ? ' O cálculo usa os dias da portaria.' : '')); }
    // PDFs repetidos / matrículas repetidas no Painel
    for (const r of res) { const p = plan.painel.get(r.mat); if (p && p.linhas > 1) r.avisos.push(`Matrícula aparece ${p.linhas}x no Painel (somei os dias; a planilha original pagaria ${p.linhas}x).`); }
    return res.sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'));
  }


  // ===== DADOS DO BANCO -> "plano" usado pelo cálculo =====
  const PARAM_PADRAO = () => ({ divisor: 200, mult15: 1.5, mult2: 2, limiteH: 44, aliquota: 0.275, autorizadaMin: 360,
    dez: { rubHE: '261094', rubIR: '511157', ir: 'progressiva' }, jan: { rubHE: '114050', rubIR: '511001', ir: 'fixa' },
    tabelaIR: TABELA_IR.map((x) => [x[0] === Infinity ? null : x[0], x[1], x[2]]), rubricas: [] });
  const cfgDe = (p) => ({ autorizadaMin: p.autorizadaMin || 360, dez: p.dez, jan: p.jan });

  // ===== Datas da portaria =====
  // Lê textos como "21, 22 e 23/12/2026 e 04, 05 e 06/01/2027", "20 a 25/12/2025" ou "02, 03 e 06" (mês subentendido). Devolve ["21/12", ...] sem repetir.
  function datasDe(txt) {
    let t = String(txt == null ? '' : txt);
    t = t.replace(/(\d{1,2})\s+a\s+(\d{1,2})/gi, (_, a, b) => { a = +a; b = +b; const o = []; for (let i = a; i <= b && i - a < 40; i++) o.push(i); return o.join(', '); });
    const re = /(\d{1,2})(?:\/(\d{1,2})(?:\/\d{2,4})?)?/g; let m, pend = [], out = [], ultMes = 0, ultDia = 0;
    const solta = (mes) => { for (const d of pend) { out.push(String(d).padStart(2, '0') + '/' + String(mes).padStart(2, '0')); ultDia = d; } pend = []; ultMes = mes; };
    while ((m = re.exec(t))) {
      if (m[2]) { pend.push(+m[1]); solta(+m[2]); } else pend.push(+m[1]);
    }
    if (pend.length) { const mes = ultMes ? (pend[0] < ultDia ? (ultMes % 12) + 1 : ultMes) : 12; solta(mes); }
    return [...new Set(out)];
  }
  const mesDe = (dm) => +dm.slice(3, 5);
  // Compara os números do Painel com os dias da portaria. Devolve [] se estiver tudo igual (ou se não houver portaria importada).
  function divPortaria(r) {
    if (!r || !r.portaria_periodo) return [];
    const per = datasDe(r.portaria_periodo), comp = new Set(datasDe(r.comp_datas || ''));
    const pec = per.filter((d) => !comp.has(d));
    const c = (lista, mes) => lista.filter((d) => mesDe(d) === mes).length;
    const msg = [];
    for (const [mes, nome, cp, pp] of [[12, 'dezembro', r.comp_dez, r.pec_dez], [1, 'janeiro', r.comp_jan, r.pec_jan]]) {
      const pc = c([...comp], mes), pe = c(pec, mes);
      if (pc !== (+cp || 0) || pe !== (+pp || 0)) msg.push(`em ${nome} a portaria tem ${pe} de pecúnia e ${pc} de compensação; o Painel tem ${+pp || 0} e ${+cp || 0}`);
    }
    const esc = new Set(datasDe(r.escala_texto || ''));
    if (esc.size && (esc.size !== per.length || per.some((d) => !esc.has(d)))) msg.push('as datas da escala do Painel são diferentes das da portaria');
    return msg;
  }
  // Dia a dia de cada pessoa: quais datas da escala são pecúnia e quais são compensação.
  // Com a portaria importada as datas de compensação são as exatas; sem ela, a compensação do Painel é estimada nos últimos dias de cada mês.
  function diasEscala(r) {
    const port = !!(r && r.portaria_periodo);
    const chave = (dm) => ((mesDe(dm) + 5) % 12) * 100 + (+dm.slice(0, 2));
    const lista = (port ? datasDe(r.portaria_periodo) : [...parseEscala(r && r.escala_texto)]).sort((a, b) => chave(a) - chave(b));
    const exato = port && r.comp_datas != null;
    let comp = new Set();
    if (exato) comp = new Set(datasDe(r.comp_datas));
    else for (const [mes, campo] of [[12, 'comp_dez'], [1, 'comp_jan']]) {
      const doMes = lista.filter((d) => mesDe(d) === mes), n = Math.min(+(r && r[campo]) || 0, doMes.length);
      doMes.slice(doMes.length - n).forEach((d) => comp.add(d));
    }
    return { dias: lista.map((dm) => ({ dm, mod: comp.has(dm) ? 'comp' : 'pec' })), estimado: !exato && comp.size > 0 };
  }
  const normNome = (s) => String(s == null ? '' : s).replace(/\ufffd/g, '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().replace(/\(.*?\)/g, '').replace(/[^A-Z]/g, '');
  function lev(a, b) {
    if (Math.abs(a.length - b.length) > 4) return 99;
    let p = Array.from({ length: b.length + 1 }, (_, j) => j);
    for (let i = 1; i <= a.length; i++) { const c = [i]; for (let j = 1; j <= b.length; j++) c[j] = Math.min(p[j] + 1, c[j - 1] + 1, p[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)); p = c; }
    return p[b.length];
  }
  // Casa nomes da portaria com matrículas. nomes: Map(matrícula -> nome). Devolve { pares:[{matricula, item, aprox}], sem:[item], ambiguos:[item] }
  function casarNomes(itens, nomes) {
    const idx = new Map(); const dup = new Set();
    for (const [mat, nome] of nomes) { const k = normNome(nome); if (!k) continue; if (idx.has(k)) dup.add(k); idx.set(k, mat); }
    const pares = [], sem = [], ambiguos = [], usados = new Set();
    for (const it of itens) {
      const k = normNome(it.nome); let mat = null, aprox = false;
      if (idx.has(k) && !dup.has(k)) mat = idx.get(k);
      else if (dup.has(k)) { ambiguos.push(it); continue; }
      else {
        let melhor = 99, quais = [];
        for (const [k2, m2] of idx) { const d = lev(k, k2); if (d < melhor) { melhor = d; quais = [m2]; } else if (d === melhor) quais.push(m2); }
        if (melhor <= 3 && quais.length === 1) { mat = quais[0]; aprox = true; }
      }
      if (!mat) { sem.push(it); continue; }
      if (usados.has(mat)) { ambiguos.push(it); continue; }
      usados.add(mat); pares.push({ matricula: mat, item: it, aprox });
    }
    return { pares, sem, ambiguos };
  }
  // célula que o Excel converteu em data (um dia só) vira "DD/MM/AAAA"; o resto fica como texto
  const celTxt = (v) => {
    if (v instanceof Date) v = Math.round(v.getTime() / 86400000) + 25569;
    if (typeof v === 'number' && v > 30000 && v < 80000) { const d = new Date(Math.round((v - 25569) * 86400000)); return `${String(d.getUTCDate()).padStart(2, '0')}/${String(d.getUTCMonth() + 1).padStart(2, '0')}/${d.getUTCFullYear()}`; }
    return v == null ? '' : String(v);
  };
  function importarPortaria(wb, XLSX) {   // planilha "Escalas Consolidadas": Servidor(a) | Seção | Período total | Pecúnia | Compensação | Total
    const rows = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { header: 1, raw: true, defval: null });
    let h = -1, c = {};
    for (let i = 0; i < Math.min(rows.length, 20) && h < 0; i++) {
      const t = (rows[i] || []).map((x) => String(x == null ? '' : x).toUpperCase());
      const iN = t.findIndex((x) => /^SERVIDOR/.test(x)), iP = t.findIndex((x) => /^PER/.test(x)), iC = t.findIndex((x) => /^COMP/.test(x));
      if (iN >= 0 && iP >= 0 && iC >= 0) { h = i; c = { n: iN, s: t.findIndex((x) => /^SE[^R]|LOTA/.test(x)), p: iP, c: iC }; }
    }
    if (h < 0) throw new Error('Não achei as colunas Servidor(a), Período total e Compensação.');
    const out = [];
    for (let i = h + 1; i < rows.length; i++) {
      const r = rows[i]; if (!r || !r[c.n] || !r[c.p]) continue;
      const nome = String(r[c.n]).trim(); if (/^SERVIDOR/i.test(nome)) continue;
      const per = datasDe(celTxt(r[c.p])); if (!per.length) continue;
      const comp = datasDe(celTxt(r[c.c])).filter((d) => per.includes(d));
      out.push({ nome, secao: String(r[c.s] || '').trim(), periodo: per.join(','), comp: comp.join(',') });
    }
    return out;
  }

  function montarPlano(param, escala, totais) {
    const painel = new Map();
    for (const r of escala) {
      const m = normMat(r.matricula);
      const port = !!r.portaria_periodo;
      painel.set(m, { mat: m, area: r.area, unidade: r.unidade, secao: r.secao, escala: port ? new Set(datasDe(r.portaria_periodo)) : parseEscala(r.escala_texto), escalaTexto: r.escala_texto,
        compDatas: port && r.comp_datas != null ? new Set(datasDe(r.comp_datas)) : null, periodoPort: port ? datasDe(r.portaria_periodo) : null, divPort: divPortaria(r),
        comp: { 12: +r.comp_dez || 0, 1: +r.comp_jan || 0 }, pec: { 12: +r.pec_dez || 0, 1: +r.pec_jan || 0 },
        adicional: r.adicional === '1.5x' ? '1,5x (50%)' : '2x (100%)', hePrev: +r.he_previas || 0, valorHora: +r.valor_hora > 0 ? +r.valor_hora : 0, linhas: 1, nome: r.nome || '' });
    }
    const tot = new Map((totais || []).map((t) => [normMat(t.matricula), t]));
    return { painel, rubricas: (param.rubricas || []).map((x) => x.codigo), nBase: tot.size,
      params: { divisor: +param.divisor || 200, mult15: +param.mult15 || 1.5, mult2: +param.mult2 || 2, limiteH: +param.limiteH || 44, aliquota: +param.aliquota || 0.275, tabelaIR: (param.tabelaIR || []).map((x) => [x[0] == null ? Infinity : +x[0], +x[1], +x[2]]) },
      baseDe: (m) => (tot.has(m) ? +tot.get(m).total : null), nomeBase: (m) => tot.get(m)?.nome || '' };
  }

  // ===== IMPORTAÇÃO DA PLANILHA (só um atalho para não digitar tudo) =====
  function abrirPlanilha(buffer, XLSX) { return XLSX.read(buffer, { type: 'array' }); }
  function abaDe(wb, XLSX, pref) {
    const n = wb.SheetNames.find((x) => x.trim().startsWith(pref));
    return n ? XLSX.utils.sheet_to_json(wb.Sheets[n], { header: 1, raw: true, defval: null }) : null;
  }
  const temAba = (wb, pref) => wb.SheetNames.some((x) => x.trim().startsWith(pref));

  function importarParametros(wb, XLSX) {   // aba "5. Rubricas_HE"
    const rb = abaDe(wb, XLSX, '5.'); if (!rb) throw new Error('Não achei a aba "5. Rubricas_HE".');
    const p = PARAM_PADRAO();
    const g = (i) => num(rb[i]?.[4]);
    if (g(4)) p.divisor = g(4); if (g(5)) p.mult15 = g(5); if (g(6)) p.mult2 = g(6); if (g(7)) p.limiteH = g(7); if (g(8)) p.aliquota = g(8);
    p.rubricas = [];
    for (let i = 4; i < rb.length; i++) { const c = rb[i]?.[0]; if (c != null && String(c).trim() !== '') p.rubricas.push({ codigo: String(c).trim(), descricao: String(rb[i][1] || '').trim() }); }
    return p;
  }

  function importarEscala(wb, XLSX) {   // aba "1. Painel Recesso": junta as linhas repetidas da mesma matrícula
    const pn = abaDe(wb, XLSX, '1.'); if (!pn) throw new Error('Não achei a aba "1. Painel Recesso".');
    if (!/MATR/i.test(String(pn[7]?.[3] || ''))) throw new Error('A aba 1 (Painel) não está no formato esperado.');
    const m = new Map();
    for (let i = 8; i < pn.length; i++) {
      const r = pn[i]; if (!r || !r[3]) continue;
      const mat = normMat(r[3]); if (!mat) continue;
      let e = m.get(mat);
      if (!e) { e = { matricula: mat, nome: typeof r[4] === 'string' ? r[4].trim() : '', area: r[0] || '', unidade: r[1] || '', secao: r[2] || '', escala_texto: '', comp_dez: 0, pec_dez: 0, comp_jan: 0, pec_jan: 0, he_previas: 0, adicional: /1[,.]5/.test(String(r[14] || '')) ? '1.5x' : '2x', repetida: 0 }; m.set(mat, e); }
      else e.repetida++;
      if (r[5]) e.escala_texto = e.escala_texto ? e.escala_texto + ' | ' + r[5] : String(r[5]);
      e.comp_dez += num(r[9]); e.comp_jan += num(r[10]); e.pec_dez += num(r[11]); e.pec_jan += num(r[12]);
      e.he_previas = Math.max(e.he_previas, num(r[8]));
    }
    return [...m.values()];
  }

  function importarBase(wb, XLSX) {   // aba "2. Base_Dados" ou qualquer planilha com colunas matrícula / servidor / rubrica / valor
    let rows = abaDe(wb, XLSX, '2.'); let nome = '2. Base_Dados';
    if (!rows) { nome = wb.SheetNames[0]; rows = XLSX.utils.sheet_to_json(wb.Sheets[nome], { header: 1, raw: true, defval: null }); }
    let h = -1, c = {};
    for (let i = 0; i < Math.min(rows.length, 15) && h < 0; i++) {
      const t = (rows[i] || []).map((x) => String(x == null ? '' : x).toUpperCase());
      const iM = t.findIndex((x) => /MATR/.test(x)), iR = t.findIndex((x) => /RUBRICA/.test(x)), iV = t.findIndex((x) => /VALOR/.test(x));
      if (iM >= 0 && iR >= 0 && iV >= 0) { h = i; c = { m: iM, n: t.findIndex((x) => /SERVIDOR|NOME/.test(x)), r: iR, v: iV }; }
    }
    if (h < 0) throw new Error('Não achei as colunas MATRÍCULA, RUBRICA e VALOR (a primeira linha de títulos deve estar entre as 15 primeiras).');
    const agg = new Map();
    for (let i = h + 1; i < rows.length; i++) {
      const r = rows[i]; if (!r || r[c.m] == null) continue;
      const mat = normMat(r[c.m]), rub = String(r[c.r] == null ? '' : r[c.r]).trim(); if (!mat || !rub) continue;
      const k = mat + '|' + rub; let e = agg.get(k);
      if (!e) { e = { matricula: mat, nome: c.n >= 0 ? String(r[c.n] || '').trim() : '', rubrica: rub, valor: 0 }; agg.set(k, e); }
      e.valor += num(r[c.v]);
    }
    return { linhas: [...agg.values()].map((e) => ({ ...e, valor: Math.round(e.valor * 100) / 100 })), aba: nome };
  }

  // ===== TXT =====
  const fmtValor = (v) => { let s = v.toFixed(2); s = s.endsWith('.00') ? s.slice(0, -3) : s.endsWith('0') ? s.slice(0, -1) : s; return s.replace('.', ','); };
  function gerarTxt(res, mes, cfg, mesNumOv) {
    const mesNum = mesNumOv || +mes.slice(5, 7), ano = +mes.slice(0, 4), conf = mesNum === 12 ? cfg.dez : cfg.jan;
    const ok = res.filter((r) => !r.erros.length && r.valor > 0);
    const dataRef = `01/01/${ano + 1}`, MES = String(mesNum);
    const linha = (m, rub, v) => (mesNum === 12
      ? [m, 0, dataRef, rub, fmtValor(v), 1, ano, MES]
      : [m, 0, rub, fmtValor(v), ano, MES]).join('\t');
    const cab = mesNum === 12 ? ['CODISERV', 'SEQUEDEPE', 'DATA_REF', 'RUBRICA', 'VALOR', 'QUANTIDADE', 'ANO', 'MÊS'] : ['CODISERV', 'SEQUEDEPE', 'RUBRICA', 'VALOR', 'ANO', 'MÊS'];
    const ls = [cab.join('\t')];
    ok.forEach((r) => ls.push(linha(r.mat, conf.rubHE, r.valor)));
    ok.filter((r) => r.ir > 0).forEach((r) => ls.push(linha(r.mat, conf.rubIR, r.ir)));
    return ls.join('\r\n') + '\r\n';
  }


  root.Folha = { datasDe, diasEscala, divPortaria, casarNomes, importarPortaria, PARAM_PADRAO, cfgDe, montarPlano, abrirPlanilha, temAba, importarParametros, importarEscala, importarBase, CFG_PADRAO, TABELA_IR, normMat, parseEscala, lerPlanilha, calcular, gerarTxt, fmtValor, hm, brl, arred };
})(window);
