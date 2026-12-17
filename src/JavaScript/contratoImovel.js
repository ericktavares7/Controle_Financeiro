// Contrato de compra do imóvel: sinal + mensais (obra) + subsídio + financiamento do banco.
// Funções puras (sem tela nem banco).

const r2 = (n) => Math.round(n * 100) / 100;

const ym = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;

// vencimento do mês (iso 'AAAA-MM-DD' + n meses); dia 30/31 vira o último dia de meses curtos
export function vencimento(iso, addMeses = 0) {
  const [a, m, d] = String(iso).split('-').map(Number);
  const base = new Date(a, m - 1 + addMeses, 1);
  const ultimo = new Date(base.getFullYear(), base.getMonth() + 1, 0).getDate();
  return new Date(base.getFullYear(), base.getMonth(), Math.min(d || 1, ultimo), 23, 59, 59);
}

/**
 * c: { total, sinal:{valor,data}, mensais:{valor,qtd,inicio,correcao}, subsidio:{valor,data} }
 * banco: { valor, saldoDevedor, amortizado, pagarRestante, linhas }  (do cronograma do financiamento)
 */
export function resumoContrato(c, banco, hoje = new Date()) {
  const series = [];

  if (c.sinal && c.sinal.valor > 0 && c.sinal.data) {
    const pago = vencimento(c.sinal.data) <= hoje;
    series.push({
      chave: 'sinal', nome: 'Sinal', valor: r2(c.sinal.valor), data: c.sinal.data,
      pagoValor: pago ? r2(c.sinal.valor) : 0, faltaValor: pago ? 0 : r2(c.sinal.valor),
      pago, seuBolso: true
    });
  }

  let parcelasMensais = [];
  if (c.mensais && c.mensais.valor > 0 && c.mensais.qtd > 0 && c.mensais.inicio) {
    const corr = Math.max(Number(c.mensais.correcao) || 0, 0) / 100;
    parcelasMensais = Array.from({ length: Math.round(c.mensais.qtd) }, (_, k) => {
      const data = vencimento(c.mensais.inicio, k);
      return {
        n: k + 1, ym: ym(data), data,
        valor: r2(c.mensais.valor * Math.pow(1 + corr, k / 12)),
        paga: data <= hoje
      };
    });
    const pagas = parcelasMensais.filter(p => p.paga);
    const restantes = parcelasMensais.filter(p => !p.paga);
    series.push({
      chave: 'mensais', nome: 'Mensais', valor: r2(parcelasMensais.reduce((a, p) => a + p.valor, 0)),
      qtd: parcelasMensais.length, pagas: pagas.length, proxima: restantes[0] || null,
      pagoValor: r2(pagas.reduce((a, p) => a + p.valor, 0)),
      faltaValor: r2(restantes.reduce((a, p) => a + p.valor, 0)),
      correcao: corr * 100, seuBolso: true
    });
  }

  if (c.subsidio && c.subsidio.valor > 0 && c.subsidio.data) {
    const pago = vencimento(c.subsidio.data) <= hoje;
    series.push({
      chave: 'subsidio', nome: 'Subsídio Estadual', valor: r2(c.subsidio.valor), data: c.subsidio.data,
      pagoValor: pago ? r2(c.subsidio.valor) : 0, faltaValor: pago ? 0 : r2(c.subsidio.valor),
      pago, seuBolso: false
    });
  }

  if (banco && banco.valor > 0) {
    series.push({
      chave: 'financiamento', nome: 'Financiamento', valor: r2(banco.valor),
      pagoValor: r2(banco.amortizado), faltaValor: r2(banco.saldoDevedor), seuBolso: true
    });
  }

  const soma = r2(series.reduce((a, s) => a + s.valor, 0));
  const total = Number(c.total) > 0 ? Number(c.total) : soma;
  const falta = r2(series.reduce((a, s) => a + s.faltaValor, 0));
  const pago = r2(soma - falta);

  // do bolso: sinal/mensais que faltam + tudo que ainda sai para o banco (com juros)
  const seuBolso = r2(
    series.filter(s => s.seuBolso && s.chave !== 'financiamento').reduce((a, s) => a + s.faltaValor, 0)
    + (banco ? banco.pagarRestante : 0)
  );

  // próximos 24 meses: mensais + parcela do banco
  const meses = [];
  const inicio = new Date(hoje.getFullYear(), hoje.getMonth(), 1);
  for (let i = 0; i < 24; i++) {
    const chave = ym(new Date(inicio.getFullYear(), inicio.getMonth() + i, 1));
    const mensal = parcelasMensais.filter(p => p.ym === chave).reduce((a, p) => a + p.valor, 0);
    const parcelaBanco = (banco?.linhas || []).filter(l => l.ym === chave).reduce((a, l) => a + l.parcela + l.extra, 0);
    meses.push({ ym: chave, mensais: r2(mensal), banco: r2(parcelaBanco) });
  }

  return { series, soma, total, diferenca: r2(total - soma), pago, falta, seuBolso, meses,
    percentualPago: soma > 0 ? (pago / soma) * 100 : 0 };
}
