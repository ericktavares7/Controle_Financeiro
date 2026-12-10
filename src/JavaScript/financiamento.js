// Cálculos de financiamento (SAC e Price) com amortizações extras.
// Funções puras: sem acesso à tela nem ao banco.

const r2 = (n) => Math.round(n * 100) / 100;

export function taxaMensal(taxaAnualPct, tipo = 'nominal') {
  const a = Number(taxaAnualPct) / 100;
  if (!(a > 0)) return 0;
  return tipo === 'efetiva' ? Math.pow(1 + a, 1 / 12) - 1 : a / 12;
}

export function taxaEfetivaAnual(taxaAnualPct, tipo = 'nominal') {
  const a = Number(taxaAnualPct) / 100;
  if (!(a > 0)) return 0;
  return (tipo === 'efetiva' ? a : Math.pow(1 + a / 12, 12) - 1) * 100;
}

const ymParaIndice = (ym) => {
  const [a, m] = String(ym).split('-').map(Number);
  return a * 12 + (m - 1);
};
const indiceParaYm = (i) => `${Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, '0')}`;

function parcelaPrice(saldo, i, restantes) {
  if (restantes <= 0) return saldo;
  return i === 0 ? saldo / restantes : (saldo * i) / (1 - Math.pow(1 + i, -restantes));
}

/**
 * f: { valor, taxaAnual, taxaTipo, prazo, sistema:'SAC'|'PRICE', primeiraParcela:'AAAA-MM', seguroMensal }
 * extras: [{ ym, valor, modo:'prazo'|'parcela', recorrente?, anual?, mes? }]
 *   - 'prazo': a parcela segue igual e o financiamento acaba antes
 *   - 'parcela': o prazo segue igual e a parcela diminui
 *   - recorrente: o mesmo valor é amortizado todo mês, a partir de ym
 */
export function gerarCronograma(f, extras = []) {
  const principal = Number(f.valor) || 0;
  const prazo = Math.max(1, Math.round(Number(f.prazo) || 1));
  const i = taxaMensal(f.taxaAnual, f.taxaTipo);
  const seguro = Number(f.seguroMensal) || 0;
  const base = ymParaIndice(f.primeiraParcela);

  let saldo = principal;
  let amortSAC = principal / prazo;
  let pmt = parcelaPrice(principal, i, prazo);

  const linhas = [];
  let totalJuros = 0;
  let totalPago = 0;

  for (let k = 1; k <= prazo + 1 && saldo > 0.005; k++) {
    const idx = base + k - 1;
    const juros = saldo * i;
    let amort;
    if (f.sistema === 'PRICE') {
      amort = Math.min(Math.max(pmt - juros, 0), saldo);
    } else {
      amort = Math.min(amortSAC, saldo);
    }
    // última parcela quita o que sobrar
    if (k >= prazo) amort = saldo;

    saldo -= amort;
    let extraPago = 0;
    let modoExtra = null;

    extras.forEach(e => {
      if (!e || !(Number(e.valor) > 0) || !e.ym) return;
      const ini = Math.max(ymParaIndice(e.ym), base);
      // anual: todo ano no mês escolhido (ex.: 13º em dezembro, PIS em fevereiro)
      const vale = e.anual
        ? idx >= ini && (idx % 12) + 1 === Number(e.mes)
        : e.recorrente ? idx >= ini : idx === ini || (k === 1 && ymParaIndice(e.ym) < base);
      if (!vale || saldo <= 0.005) return;
      const v = Math.min(Number(e.valor), saldo);
      saldo -= v;
      extraPago += v;
      modoExtra = e.modo === 'parcela' ? 'parcela' : (modoExtra || 'prazo');
      if (e.modo === 'parcela') modoExtra = 'parcela';
    });

    if (extraPago > 0 && modoExtra === 'parcela' && saldo > 0.005) {
      const restantes = prazo - k;
      if (restantes > 0) {
        pmt = parcelaPrice(saldo, i, restantes);
        amortSAC = saldo / restantes;
      }
    }

    const parcelaBase = juros + amort;
    const parcela = parcelaBase + seguro;
    totalJuros += juros;
    totalPago += parcela + extraPago;

    linhas.push({
      n: k,
      ym: indiceParaYm(idx),
      ano: Math.floor(idx / 12),
      juros: r2(juros),
      amort: r2(amort),
      extra: r2(extraPago),
      parcelaBase: r2(parcelaBase),
      parcela: r2(parcela),
      saldo: Math.max(0, r2(saldo))
    });
  }

  return {
    linhas,
    totalJuros: r2(totalJuros),
    totalPago: r2(totalPago),
    prazoReal: linhas.length,
    quitacaoYm: linhas.length ? linhas[linhas.length - 1].ym : f.primeiraParcela
  };
}

