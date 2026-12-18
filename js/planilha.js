/* Planilha do relatório de compensação: gera um .xlsx formatado (título, cabeçalhos agrupados, larguras, horas em hh:mm,
   linha de total, filtro e cabeçalho congelado), sem depender de biblioteca. Abre no Excel 2007 ou mais novo. */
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

  // ----- estilos (índices usados nas células) -----
  const S = { TIT: 1, SUB: 2, CAB: 3, GRP: 4, TXT: 5, NUM: 6, HORA: 7, DEC: 8, DET: 9, TTXT: 10, TNUM: 11, THORA: 12, TDEC: 13, VAZIO: 14 };
  const ESTILOS = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
<numFmts count="1"><numFmt numFmtId="164" formatCode="[h]:mm"/></numFmts>
<fonts count="6">
<font><sz val="11"/><name val="Calibri"/></font>
<font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font>
<font><b/><sz val="11"/><name val="Calibri"/></font>
<font><b/><sz val="16"/><color rgb="FF0E2A5E"/><name val="Calibri"/></font>
<font><i/><sz val="10"/><color rgb="FF5B6B8C"/><name val="Calibri"/></font>
<font><sz val="11"/><color rgb="FF1D2C4D"/><name val="Calibri"/></font>
</fonts>
<fills count="5">
<fill><patternFill patternType="none"/></fill>
<fill><patternFill patternType="gray125"/></fill>
<fill><patternFill patternType="solid"><fgColor rgb="FF1F55C4"/><bgColor indexed="64"/></patternFill></fill>
<fill><patternFill patternType="solid"><fgColor rgb="FF0E2A5E"/><bgColor indexed="64"/></patternFill></fill>
<fill><patternFill patternType="solid"><fgColor rgb="FFE6EEFE"/><bgColor indexed="64"/></patternFill></fill>
</fills>
<borders count="2">
<border><left/><right/><top/><bottom/><diagonal/></border>
<border><left style="thin"><color rgb="FFC9D3E6"/></left><right style="thin"><color rgb="FFC9D3E6"/></right><top style="thin"><color rgb="FFC9D3E6"/></top><bottom style="thin"><color rgb="FFC9D3E6"/></bottom><diagonal/></border>
</borders>
<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
<cellXfs count="15">
<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>
<xf numFmtId="0" fontId="3" fillId="0" borderId="0" xfId="0" applyFont="1"><alignment vertical="center"/></xf>
<xf numFmtId="0" fontId="4" fillId="0" borderId="0" xfId="0" applyFont="1"><alignment vertical="center"/></xf>
<xf numFmtId="0" fontId="1" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>
<xf numFmtId="0" fontId="1" fillId="3" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
<xf numFmtId="0" fontId="5" fillId="0" borderId="1" xfId="0" applyFont="1" applyBorder="1" applyAlignment="1"><alignment vertical="center"/></xf>
<xf numFmtId="1" fontId="5" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
<xf numFmtId="164" fontId="5" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
<xf numFmtId="2" fontId="5" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
<xf numFmtId="0" fontId="5" fillId="0" borderId="1" xfId="0" applyFont="1" applyBorder="1" applyAlignment="1"><alignment vertical="center" wrapText="1"/></xf>
<xf numFmtId="0" fontId="2" fillId="4" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment vertical="center"/></xf>
<xf numFmtId="1" fontId="2" fillId="4" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
<xf numFmtId="164" fontId="2" fillId="4" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
<xf numFmtId="2" fontId="2" fillId="4" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
<xf numFmtId="0" fontId="2" fillId="4" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1"/>
</cellXfs>
<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>
</styleSheet>`;

  const col = (i) => String.fromCharCode(65 + i);
  const cTxt = (c, r, t, s) => `<c r="${col(c)}${r}" s="${s}" t="inlineStr"><is><t xml:space="preserve">${esc(t)}</t></is></c>`;
  const cNum = (c, r, v, s) => `<c r="${col(c)}${r}" s="${s}"><v>${v}</v></c>`;
  const cVaz = (c, r, s) => `<c r="${col(c)}${r}" s="${s}"/>`;
  const linha = (r, celulas, alt) => `<row r="${r}"${alt ? ` ht="${alt}" customHeight="1"` : ''}>${celulas.join('')}</row>`;
  const hh = (min) => min / 1440;   // minutos -> fração de dia (formato [h]:mm)

  /* lista: [{ mat, nome, unidade, dDez, dez(min), dJan, jan(min), det: ['22/12 (05:00)', ...] }]; meta: { titulo, subtitulo, grupoA, grupoB } */
  function compensacao(lista, meta) {
    const NC = 11, ult = col(NC - 1), cab = 5, ini = cab + 1;
    const l = [];
    l.push(linha(1, [cTxt(0, 1, meta.titulo, S.TIT)], 30));
    l.push(linha(2, [cTxt(0, 2, meta.subtitulo, S.SUB)], 18));
    l.push(linha(4, [cTxt(0, 4, 'SERVIDOR', S.GRP), cVaz(1, 4, S.GRP), cVaz(2, 4, S.GRP), cTxt(3, 4, meta.grupoA, S.GRP), cVaz(4, 4, S.GRP), cTxt(5, 4, meta.grupoB, S.GRP), cVaz(6, 4, S.GRP), cTxt(7, 4, 'TOTAL', S.GRP), cVaz(8, 4, S.GRP), cVaz(9, 4, S.GRP), cTxt(10, 4, 'DETALHE', S.GRP)], 20));
    l.push(linha(cab, ['Matrícula', 'Servidor(a)', 'Unidade', 'Dias', 'Horas', 'Dias', 'Horas', 'Dias', 'Horas (hh:mm)', 'Horas (decimal)', 'Dias realizados em compensação (data e horas contadas)'].map((t, i) => cTxt(i, cab, t, S.CAB)), 34));
    let tD = 0, tM = 0, r = ini;
    for (const p of lista) {
      const tot = p.dez + p.jan, dias = p.dDez + p.dJan; tD += dias; tM += tot;
      const alt = Math.max(20, 15 * Math.ceil(p.det.length / 3) + 5);   // cabe ~3 datas por linha na coluna de detalhe
      l.push(linha(r, [cTxt(0, r, p.mat, S.TXT), cTxt(1, r, p.nome, S.TXT), cTxt(2, r, p.unidade, S.TXT), cNum(3, r, p.dDez, S.NUM), cNum(4, r, hh(p.dez), S.HORA), cNum(5, r, p.dJan, S.NUM), cNum(6, r, hh(p.jan), S.HORA),
        cNum(7, r, dias, S.NUM), cNum(8, r, hh(tot), S.HORA), cNum(9, r, Math.round(tot / 60 * 100) / 100, S.DEC), cTxt(10, r, p.det.join('   |   '), S.DET)], alt)); r++;
    }
    const fim = r - 1;
    const tDez = lista.reduce((a, p) => a + p.dez, 0), tJan = lista.reduce((a, p) => a + p.jan, 0), dDez = lista.reduce((a, p) => a + p.dDez, 0), dJan = lista.reduce((a, p) => a + p.dJan, 0);
    l.push(linha(r, [cTxt(0, r, 'TOTAL', S.TTXT), cTxt(1, r, `${lista.length} servidor(es)`, S.TTXT), cVaz(2, r, S.TTXT), cNum(3, r, dDez, S.TNUM), cNum(4, r, hh(tDez), S.THORA), cNum(5, r, dJan, S.TNUM), cNum(6, r, hh(tJan), S.THORA),
      cNum(7, r, tD, S.TNUM), cNum(8, r, hh(tM), S.THORA), cNum(9, r, Math.round(tM / 60 * 100) / 100, S.TDEC), cVaz(10, r, S.TTXT)], 22));
    const larg = [14, 40, 16, 8, 10, 8, 10, 8, 14, 14, 58];
    const sheet = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetPr><pageSetUpPr fitToPage="1"/></sheetPr><dimension ref="A1:${ult}${r}"/>
<sheetViews><sheetView showGridLines="0" workbookViewId="0"><pane ySplit="${cab}" topLeftCell="A${ini}" activePane="bottomLeft" state="frozen"/><selection pane="bottomLeft" activeCell="A${ini}" sqref="A${ini}"/></sheetView></sheetViews>
<sheetFormatPr defaultRowHeight="15"/><cols>${larg.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join('')}</cols>
<sheetData>${l.join('')}</sheetData>${lista.length ? `<autoFilter ref="A${cab}:${ult}${fim}"/>` : ''}
<mergeCells count="6"><mergeCell ref="A1:${ult}1"/><mergeCell ref="A2:${ult}2"/><mergeCell ref="A4:C4"/><mergeCell ref="D4:E4"/><mergeCell ref="F4:G4"/><mergeCell ref="H4:J4"/></mergeCells>
<pageMargins left="0.4" right="0.4" top="0.6" bottom="0.6" header="0.3" footer="0.3"/><pageSetup paperSize="9" orientation="landscape" fitToWidth="1" fitToHeight="0"/></worksheet>`;
    const nomeAba = 'Compensação';
    return zip([
      { nome: '[Content_Types].xml', texto: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>' },
      { nome: '_rels/.rels', texto: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>' },
      { nome: 'xl/workbook.xml', texto: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="${nomeAba}" sheetId="1" r:id="rId1"/></sheets>${lista.length ? `<definedNames><definedName name="_xlnm._FilterDatabase" localSheetId="0" hidden="1">'${nomeAba}'!$A$${cab}:$${ult}$${fim}</definedName><definedName name="_xlnm.Print_Titles" localSheetId="0">'${nomeAba}'!$${cab}:$${cab}</definedName></definedNames>` : ''}</workbook>` },
      { nome: 'xl/_rels/workbook.xml.rels', texto: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>' },
      { nome: 'xl/styles.xml', texto: ESTILOS },
      { nome: 'xl/worksheets/sheet1.xml', texto: sheet },
    ]);
  }

  function baixar(nome, blob) {
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = nome;
    document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  }
  root.Planilha = { compensacao, baixar };
})(window);
