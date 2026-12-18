/* Gerador de planilhas .xlsx formatadas (título, cabeçalhos agrupados, larguras, horas em hh:mm, valores em R$, linha de total,
   filtro e cabeçalho congelado, várias abas), sem depender de biblioteca. Abre no Excel 2007 ou mais novo.
   Planilha.livro([aba, ...]) devolve um Blob; Planilha.baixar(nome, blob) faz o download.
   aba = { nome, titulo, subtitulo, grupos: [[rótulo, colunaIni, colunaFim], ...], colunas: [{ rot, larg, tipo }], linhas: [{ v: [...], erro }], total: [...] }
   tipo: txt | centro | wrap | int | hora (minutos) | dec | brl */
(function (root) {
  'use strict';
  const enc = new TextEncoder();
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '');

  // ----- ZIP sem compressão (o suficiente para um .xlsx) -----
  const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
  const crc32 = (b) => { let c = 0xffffffff; for (let i = 0; i < b.length; i++) c = CRC[(c ^ b[i]) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  function zip(arquivos) {
    const partes = [], central = []; let desloc = 0;
    const agora = new Date(), hora = (agora.getHours() << 11) | (agora.getMinutes() << 5) | (agora.getSeconds() >> 1), dia = ((agora.getFullYear() - 1980) << 9) | ((agora.getMonth() + 1) << 5) | agora.getDate();
    for (const f of arquivos) {
      const nome = enc.encode(f.nome), dados = enc.encode(f.texto), crc = crc32(dados);
      const lh = new DataView(new ArrayBuffer(30));
      lh.setUint32(0, 0x04034b50, true); lh.setUint16(4, 20, true); lh.setUint16(6, 0x0800, true); lh.setUint16(8, 0, true); lh.setUint16(10, hora, true); lh.setUint16(12, dia, true);
      lh.setUint32(14, crc, true); lh.setUint32(18, dados.length, true); lh.setUint32(22, dados.length, true); lh.setUint16(26, nome.length, true); lh.setUint16(28, 0, true);
      partes.push(new Uint8Array(lh.buffer), nome, dados);
      const ch = new DataView(new ArrayBuffer(46));
      ch.setUint32(0, 0x02014b50, true); ch.setUint16(4, 20, true); ch.setUint16(6, 20, true); ch.setUint16(8, 0x0800, true); ch.setUint16(10, 0, true); ch.setUint16(12, hora, true); ch.setUint16(14, dia, true);
      ch.setUint32(16, crc, true); ch.setUint32(20, dados.length, true); ch.setUint32(24, dados.length, true); ch.setUint16(28, nome.length, true); ch.setUint32(42, desloc, true);
      central.push(new Uint8Array(ch.buffer), nome);
      desloc += 30 + nome.length + dados.length;
    }
    const tamCentral = central.reduce((a, p) => a + p.length, 0), fim = new DataView(new ArrayBuffer(22));
    fim.setUint32(0, 0x06054b50, true); fim.setUint16(8, arquivos.length, true); fim.setUint16(10, arquivos.length, true); fim.setUint32(12, tamCentral, true); fim.setUint32(16, desloc, true);
    return new Blob([...partes, ...central, new Uint8Array(fim.buffer)], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
  }

  // ----- estilos: 0 padrão · 1 título · 2 subtítulo · 3 cabeçalho · 4 grupo · depois 3 variações (normal, erro, total) x 7 tipos -----
  const TIPOS = ['txt', 'centro', 'wrap', 'int', 'hora', 'dec', 'brl'];
  const VARS = { normal: 0, erro: 1, total: 2 };
  const estilo = (variante, tipo) => 5 + VARS[variante] * TIPOS.length + TIPOS.indexOf(tipo);
  const FMT = { int: 1, dec: 2, hora: 164, brl: 165 }, ALINHA = { txt: 'vertical="center"', centro: 'horizontal="center" vertical="center"', wrap: 'vertical="center" wrapText="1"', int: 'horizontal="center" vertical="center"', hora: 'horizontal="center" vertical="center"', dec: 'horizontal="center" vertical="center"', brl: 'horizontal="right" vertical="center"' };
  function estilos() {
    const xf = (num, fonte, fill, borda, alin) => `<xf numFmtId="${num}" fontId="${fonte}" fillId="${fill}" borderId="${borda}" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment ${alin}/></xf>`;
    const base = [
      '<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>',
      xf(0, 3, 0, 0, 'vertical="center"'), xf(0, 4, 0, 0, 'vertical="center"'),
      xf(0, 1, 2, 1, 'horizontal="center" vertical="center" wrapText="1"'), xf(0, 1, 3, 1, 'horizontal="center" vertical="center"'),
    ];
    const cfg = [['normal', 5, 0], ['erro', 6, 5], ['total', 2, 4]];
    for (const [, fonte, fill] of cfg) for (const t of TIPOS) base.push(xf(FMT[t] || 0, fonte, fill, 1, ALINHA[t]));
    const cor = (c) => `<color rgb="${c}"/>`, lado = (n) => `<${n} style="thin">${cor('FFC9D3E6')}</${n}>`;
    return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
<numFmts count="2"><numFmt numFmtId="164" formatCode="[h]:mm"/><numFmt numFmtId="165" formatCode="&quot;R$&quot; #,##0.00"/></numFmts>
<fonts count="7">
<font><sz val="11"/><name val="Calibri"/></font>
<font><b/><sz val="11"/>${cor('FFFFFFFF')}<name val="Calibri"/></font>
<font><b/><sz val="11"/><name val="Calibri"/></font>
<font><b/><sz val="16"/>${cor('FF0E2A5E')}<name val="Calibri"/></font>
<font><i/><sz val="10"/>${cor('FF5B6B8C')}<name val="Calibri"/></font>
<font><sz val="11"/>${cor('FF1D2C4D')}<name val="Calibri"/></font>
<font><sz val="11"/>${cor('FF8F1D16')}<name val="Calibri"/></font>
</fonts>
<fills count="6">
<fill><patternFill patternType="none"/></fill>
<fill><patternFill patternType="gray125"/></fill>
<fill><patternFill patternType="solid"><fgColor rgb="FF1F55C4"/><bgColor indexed="64"/></patternFill></fill>
<fill><patternFill patternType="solid"><fgColor rgb="FF0E2A5E"/><bgColor indexed="64"/></patternFill></fill>
<fill><patternFill patternType="solid"><fgColor rgb="FFE6EEFE"/><bgColor indexed="64"/></patternFill></fill>
<fill><patternFill patternType="solid"><fgColor rgb="FFFDECEA"/><bgColor indexed="64"/></patternFill></fill>
</fills>
<borders count="2"><border><left/><right/><top/><bottom/><diagonal/></border><border>${lado('left')}${lado('right')}${lado('top')}${lado('bottom')}<diagonal/></border></borders>
<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
<cellXfs count="${base.length}">${base.join('')}</cellXfs>
<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>
</styleSheet>`;
  }

  const col = (i) => (i < 26 ? String.fromCharCode(65 + i) : String.fromCharCode(64 + Math.floor(i / 26)) + String.fromCharCode(65 + (i % 26)));
  const cTxt = (c, r, t, s) => `<c r="${col(c)}${r}" s="${s}" t="inlineStr"><is><t xml:space="preserve">${esc(t)}</t></is></c>`;
  const cNum = (c, r, v, s) => `<c r="${col(c)}${r}" s="${s}"><v>${v}</v></c>`;
  const cVaz = (c, r, s) => `<c r="${col(c)}${r}" s="${s}"/>`;
  const linha = (r, celulas, alt) => `<row r="${r}"${alt ? ` ht="${alt}" customHeight="1"` : ''}>${celulas.join('')}</row>`;
  function celula(c, r, valor, tipo, variante) {
    const s = estilo(variante, tipo);
    if (valor == null || valor === '') return cVaz(c, r, s);
    if (tipo === 'txt' || tipo === 'centro' || tipo === 'wrap') return cTxt(c, r, valor, s);
    const n = +valor; if (!isFinite(n)) return cVaz(c, r, s);
    return cNum(c, r, tipo === 'hora' ? n / 1440 : tipo === 'dec' || tipo === 'brl' ? Math.round(n * 100) / 100 : n, s);
  }

  function planilhaXml(a) {
    const NC = a.colunas.length, ult = col(NC - 1), cab = a.grupos && a.grupos.length ? 5 : 4, ini = cab + 1, l = [];
    l.push(linha(1, [cTxt(0, 1, a.titulo || '', 1)], 30));
    l.push(linha(2, [cTxt(0, 2, a.subtitulo || '', 2)], 18));
    const merges = [`A1:${ult}1`, `A2:${ult}2`];
    if (a.grupos && a.grupos.length) {
      const cels = a.colunas.map((_, i) => cVaz(i, 4, 4));
      for (const [rot, c0, c1] of a.grupos) { cels[c0] = cTxt(c0, 4, rot, 4); if (c1 > c0) merges.push(`${col(c0)}4:${col(c1)}4`); }
      l.push(linha(4, cels, 20));
    }
    l.push(linha(cab, a.colunas.map((c, i) => cTxt(i, cab, c.rot, 3)), 34));
    let r = ini;
    for (const x of a.linhas) {
      let alt = 20;
      a.colunas.forEach((c, i) => { if (c.tipo === 'wrap' && x.v[i]) { const n = String(x.v[i]).split('\n').reduce((s, t) => s + Math.max(1, Math.ceil(t.length / (c.larg * 1.05))), 0); alt = Math.max(alt, 15 * n + 5); } });
      l.push(linha(r, a.colunas.map((c, i) => celula(i, r, x.v[i], c.tipo, x.erro ? 'erro' : 'normal')), alt)); r++;
    }
    const fim = r - 1;
    if (a.total) { l.push(linha(r, a.colunas.map((c, i) => celula(i, r, a.total[i], c.tipo, 'total')), 22)); r++; }
    const dados = a.linhas.length > 0;
    const xml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetPr><pageSetUpPr fitToPage="1"/></sheetPr><dimension ref="A1:${ult}${Math.max(r - 1, cab)}"/>
<sheetViews><sheetView showGridLines="0" workbookViewId="0"><pane ySplit="${cab}" topLeftCell="A${ini}" activePane="bottomLeft" state="frozen"/><selection pane="bottomLeft" activeCell="A${ini}" sqref="A${ini}"/></sheetView></sheetViews>
<sheetFormatPr defaultRowHeight="15"/><cols>${a.colunas.map((c, i) => `<col min="${i + 1}" max="${i + 1}" width="${c.larg}" customWidth="1"/>`).join('')}</cols>
<sheetData>${l.join('')}</sheetData>${dados ? `<autoFilter ref="A${cab}:${ult}${fim}"/>` : ''}
<mergeCells count="${merges.length}">${merges.map((m) => `<mergeCell ref="${m}"/>`).join('')}</mergeCells>
<pageMargins left="0.4" right="0.4" top="0.6" bottom="0.6" header="0.3" footer="0.3"/><pageSetup paperSize="9" orientation="landscape" fitToWidth="1" fitToHeight="0"/></worksheet>`;
    return { xml, cab, fim, ult, dados };
  }

  function livro(abas) {
    const nomes = abas.map((a) => String(a.nome).replace(/[\\\/?*\[\]:]/g, ' ').slice(0, 31));
    const pl = abas.map(planilhaXml);
    const nomesDef = pl.map((p, i) => (p.dados ? `<definedName name="_xlnm._FilterDatabase" localSheetId="${i}" hidden="1">'${nomes[i]}'!$A$${p.cab}:$${p.ult}$${p.fim}</definedName>` : '') + `<definedName name="_xlnm.Print_Titles" localSheetId="${i}">'${nomes[i]}'!$${p.cab}:$${p.cab}</definedName>`).join('');
    const R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
    return zip([
      { nome: '[Content_Types].xml', texto: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>${pl.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')}<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>` },
      { nome: '_rels/.rels', texto: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${R}/officeDocument" Target="xl/workbook.xml"/></Relationships>` },
      { nome: 'xl/workbook.xml', texto: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="${R}"><sheets>${nomes.map((n, i) => `<sheet name="${esc(n)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets><definedNames>${nomesDef}</definedNames></workbook>` },
      { nome: 'xl/_rels/workbook.xml.rels', texto: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${pl.map((_, i) => `<Relationship Id="rId${i + 1}" Type="${R}/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}<Relationship Id="rId${pl.length + 1}" Type="${R}/styles" Target="styles.xml"/></Relationships>` },
      { nome: 'xl/styles.xml', texto: estilos() },
      ...pl.map((p, i) => ({ nome: `xl/worksheets/sheet${i + 1}.xml`, texto: p.xml })),
    ]);
  }

  /* Relatório de compensação: lista = [{ mat, nome, unidade, dDez, dez(min), dJan, jan(min), det: [...] }]; meta = { titulo, subtitulo, grupoA, grupoB } */
  function compensacao(lista, meta) {
    const som = (k) => lista.reduce((a, p) => a + p[k], 0), dias = som('dDez') + som('dJan'), min = som('dez') + som('jan');
    return livro([{
      nome: 'Compensação', titulo: meta.titulo, subtitulo: meta.subtitulo,
      grupos: [['SERVIDOR', 0, 2], [meta.grupoA, 3, 4], [meta.grupoB, 5, 6], ['TOTAL', 7, 9], ['DETALHE', 10, 10]],
      colunas: [{ rot: 'Matrícula', larg: 14, tipo: 'txt' }, { rot: 'Servidor(a)', larg: 40, tipo: 'txt' }, { rot: 'Unidade', larg: 16, tipo: 'txt' },
        { rot: 'Dias', larg: 8, tipo: 'int' }, { rot: 'Horas', larg: 10, tipo: 'hora' }, { rot: 'Dias', larg: 8, tipo: 'int' }, { rot: 'Horas', larg: 10, tipo: 'hora' },
        { rot: 'Dias', larg: 8, tipo: 'int' }, { rot: 'Horas (hh:mm)', larg: 14, tipo: 'hora' }, { rot: 'Horas (decimal)', larg: 14, tipo: 'dec' },
        { rot: 'Dias realizados em compensação (data e horas contadas)', larg: 58, tipo: 'wrap' }],
      linhas: lista.map((p) => ({ v: [p.mat, p.nome, p.unidade, p.dDez, p.dez, p.dJan, p.jan, p.dDez + p.dJan, p.dez + p.jan, (p.dez + p.jan) / 60, p.det.join('   |   ')] })),
      total: ['TOTAL', `${lista.length} servidor(es)`, '', som('dDez'), som('dez'), som('dJan'), som('jan'), dias, min, min / 60, ''],
    }]);
  }

  function baixar(nome, blob) {
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = nome;
    document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  }
  root.Planilha = { livro, compensacao, baixar };
})(window);