// Onde estamos hoje: parcelas já vencidas e saldo devedor
export function posicaoAtual(cron, f, hoje = new Date()) {
  const dia = Math.min(Math.max(Number(f.diaVencimento) || 5, 1), 28);
  const pagas = cron.linhas.filter(l => {
    const [a, m] = l.ym.split('-').map(Number);
    return new Date(a, m - 1, dia, 23, 59, 59) <= hoje;
  });
  const ultima = pagas[pagas.length - 1];
  const proxima = cron.linhas[pagas.length] || null;
  const saldoDevedor = ultima ? ultima.saldo : Number(f.valor) || 0;
  const jurosPagos = pagas.reduce((a, l) => a + l.juros, 0);
  const amortizado = (Number(f.valor) || 0) - saldoDevedor;
  return {
    pagas: pagas.length,
    restantes: cron.linhas.length - pagas.length,
    saldoDevedor: r2(saldoDevedor),
    jurosPagos: r2(jurosPagos),
    amortizado: r2(amortizado),
    percentualQuitado: (Number(f.valor) || 0) > 0 ? (amortizado / Number(f.valor)) * 100 : 0,
    proxima
  };
}

// Juros e amortização somados por ano (para o gráfico)
export function porAno(cron) {
  const mapa = {};
  cron.linhas.forEach(l => {
    const o = mapa[l.ano] || (mapa[l.ano] = { ano: l.ano, juros: 0, amort: 0, extra: 0 });
    o.juros += l.juros;
    o.amort += l.amort;
    o.extra += l.extra;
  });
  return Object.values(mapa).map(o => ({
    ano: o.ano, juros: r2(o.juros), amort: r2(o.amort + o.extra)
  }));
}

// Juros dos próximos 12 meses a partir de hoje
export function jurosProximos12(cron, pos) {
  const ini = cron.linhas.length - pos.restantes;
  return r2(cron.linhas.slice(ini, ini + 12).reduce((a, l) => a + l.juros, 0));
}

// "E se eu amortizar?": compara o cronograma atual com um que inclui a amortização
export function simularAmortizacao(f, extrasRegistradas, hipotese) {
  const atual = gerarCronograma(f, extrasRegistradas);
  const simulado = gerarCronograma(f, [...extrasRegistradas, ...(Array.isArray(hipotese) ? hipotese : [hipotese])]);
  return {
    atual,
    simulado,
    economiaJuros: r2(atual.totalJuros - simulado.totalJuros),
    mesesAMenos: atual.prazoReal - simulado.prazoReal,
    novaQuitacaoYm: simulado.quitacaoYm
  };
}

export function formatarYm(ym) {
  const [a, m] = String(ym).split('-').map(Number);
  const nomes = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
  return `${nomes[m - 1]}/${a}`;
}

export function formatarPrazo(meses) {
  const a = Math.floor(meses / 12);
  const m = meses % 12;
  const partes = [];
  if (a) partes.push(`${a} ano${a > 1 ? 's' : ''}`);
  if (m) partes.push(`${m} ${m > 1 ? 'meses' : 'mês'}`);
  return partes.join(' e ') || '0 mês';
}

export const NOMES_MESES = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
