// Saldo mensal com acúmulo: o que sobrou dos meses anteriores vem junto.
// Um "Ajuste de saldo" num mês fixa o saldo real daquele mês (zera o acúmulo anterior).

export function dataDaTx(t) {
  return t.createdAt?.toDate
    ? t.createdAt.toDate()
    : t.createdAt instanceof Date
      ? t.createdAt
      : new Date(t.createdAt);
}

// Receita fixa gerada pelo app para um dia que ainda não chegou: aparece, mas não entra no saldo
export function receitaPrevista(t, hoje = new Date()) {
  if (t.type !== 'income' || !t.fixedIncomeId) return false;
  const fim = new Date(hoje.getFullYear(), hoje.getMonth(), hoje.getDate(), 23, 59, 59, 999);
  return dataDaTx(t) > fim;
}

export function saldoCaixinha(caixinha) {
  const gasto = (window.transactions || [])
    .filter(t =>
      t.type === 'expense' &&
      t.paymentMethod === 'goal' &&
      t.goalPaymentId === caixinha.id
    )
    .reduce((acc, t) => acc + (Number(t.val) || 0), 0);
  return (Number(caixinha.val) || 0) - gasto;
}

const chave = (ano, mes) => ano * 12 + mes;

// Retorna { carry, mov, saldo, ancorado }
//  mov      = movimento só deste mês (receitas que já caíram + ajustes - despesas - reservas - faturas)
//  carry    = quanto sobrou dos meses anteriores
//  ancorado = mês tem ajuste de saldo (o acúmulo anterior não entra)
export function saldoDoMes(ano, mes, hoje = new Date()) {
  const mapa = {};
  const obter = (k) => mapa[k] || (mapa[k] = { mov: 0, aj: false });
  let minimo = Infinity;

  (window.transactions || []).forEach(t => {
    const d = dataDaTx(t);
    if (Number.isNaN(d.getTime())) return;
    const k = chave(d.getFullYear(), d.getMonth());
    minimo = Math.min(minimo, k);
    const o = obter(k);
    const v = Number(t.val) || 0;

    if (t.type === 'income') {
      if (!receitaPrevista(t, hoje)) o.mov += v;
    } else if (t.type === 'adjustment') {
      o.mov += v;
      o.aj = true;
    } else if (t.type === 'expense') {
      if (t.paymentMethod !== 'credit' && t.paymentMethod !== 'goal') o.mov -= v;
    } else if (t.type === 'goal') {
      o.mov -= saldoCaixinha(t);
    }
  });

  (window.invoicePayments || []).forEach(p => {
    if (p.status !== 'paid') return;
    const k = chave(Number(p.invoiceYear), Number(p.invoiceMonth));
    if (Number.isNaN(k)) return;
    minimo = Math.min(minimo, k);
    obter(k).mov -= Number(p.amount) || 0;
  });

  const alvo = chave(ano, mes);
  let acumulado = 0;
  if (Number.isFinite(minimo)) {
    const inicio = Math.max(minimo, alvo - 240);
    for (let k = inicio; k < alvo; k++) {
      const o = mapa[k] || { mov: 0, aj: false };
      acumulado = (o.aj ? 0 : acumulado) + o.mov;
    }
  }

  const atual = mapa[alvo] || { mov: 0, aj: false };
  const carry = atual.aj ? 0 : acumulado;
  return { carry, mov: atual.mov, saldo: carry + atual.mov, ancorado: atual.aj };
}
