// Leitor das folhas "Frequência por período – sábados, domingos e feriados".
// parseLinhas() é puro (recebe linhas de texto) para facilitar testes.
(function (root) {
  const HM = /\b(\d{1,2}):(\d{2})\b/g;

  const norm = (s) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase().trim();
  const hmToMin = (s) => { const [h, m] = s.split(':').map(Number); return h * 60 + m; };
  const minToHm = (n) => `${String(Math.floor(n / 60)).padStart(2, '0')}:${String(n % 60).padStart(2, '0')}`;
  const brToIso = (s) => { const m = s && s.match(/(\d{2})\/(\d{2})\/(\d{4})/); return m ? `${m[3]}-${m[2]}-${m[1]}` : null; };

  // Agrupa os itens de texto do pdf.js em linhas (mesmo Y), ordenadas por X.
  // Cada linha: { y, parts:[{x,s}], text }
  function itensParaLinhas(items) {
    const rows = [];
    for (const it of items) {
      if (!it.str || !it.str.trim()) continue;
      const x = it.transform[4], y = it.transform[5];
      let row = rows.find((r) => Math.abs(r.y - y) < 2.5);
      if (!row) { row = { y, parts: [] }; rows.push(row); }
      row.parts.push({ x, s: it.str.trim() });
    }
    rows.sort((a, b) => b.y - a.y);
    for (const r of rows) {
      r.parts.sort((a, b) => a.x - b.x);
      r.text = r.parts.map((p) => p.s).join(' ').replace(/\s+/g, ' ').trim();
    }
    return rows;
  }

  // O cabeçalho tem duas colunas (SERVIDOR | PERÍODO, UNIDADE | JORNADA...).
  // Acha o rótulo e devolve o texto da linha de baixo, na mesma coluna.
  function valorApos(rows, regexRotulo) {
    for (let i = 0; i < rows.length; i++) {
      const k = rows[i].parts.findIndex((p) => regexRotulo.test(norm(p.s)));
      if (k < 0) continue;
      const x0 = rows[i].parts[k].x - 5;
      const prox = rows[i].parts[k + 1];
      const x1 = prox ? prox.x - 5 : Infinity;
      const abaixo = rows[i + 1];
      if (!abaixo) return '';
      return abaixo.parts.filter((p) => p.x >= x0 && p.x < x1).map((p) => p.s).join(' ').replace(/\s+/g, ' ').trim();
    }
    return '';
  }

  function dataDoDia(dia, iniIso, fimIso) {
    const ini = new Date(iniIso + 'T12:00:00'), fim = new Date(fimIso + 'T12:00:00');
    for (let d = new Date(ini); d <= fim; d.setDate(d.getDate() + 1)) {
      if (d.getDate() === dia) return d.toISOString().slice(0, 10);
    }
    return null;
  }

  function parseLinhas(rows) {
    const linhas = rows.map((r) => r.text);
    const r = { matricula: '', nome: '', unidade: '', periodo_inicio: null, periodo_fim: null,
      jornada: '', dias: [], total_min: null, excedente_min: null, avisos: [] };

    const srv = valorApos(rows, /^SERVIDOR$/);
    const m = srv.match(/^(\S+)\s*-\s*(.+)$/);
    if (m) { r.matricula = m[1].trim(); r.nome = m[2].trim(); }
    else r.avisos.push('Servidor (matrícula/nome) não encontrado.');

    r.unidade = valorApos(rows, /^UNIDADE ADMINISTRATIVA$/);
    r.jornada = valorApos(rows, /^JORNADA$/);

    const per = valorApos(rows, /^PERIODO$/).match(/(\d{2}\/\d{2}\/\d{4})\s*a\s*(\d{2}\/\d{2}\/\d{4})/);
    if (per) { r.periodo_inicio = brToIso(per[1]); r.periodo_fim = brToIso(per[2]); }
    else r.avisos.push('Período não encontrado.');

    // Linhas de dia: "20 - Sexta (FERIADO) 07:06 13:05 05:59 359"
    for (const l of linhas) {
      const d = l.match(/^(\d{1,2})\s*-\s*(.+?)\s+((?:\d{1,2}:\d{2}\s+)+)(\d+)$/);
      if (!d) continue;
      const tempos = d[3].trim().split(/\s+/);
      const total = tempos.pop();            // último hh:mm = total do dia
      const batidas = tempos;
      const rotulo = d[2].trim();
      const n = norm(rotulo);
      const tipo = /\(/.test(rotulo) ? 'FERIADO' : n.startsWith('SAB') ? 'SABADO' : n.startsWith('DOM') ? 'DOMINGO' : 'OUTRO';
      const dia = parseInt(d[1], 10);
      const minutos = parseInt(d[4], 10);
      const iso = r.periodo_inicio ? dataDoDia(dia, r.periodo_inicio, r.periodo_fim) : null;
      const dd = { dia, data: iso, rotulo, tipo, batidas, minutos, avisos: [] };
      if (batidas.length % 2) dd.avisos.push('Batida sem par (entrada/saída).');
      let soma = 0;
      for (let i = 0; i + 1 < batidas.length; i += 2) soma += hmToMin(batidas[i + 1]) - hmToMin(batidas[i]);
      if (batidas.length % 2 === 0 && Math.abs(soma - minutos) > 1) dd.avisos.push(`Batidas somam ${minToHm(soma)}, relatório diz ${minToHm(minutos)}.`);
      if (hmToMin(total) !== minutos) dd.avisos.push('Hh:Mm e minutos do dia divergem.');
      if (!iso) dd.avisos.push('Dia fora do período.');
      r.dias.push(dd);
    }
    if (!r.dias.length) r.avisos.push('Nenhum dia encontrado.');

    const tr = linhas.map((l) => l.match(/Trabalhou\s+(\d+:\d{2})\s+(\d+)/i)).find(Boolean);
    if (tr) r.total_min = parseInt(tr[2], 10);
    else r.avisos.push('Total "Trabalhou" não encontrado.');

    // O total pode vir em "HORAS TRABALHADAS" ou em "HORAS EXCEDENTES" (varia conforme a ficha): vale qualquer um dos dois.
    const campo = (re) => { const h = valorApos(rows, re).match(/(\d+):(\d{2})/); return h ? hmToMin(h[0]) : null; };
    const trab = campo(/^HORAS TRABALHADAS/), exc = campo(/^HORAS EXCEDENTES/);
    r.excedente_min = exc;
    if (trab == null && exc == null) r.avisos.push('Quadro de resumo de horas não encontrado.');

    const soma = r.dias.reduce((a, x) => a + x.minutos, 0);
    if (r.total_min != null && soma !== r.total_min) r.avisos.push(`Soma dos dias (${minToHm(soma)}) difere do total (${minToHm(r.total_min)}).`);
    const ref = r.total_min != null ? r.total_min : soma;
    if ((trab != null || exc != null) && trab !== ref && exc !== ref) r.avisos.push('Total dos dias não bate com "Horas trabalhadas" nem com "Horas excedentes".');
    return r;
  }

  // Lê um File (PDF) com pdf.js e devolve os dados da folha.
  async function lerPdf(file, pdfjsLib) {
    const buf = await file.arrayBuffer();
    const pdf = await pdfjsLib.getDocument({ data: buf }).promise;
    let linhas = [];  // linhas com posição
    for (let p = 1; p <= pdf.numPages; p++) {
      const page = await pdf.getPage(p);
      const tc = await page.getTextContent();
      linhas = linhas.concat(itensParaLinhas(tc.items));
    }
    const r = parseLinhas(linhas);
    r.paginas = pdf.numPages;
    r.arquivo = file.name;
    return r;
  }

  root.Parser = { parseLinhas, lerPdf, itensParaLinhas, minToHm, hmToMin, norm };
  if (typeof module !== 'undefined') module.exports = root.Parser;
})(typeof window !== 'undefined' ? window : globalThis);
