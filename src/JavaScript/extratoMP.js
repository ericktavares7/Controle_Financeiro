// Leitura do extrato em PDF do Mercado Pago (tudo no navegador, nada é enviado).
// Recebe os itens de texto de cada página ({str, x, y, h}) e devolve as movimentações.

const RE_DATA = /^(\d{2})-(\d{2})-(\d{4})$/;
const RE_VALOR = /^R\$\s*(-?)\s*([\d.]+,\d{2})$/;

const num = (sinal, txt) => (sinal === '-' ? -1 : 1) * Number(txt.replace(/\./g, '').replace(',', '.'));

export function lerLinhasExtrato(paginas) {
  const saida = [];

  for (const itens of paginas) {
    const datas = itens.filter(i => RE_DATA.test(i.str.trim()));
    if (!datas.length) continue;
    const xData = Math.min(...datas.map(d => d.x));
    const corpo = itens.filter(i => i.y <= Math.max(...datas.map(d => d.y)) + 20);

    // colunas pela posição do cabeçalho
    const cab = Object.fromEntries(
      itens.filter(i => ['Descrição', 'ID da operação', 'Valor', 'Saldo'].includes(i.str.trim()))
        .map(i => [i.str.trim(), i]));
    const xDesc = (cab['Descrição']?.x ?? xData + 60) - 4;
    const xId = (cab['ID da operação']?.x ?? xDesc + 150) - 4;

    // descrição: junta linhas próximas (mesma célula); células vizinhas ficam mais distantes
    const desc = corpo.filter(i => i.x >= xDesc && i.x < xId && !RE_DATA.test(i.str.trim()) && i.str.trim() !== 'Descrição')
      .sort((a, b) => b.y - a.y);
    const altura = Math.max(...desc.map(i => i.h), 8);
    const grupos = [];
    desc.forEach(i => {
      const g = grupos[grupos.length - 1];
      if (g && g.ultimoY - i.y <= altura * 2.2) { g.itens.push(i); g.ultimoY = i.y; }
      else grupos.push({ itens: [i], ultimoY: i.y });
    });
    grupos.forEach(g => {
      g.centro = (g.itens[0].y + g.itens[g.itens.length - 1].y) / 2;
      g.texto = g.itens.map(i => i.str.trim()).filter(Boolean).join(' ');
    });

    datas.forEach(d => {
      // linha da data: id e valores na mesma altura
      const mesmaLinha = corpo.filter(i => Math.abs(i.y - d.y) < altura * 0.8);
      const id = mesmaLinha.find(i => i.x >= xId - 2 && /^\d{6,}$/.test(i.str.trim()))?.str.trim() || '';
      const valores = mesmaLinha.filter(i => RE_VALOR.test(i.str.trim())).sort((a, b) => a.x - b.x);
      if (valores.length < 1) return;
      const m = valores[0].str.trim().match(RE_VALOR);
      const g = grupos.slice().sort((a, b) => Math.abs(a.centro - d.y) - Math.abs(b.centro - d.y))[0];
      const [, dd, mm, aaaa] = d.str.trim().match(RE_DATA);
      saida.push({
        data: `${aaaa}-${mm}-${dd}`,
        desc: (g?.texto || '').replace(/\s+/g, ' ').trim(),
        id,
        valor: num(m[1], m[2])
      });
    });
  }
  return saida;
}

// Classificação sugerida (o usuário revisa antes de salvar)
export function classificarMovimento(m) {
  const d = m.desc.toLowerCase();
  const base = { ...m, marcar: true, aviso: '', tipo: m.valor >= 0 ? 'income' : 'expense', cat: 'Outros', fin: 'essencial' };

  if (/^dinheiro (reservado|retirado)/.test(d)) {
    return { ...base, ignorar: true, marcar: false, aviso: 'Movimentação entre suas caixinhas do Mercado Pago' };
  }
  if (/pagamento de fatura/.test(d)) {
    return { ...base, marcar: false, aviso: 'Fatura do cartão: já está nas compras do cartão, não lance de novo' };
  }
  if (d === 'rendimentos' || /^rendimentos/.test(d)) {
    return { ...base, marcar: false, tipo: 'income', cat: 'Investimentos', aviso: 'Rendimento de centavos' };
  }
  if (m.valor >= 0) return { ...base, tipo: 'income', cat: /pix recebido/.test(d) ? 'Extra' : 'Extra', fin: 'essencial' };

  if (/energia|energisa|igua|água|agua|netiz|internet|vivo|claro|tim\b/.test(d)) return { ...base, cat: /netiz|internet|vivo|claro|tim\b/.test(d) ? 'Internet' : (/energia|energisa/.test(d) ? 'Energia' : 'Água') };
  if (/construtora|condom|aluguel|financiamento/.test(d)) return { ...base, cat: 'Moradia' };
  if (/farmac|drog|saude|saúde|hospital|clinic/.test(d)) return { ...base, cat: 'Saúde' };
  if (/uber|99 ?pop|posto|combust/.test(d)) return { ...base, cat: 'Transporte' };
  if (/padaria|panific|mercado|supermerc|restaurante|lanch|pizza|ifood|sesc/.test(d)) return { ...base, cat: 'Alimentação' };
  if (/google|netflix|spotify|prime|disney|cinema|lojas americanas|americanas/.test(d)) return { ...base, cat: 'Lazer', fin: 'lazer' };
  return base;
}
