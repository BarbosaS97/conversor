// Gerador do TXT, no formato que o Excel produz em "Salvar como > Texto (separado por tabulação)":
// colunas separadas por TAB, primeira linha com cabeçalho, quebra de linha CRLF e codificação ANSI.
// >>> LAYOUT PROVISÓRIO <<< — quando o modelo definitivo chegar, ajuste só COLUNAS abaixo.
// Recebe: lista de folhas { matricula, nome, unidade, dias:[{data,tipo,batidas,minutos}] }
(function (root) {
  const SEP = '\t';
  const DIAS = ['Domingo', 'Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado'];
  const TIPOS = { SABADO: 'Sábado', DOMINGO: 'Domingo', FERIADO: 'Feriado', OUTRO: '' };
  const br = (iso) => iso.split('-').reverse().join('/');
  const hm = (n) => `${String(Math.floor(n / 60)).padStart(2, '0')}:${String(n % 60).padStart(2, '0')}`;
  const semana = (iso) => DIAS[new Date(iso + 'T12:00:00').getDay()];
  const b = (d, i) => d.batidas[i] || '';

  const COLUNAS = [
    ['Matrícula', (f) => f.matricula],
    ['Servidor', (f) => f.nome],
    ['Unidade', (f) => f.unidade || ''],
    ['Data', (f, d) => br(d.data)],
    ['Dia da semana', (f, d) => semana(d.data)],
    ['Tipo', (f, d) => TIPOS[d.tipo] ?? d.tipo],
    ['Entrada 1', (f, d) => b(d, 0)], ['Saída 1', (f, d) => b(d, 1)],
    ['Entrada 2', (f, d) => b(d, 2)], ['Saída 2', (f, d) => b(d, 3)],
    ['Entrada 3', (f, d) => b(d, 4)], ['Saída 3', (f, d) => b(d, 5)],
    ['Horas', (f, d) => hm(d.minutos)],
    ['Minutos', (f, d) => d.minutos],
  ];

  const limpa = (v) => String(v ?? '').replace(/[\t\r\n]+/g, ' ').trim();

  function gerarTxt(folhas) {
    const ordenadas = [...folhas].sort((x, y) => x.nome.localeCompare(y.nome, 'pt-BR') || x.matricula.localeCompare(y.matricula));
    const linhas = [COLUNAS.map((c) => c[0]).join(SEP)];
    for (const f of ordenadas) {
      for (const d of [...f.dias].sort((x, y) => x.data.localeCompare(y.data))) {
        linhas.push(COLUNAS.map((c) => limpa(c[1](f, d))).join(SEP));
      }
    }
    return linhas.join('\r\n') + '\r\n';
  }

  // ANSI (Windows-1252 ~ Latin-1): o que o Excel grava e o que sistemas antigos esperam.
  function paraAnsi(texto) {
    const out = new Uint8Array(texto.length);
    for (let i = 0; i < texto.length; i++) { const c = texto.charCodeAt(i); out[i] = c < 256 ? c : 63; }
    return out;
  }

  function baixar(nome, texto, ansi) {
    const blob = new Blob([ansi ? paraAnsi(texto) : texto], { type: 'text/plain;charset=' + (ansi ? 'windows-1252' : 'utf-8') });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = nome;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }

  root.Txt = { gerarTxt, baixar };
})(window);
