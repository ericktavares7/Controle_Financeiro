import { validarTransacao } from './validacao-ia.js';

import {
  updateTransaction,
  deleteInstallmentGroup,
  addTransaction,
  deleteTransaction
} from './services/transactionService.js';

import { Timestamp } from 'firebase/firestore';

import {
  formatBRL,
  formatDate,
  parseValorBR,
  formatarValorInput,
  calcularDataFatura
} from './utils.js';

import { CATS_LAZER } from './state.js';
import { normalizarPessoa } from './receber.js';
import { receitaPrevista, dataDaTx } from './saldoMensal.js';
import { atualizarRegraReceitaFixa } from './receitasFixas.js';

const SUFIXO_RECORRENCIA = /\s\((\d+\/\d+|fixa)\)\s*$/;
const descSemSufixo = (d) => String(d || '').replace(SUFIXO_RECORRENCIA, '').trim();
const sufixoDe = (d) => (String(d || '').match(SUFIXO_RECORRENCIA) || [''])[0];

// Outros lançamentos do mesmo grupo (parcelas, gasto fixo ou receita fixa)
function irmaosDoGrupo(tx) {
  const campo = tx.installmentGroupId ? 'installmentGroupId'
    : tx.fixedGroupId ? 'fixedGroupId'
      : tx.fixedIncomeId ? 'fixedIncomeId' : null;
  if (!campo) return [];
  return (window.transactions || []).filter(t => t[campo] === tx[campo] && t.id !== tx.id);
}

// Aplica nos outros meses o que foi editado, mantendo o sufixo (2/6), data e status de cada um
async function propagarEdicao(tx, novo, escopo) {
  const dataBase = dataDaTx(tx);
  let alvos = irmaosDoGrupo(tx);
  if (escopo === 'next') alvos = alvos.filter(t => dataDaTx(t) > dataBase);

  const baseDesc = descSemSufixo(novo.desc);
  const diaMudou = novo.data.getDate() !== dataBase.getDate();
  const cartao = (window.cards || []).find(c => c.id === novo.cardId);

  await Promise.all(alvos.map(t => {
    const dados = {
      desc: `${baseDesc}${sufixoDe(t.desc)}`,
      val: novo.val
    };

    if (tx.type === 'expense') {
      dados.paymentMethod = novo.paymentMethod;
      dados.cardId = novo.cardId;
      dados.financialCategory = novo.financialCategory;
      dados.owedBy = novo.owedBy || null;
      dados.owedPaid = novo.owedBy ? Boolean(t.owedPaid && t.owedBy === novo.owedBy) : false;
    }

    let dataSib = dataDaTx(t);
    if (diaMudou) {
      const ultimo = new Date(dataSib.getFullYear(), dataSib.getMonth() + 1, 0).getDate();
      dataSib = new Date(dataSib.getFullYear(), dataSib.getMonth(), Math.min(novo.data.getDate(), ultimo), 12, 0, 0);
      dados.purchaseDate = Timestamp.fromDate(dataSib);
      dados.createdAt = Timestamp.fromDate(dataSib);
    }

    if (tx.type === 'expense') {
      Object.assign(dados,
        novo.paymentMethod === 'credit' && cartao
          ? calcularDadosFaturaCartao(dataSib, cartao)
          : { invoiceYear: null, invoiceMonth: null, invoiceDueDate: null, cardClosingDay: null, cardDueDay: null });
    }

    return updateTransaction(t.id, dados);
  }));

  if (tx.fixedIncomeId) {
    await atualizarRegraReceitaFixa(tx.fixedIncomeId, {
      desc: baseDesc, val: novo.val, day: novo.data.getDate()
    });
  }

  window.showToast?.({
    type: 'success', title: 'Atualizado',
    message: `Mudança aplicada em ${alvos.length} outro${alvos.length === 1 ? '' : 's'} mês(es).`
  });
}

let filtroBloco = 'todos';

// Parcelas em centavos exatos: a última absorve a diferença para fechar o total
function valorParcela(total, qtd, indice) {
  const base = Math.round((total / qtd) * 100) / 100;
  return indice < qtd - 1
    ? base
    : Math.round((total - base * (qtd - 1)) * 100) / 100;
}

function popularCaixinhasPagamento() {
  const select =
    document.getElementById('input-goal-payment');

  if (!select) return;

  const caixinhas =
    (window.transactions || [])
      .filter(t => t.type === 'goal')
      .map(t => {
        const totalGasto =
          (window.transactions || [])
            .filter(g =>
              g.type === 'expense' &&
              g.paymentMethod === 'goal' &&
              g.goalPaymentId === t.id
            )
            .reduce((acc, g) => acc + (Number(g.val) || 0), 0);

        const saldo =
          (Number(t.val) || 0) - totalGasto;

        return {
          id: t.id,
          nome: t.desc || t.cat || 'Caixinha',
          saldo
        };
      })
      .filter(c => c.saldo > 0);

  select.innerHTML = `
    <option value="">Selecione uma caixinha</option>
    ${caixinhas.map(c => `
      <option value="${c.id}">
        ${c.nome} — ${formatBRL(c.saldo)}
      </option>
    `).join('')}
  `;
}

window.popularCaixinhasPagamento = popularCaixinhasPagamento;

function criarDataLocal(value) {
  if (!value) return new Date();

  const [ano, mes, dia] = value.split('-').map(Number);

  return new Date(ano, mes - 1, dia, 12, 0, 0);
}

function adicionarMeses(data, qtd) {
  return new Date(
    data.getFullYear(),
    data.getMonth() + qtd,
    data.getDate(),
    12,
    0,
    0
  );
}

export async function ajustarSaldoAtual(valorReal) {
  const valor = Number(valorReal);

  if (Number.isNaN(valor)) return;

  const select = document.getElementById('filtro-mes');
  if (!select) return;

  const [ano, mes] =
    select.value.split('-').map(Number);

  const inicioMes =
    new Date(ano, mes, 1, 12, 0, 0);

  // Usa exatamente o mesmo saldo mostrado no cabeçalho (calculado no dashboard),
  // para o ajuste nunca divergir do que aparece na tela
  const saldoCalculadoAtual = Number(window.movimentoMesAtual) || 0;

  const ajusteNecessario =
    Math.round((valor - saldoCalculadoAtual) * 100) / 100;

  if (ajusteNecessario === 0) return;

  await addTransaction({
    type: 'adjustment',
    desc: 'Ajuste de saldo',
    val: ajusteNecessario,
    cat: 'Ajuste',
    paymentMethod: 'system',
    source: 'balanceAdjustment',
    createdAt: inicioMes,
    purchaseDate: inicioMes
  });

  window.atualizarDashboard?.();
}

window.ajustarSaldoAtual = ajustarSaldoAtual;

function calcularDadosFaturaCartao(dataCompra, cartao) {
  const closingDay = Number(cartao.closingDay);
  const dueDay = Number(cartao.dueDay);

  let anoFechamento = dataCompra.getFullYear();
  let mesFechamento = dataCompra.getMonth();

  if (dataCompra.getDate() >= closingDay) {
    mesFechamento++;

    if (mesFechamento > 11) {
      mesFechamento = 0;
      anoFechamento++;
    }
  }

  let anoVencimento = anoFechamento;
  let mesVencimento = mesFechamento;

  if (dueDay <= closingDay) {
    mesVencimento++;

    if (mesVencimento > 11) {
      mesVencimento = 0;
      anoVencimento++;
    }
  }

  const invoiceDueDate = new Date(
    anoVencimento,
    mesVencimento,
    dueDay,
    12,
    0,
    0
  );

  return {
    invoiceYear: invoiceDueDate.getFullYear(),
    invoiceMonth: invoiceDueDate.getMonth(),
    invoiceDueDate: Timestamp.fromDate(invoiceDueDate),
    cardClosingDay: closingDay,
    cardDueDay: dueDay
  };
}

export function getFiltroBloco() {
  return filtroBloco;
}

export function iniciarFiltroBlocos() {
  document.querySelectorAll('.filtro-bloco-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.filtro-bloco-btn')
        .forEach(b => b.classList.remove('active'));

      btn.classList.add('active');
      filtroBloco = btn.dataset.bloco;

      window.atualizarDashboard?.();
    });
  });
}

export function renderListaTransacoes(lista) {
  const cRec = document.getElementById('lista-receitas-historico');
  const cDes = document.getElementById('lista-despesas-historico');

  if (!cRec || !cDes) return;

  const template = (t) => {
    const categoriaClasse =
      `cat-${(t.cat || 'Geral').replace(/\s+/g, '-')}`;

       const income = t.type === 'income';

    const goal = t.type === 'goal';

    const sinal =
      income
        ? '+'
        : goal
          ? '◆'
          : '-';

    const paymentInfo =
      t.paymentMethod === 'credit'
        ? ' • Cartão'
        : t.paymentMethod === 'debit'
          ? ' • Débito/Pix'
          : '';

    return `
      <div class="tx-item ${categoriaClasse}" id="tx-${t.id}">
        <div class="tx-info">
          <span class="tx-desc">${t.desc}</span>

          <span class="tx-meta">
            ${t.cat || 'Geral'}${paymentInfo} • ${formatDate(t.createdAt)}
            ${receitaPrevista(t) ? `<span class="owed-tag">⏳ cai dia ${dataDaTx(t).getDate()}</span>` : ''}
            ${t.owedBy ? `<span class="owed-tag ${t.owedPaid ? 'owed-tag--ok' : ''}">${t.owedPaid ? '✓ ' : '👤 '}${String(t.owedBy).replace(/[<>&"']/g, '')}${t.owedPaid ? ' pagou' : ' vai pagar'}</span>` : ''}
          </span>
        </div>

        <div class="tx-right">
          <span class="tx-val ${income
        ? 'tx-val--income'
        : goal
          ? 'tx-val--goal'
          : 'tx-val--expense'
      }">
            ${sinal} ${formatBRL(t.val)}
          </span>

<button
  type="button"
  class="btn-edit-tx"
  data-tx-id="${t.id}"
  aria-label="Editar transação"
>
  <i class="ph ph-pencil-simple"></i>
</button>

<button
  type="button"
  class="tx-delete"
  onclick="window.deletarTransacao('${t.id}')"
  aria-label="Remover transação"
>
  <i class="ph ph-trash"></i>
</button>
        </div>
      </div>
    `;
  };

  const receitas =
    lista.filter(t => t.type === 'income');

  const despesas =
    lista.filter(t => t.type === 'expense');

  const totalReceitas = receitas.reduce(
    (acc, t) => acc + (Number(t.val) || 0),
    0
  );

  const totalDespesas = despesas.reduce(
    (acc, t) => acc + (Number(t.val) || 0),
    0
  );

  const totalReceitasEl = document.getElementById('total-receitas-lista');
  const totalDespesasEl = document.getElementById('total-despesas-lista');

  if (totalReceitasEl) {
    totalReceitasEl.textContent = `+ ${formatBRL(totalReceitas)}`;
  }

  if (totalDespesasEl) {
    totalDespesasEl.textContent = `- ${formatBRL(totalDespesas)}`;
  }

  cRec.innerHTML =
    receitas.length
      ? receitas.map(template).join('')
      : `<p class="msg-vazio">Sem receitas</p>`;

  // ===== Caixinhas (goals) =====
  const caixinhasListEl = document.getElementById('lista-caixinhas-historico');
  const totalCaixinhasEl = document.getElementById('total-caixinhas-lista');
const caixinhas =
  lista.filter(t => t.type === 'goal');

const getSaldoCaixinha = (caixinha) => {
  const totalGasto =
    (window.transactions || [])
      .filter(t =>
        t.type === 'expense' &&
        t.paymentMethod === 'goal' &&
        t.goalPaymentId === caixinha.id
      )
      .reduce((acc, t) => acc + (Number(t.val) || 0), 0);

  return (Number(caixinha.val) || 0) - totalGasto;
};

const totalCaixinhas =
  caixinhas.reduce(
    (acc, c) => acc + getSaldoCaixinha(c),
    0
  );

  if (totalCaixinhasEl) totalCaixinhasEl.textContent = `◆ ${formatBRL(totalCaixinhas)}`;

  // Aviso: caixinhas lançadas em outros meses (não entram no total acima)
  const resumoCaixinhasEl = document.getElementById('caixinhas-resumo');

  if (resumoCaixinhasEl) {
    const idsDoMes = new Set(
      lista.filter(t => t.type === 'goal').map(t => t.id)
    );

    const [anoSel, mesSel] =
      (document.getElementById('filtro-mes')?.value || '')
        .split('-').map(Number);

    const dataDe = (t) =>
      t.createdAt?.toDate ? t.createdAt.toDate() : new Date(t.createdAt);

    const outrosMeses = (window.transactions || [])
      .filter(t => {
        if (t.type !== 'goal' || idsDoMes.has(t.id)) return false;
        const d = dataDe(t);
        return !(d.getFullYear() === anoSel && d.getMonth() === mesSel);
      });

    const totalOutros =
      outrosMeses.reduce((acc, c) => acc + getSaldoCaixinha(c), 0);

    resumoCaixinhasEl.innerHTML = outrosMeses.length && Math.abs(totalOutros) > 0.004
      ? `<span>Em outros meses (não somado acima): <b>${formatBRL(totalOutros)}</b> em ${outrosMeses.length} ${outrosMeses.length === 1 ? 'caixinha' : 'caixinhas'}</span>`
      : '';

    resumoCaixinhasEl.style.display = resumoCaixinhasEl.innerHTML ? '' : 'none';
  }

if (caixinhasListEl) {
  caixinhasListEl.innerHTML = caixinhas.length
    ? caixinhas
        .sort((a, b) => getSaldoCaixinha(b) - getSaldoCaixinha(a))
        .map(c => template({
          ...c,
          val: getSaldoCaixinha(c)
        }))
        .join('')
    : `<p class="msg-vazio">Sem caixinhas</p>`;
}

  // ===== Despesas agrupadas por categoria e ordenadas =====
  if (!despesas.length) {
    cDes.innerHTML = `<p class="msg-vazio">Sem despesas</p>`;
  } else {
    const groups = {};

    despesas.forEach(t => {
      const cat = t.cat || 'Outros';
      if (!groups[cat]) groups[cat] = { total: 0, items: [] };
      groups[cat].total += Number(t.val) || 0;
      groups[cat].items.push(t);
    });

    const sortedCats = Object.entries(groups).sort((a, b) => b[1].total - a[1].total);

    cDes.innerHTML = sortedCats.map(([cat, data]) => {
      const itemsHtml = data.items
        .sort((a, b) => Number(b.val) - Number(a.val))
        .map(template)
        .join('');

      return `
        <div class="despesa-cat" data-cat-name="${cat}">
          <button type="button" class="despesa-cat-toggle" aria-expanded="false" data-cat="${cat}">
            <strong>${cat}</strong>
            <span class="despesa-cat-total">- ${formatBRL(data.total)}</span>
            <i class="ph ph-caret-down"></i>
          </button>
          <div class="despesa-cat-items">${itemsHtml}</div>
        </div>
      `;
    }).join('');
  }

  // Ensure all groups start closed to avoid inconsistent states
  cDes.querySelectorAll('.despesa-cat').forEach(catEl => {
    catEl.classList.remove('open');
    const t = catEl.querySelector('.despesa-cat-toggle');
    if (t) t.setAttribute('aria-expanded', 'false');
  });

  // Delegated toggle for category groups (acts like a select)
  cDes.querySelectorAll('.despesa-cat-toggle').forEach(btn => {
    btn.addEventListener('click', (ev) => {
      const toggle = ev.currentTarget;
      const parent = toggle.closest('.despesa-cat');
      if (!parent) return;

      const isOpen = parent.classList.contains('open');

      // close all other categories (select-like behavior)
      cDes.querySelectorAll('.despesa-cat').forEach(catEl => {
        if (catEl === parent) return;
        catEl.classList.remove('open');
        const t = catEl.querySelector('.despesa-cat-toggle');
        if (t) t.setAttribute('aria-expanded', 'false');
      });

      // toggle the clicked one via class
      if (isOpen) {
        parent.classList.remove('open');
        toggle.setAttribute('aria-expanded', 'false');
      } else {
        parent.classList.add('open');
        toggle.setAttribute('aria-expanded', 'true');
      }
    });
  });
}

export async function deletarTransacao(id) {
  const tx = (window.transactions || []).find(t => t.id === id);

  if (!tx) {
    console.error('Transação não encontrada:', id);
    return;
  }

  try {
    if (tx.fixedGroupId) {
      window.abrirConfirmacaoSimples?.({
        title: 'Excluir gasto fixo?',
        text: 'Deseja remover apenas este lançamento fixo?',
        confirmText: 'Excluir',
        cancelText: 'Cancelar',

        onConfirm: async () => {
          await deleteTransaction(id);
        }
      });

      return;
    }

    if (tx.installmentGroupId) {
      window.abrirConfirmacaoParcelas?.({
        onDeleteAll: async () => {
          await deleteInstallmentGroup(tx.installmentGroupId);
        },

        onDeleteOne: async () => {
          await deleteTransaction(id);
        }
      });

      return;
    }

    window.abrirConfirmacaoSimples?.({
      title: 'Excluir transação?',
      text: 'Essa ação removerá este lançamento do seu histórico.',
      confirmText: 'Excluir',
      cancelText: 'Cancelar',

      onConfirm: async () => {
        if (tx.fixedIncomeId) {
          const d = dataDaTx(tx);
          await window.pularReceitaFixaMes?.(
            tx.fixedIncomeId,
            `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`
          );
        }
        await deleteTransaction(id);
      }
    });

  } catch (e) {
    console.error('Erro ao excluir:', e);
  }
}

window.deletarTransacao = deletarTransacao;

export function abrirEdicaoTransacaoPorId(txId) {
  const tx =
    (window.transactions || [])
      .find(t => t.id === txId);

  if (!tx) return;

  window.fecharModalFaturaCartao?.();

  const btnFake = document.createElement('button');

  btnFake.className = 'btn-edit-tx';
  btnFake.dataset.txId = txId;

  document.body.appendChild(btnFake);
  btnFake.click();
  btnFake.remove();
}

window.abrirEdicaoTransacaoPorId = abrirEdicaoTransacaoPorId;


export function fecharModalEditarTx() {
  document
    .getElementById('modal-editar-transacao')
    ?.classList.remove('active');
}

export function iniciarEdicaoTransacoes() {
  document.addEventListener('click', (e) => {
    const btn = e.target.closest('.btn-edit-tx');

    if (!btn) return;

    const txId = btn.dataset.txId;

    const tx =
      (window.transactions || [])
        .find(t => t.id === txId);

    if (!tx) return;

    document.getElementById('edit-tx-id').value = tx.id;
    document.getElementById('edit-tx-desc').value = tx.desc || '';
    document.getElementById('edit-tx-val').value = tx.val ? formatarValorInput(tx.val) : '';

    const dataTx =
      tx.purchaseDate?.toDate
        ? tx.purchaseDate.toDate()
        : tx.createdAt?.toDate
          ? tx.createdAt.toDate()
          : new Date(tx.createdAt);

    document.getElementById('edit-tx-date').value =
      dataTx.toISOString().split('T')[0];

    document.getElementById('edit-tx-payment').value =
      tx.paymentMethod || 'debit';

    const editOwed = document.getElementById('edit-tx-owedby');
    if (editOwed) editOwed.value = tx.owedBy || '';

    const selectCard =
      document.getElementById('edit-tx-card');

    selectCard.innerHTML = `
      <option value="">Selecione</option>

      ${(window.cards || []).map(card => `
        <option
          value="${card.id}"
          ${tx.cardId === card.id ? 'selected' : ''}
        >
          ${card.name}
        </option>
      `).join('')}
    `;

    const editFixed = document.getElementById('edit-tx-fixed');
    const editDurationGroup = document.getElementById('edit-fixed-duration-group');
    const editMonthsGroup = document.getElementById('edit-fixed-months-group');
    const editDuration = document.getElementById('edit-tx-fixed-duration');
    const editMonths = document.getElementById('edit-tx-fixed-months');

    if (editFixed) {
      editFixed.value = tx.fixedExpense ? 'yes' : 'no';
    }

    if (editDuration) {
      editDuration.value = tx.fixedDuration || 'limited';
    }

    if (editMonths) {
      editMonths.value = tx.totalFixedMonths || 12;
    }

    if (tx.fixedExpense) {
      editDurationGroup?.classList.remove('hidden');

      if ((tx.fixedDuration || 'limited') === 'limited') {
        editMonthsGroup?.classList.remove('hidden');
      } else {
        editMonthsGroup?.classList.add('hidden');
      }
    } else {
      editDurationGroup?.classList.add('hidden');
      editMonthsGroup?.classList.add('hidden');
    }

    const editFinCat = document.getElementById('edit-tx-financial-cat');
    if (editFinCat) {
      editFinCat.value = tx.financialCategory ||
        (CATS_LAZER.includes(String(tx.cat || '').toLowerCase()) ? 'lazer' : 'essencial');
    }

    document
      .getElementById('modal-editar-transacao')
      ?.classList.add('active');
  });

  document
    .getElementById('form-editar-transacao')
    ?.addEventListener('submit', async (e) => {
      e.preventDefault();

      const id = document.getElementById('edit-tx-id').value;

      const tx =
        (window.transactions || [])
          .find(t => t.id === id);

      if (!tx) {
        console.error('Transação não encontrada para edição:', id);
        return;
      }

      const desc = document.getElementById('edit-tx-desc').value;
      const val = parseValorBR(document.getElementById('edit-tx-val').value);

      const dataEditada =
        criarDataLocal(document.getElementById('edit-tx-date')?.value);
      const paymentMethod = document.getElementById('edit-tx-payment').value;
      const cardId = document.getElementById('edit-tx-card').value || null;
      const owedBy = normalizarPessoa(document.getElementById('edit-tx-owedby')?.value);

      const fixedExpense =
        document.getElementById('edit-tx-fixed')?.value === 'yes';

      const fixedDuration =
        document.getElementById('edit-tx-fixed-duration')?.value || 'limited';

      const fixedMonths =
        fixedDuration === 'indefinite'
          ? 24
          : Number(document.getElementById('edit-tx-fixed-months')?.value || 1);


      const financialCategory =
        document.getElementById('edit-tx-financial-cat')?.value || 'essencial';


      const cartaoEditado =
        (window.cards || []).find(c => c.id === cardId);

      const dadosFatura =
        paymentMethod === 'credit' && cartaoEditado
          ? calcularDadosFaturaCartao(dataEditada, cartaoEditado)
          : {
            invoiceYear: null,
            invoiceMonth: null,
            invoiceDueDate: null,
            cardClosingDay: null,
            cardDueDay: null
          };

      await updateTransaction(id, {
        desc,
        val,
        paymentMethod,
        cardId,
        owedBy: owedBy || null,
        owedPaid: owedBy ? Boolean(tx.owedPaid && tx.owedBy === owedBy) : false,
        financialCategory,

        purchaseDate: Timestamp.fromDate(dataEditada),
        createdAt: Timestamp.fromDate(dataEditada),

        ...dadosFatura,

        fixedExpense,
        fixedDuration: fixedExpense ? fixedDuration : null,

        fixedIndefinite: fixedExpense && fixedDuration === 'indefinite',

        totalFixedMonths:
          fixedExpense && fixedDuration !== 'indefinite' ? fixedMonths : null
      });

      const btnSalvar = document.querySelector('#form-editar-transacao [type="submit"]');
      if (btnSalvar) { btnSalvar.disabled = true; btnSalvar.textContent = 'Validando...'; }

      const resultadoEdicao = await validarTransacao({
        tipo: tx.type,
        descricao: desc,
        valor: val,
        categoria: tx.cat,
        paymentMethod,
        financialCategory
      }, 'editar');

      if (btnSalvar) { btnSalvar.disabled = false; btnSalvar.textContent = 'Salvar'; }

      if (!resultadoEdicao.aprovado) {
        window.showToast?.({
          type: 'error',
          title: 'Edição bloqueada',
          message: resultadoEdicao.motivo || 'Verifique os dados.'
        });
        return;
      }

      if (fixedExpense && !tx.fixedGroupId) {
        const fixedGroupId = crypto.randomUUID();

        await updateTransaction(id, {
          fixedGroupId,
          fixedNumber: 1
        });

        const baseDate =
          tx.createdAt?.toDate
            ? tx.createdAt.toDate()
            : new Date(tx.createdAt);

        for (let i = 1; i < fixedMonths; i++) {
          const dataFixa = new Date(baseDate);
          dataFixa.setMonth(baseDate.getMonth() + i);

          await addTransaction({
            desc:
              fixedDuration === 'indefinite'
                ? `${desc} (fixa)`
                : `${desc} (${i + 1}/${fixedMonths})`,

            val,
            type: tx.type,
            cat: tx.cat,
            financialCategory,

            paymentMethod,
            cardId,

            purchaseDate: Timestamp.fromDate(dataFixa),
            createdAt: Timestamp.fromDate(dataFixa),

            fixedExpense: true,
            fixedDuration,
            fixedIndefinite: fixedDuration === 'indefinite',
            fixedGroupId,
            fixedNumber: i + 1,
            totalFixedMonths:
              fixedDuration === 'indefinite'
                ? null
                : fixedMonths
          });
        }
      }

      // Lançamento recorrente (parcelas, gasto fixo, receita fixa): perguntar se vale p/ outros meses
      const irmaos = irmaosDoGrupo(tx);
      const dataAnterior = dataDaTx(tx);
      const mudouAlgo =
        descSemSufixo(desc) !== descSemSufixo(tx.desc) ||
        val !== (Number(tx.val) || 0) ||
        dataEditada.getDate() !== dataAnterior.getDate() ||
        (tx.type === 'expense' && (
          paymentMethod !== (tx.paymentMethod || 'debit') ||
          (cardId || null) !== (tx.cardId || null) ||
          financialCategory !== (tx.financialCategory || financialCategory) ||
          (owedBy || '') !== (tx.owedBy || '')
        ));

      if (irmaos.length && mudouAlgo) {
        fecharModalEditarTx();
        const escopo = await window.escolherEscopoEdicao?.({ total: irmaos.length });

        if (escopo === 'next' || escopo === 'all') {
          try {
            await propagarEdicao(tx, {
              desc, val, paymentMethod, cardId, owedBy, financialCategory, data: dataEditada
            }, escopo);
          } catch (err) {
            console.error('Erro ao aplicar nos outros meses:', err);
            window.showToast?.({
              type: 'error', title: 'Erro',
              message: 'Salvou este mês, mas não conseguiu atualizar os outros.'
            });
          }
        }
        return;
      }

      fecharModalEditarTx();
    });

  document.getElementById('edit-tx-fixed')?.addEventListener('change', (e) => {
    const durationGroup = document.getElementById('edit-fixed-duration-group');
    const monthsGroup = document.getElementById('edit-fixed-months-group');

    if (e.target.value === 'yes') {
      durationGroup?.classList.remove('hidden');

      const duration =
        document.getElementById('edit-tx-fixed-duration')?.value || 'limited';

      if (duration === 'limited') {
        monthsGroup?.classList.remove('hidden');
      }
    } else {
      durationGroup?.classList.add('hidden');
      monthsGroup?.classList.add('hidden');
    }
  });

  document.getElementById('edit-tx-fixed-duration')?.addEventListener('change', (e) => {
    const monthsGroup = document.getElementById('edit-fixed-months-group');

    if (e.target.value === 'limited') {
      monthsGroup?.classList.remove('hidden');
    } else {
      monthsGroup?.classList.add('hidden');
    }
  });
}

export function iniciarFormularioTransacao() {
  const form = document.getElementById('form-transacao');

  if (!form) return;

  if (form.dataset.listenerAttached === 'true') return;

  form.dataset.listenerAttached = 'true';

  form.addEventListener('submit', async (e) => {
    e.preventDefault();

    const inputDataStr =
      document.getElementById('input-data')?.value;

    const dataCompra =
      criarDataLocal(inputDataStr);

    const tipo =
      document.getElementById('input-tipo').value;

    const categoria =
      document.getElementById('input-cat').value;

const paymentMethod =
  document.getElementById('input-payment')?.value || 'debit';

const goalPaymentId =
  document.getElementById('input-goal-payment')?.value || null;

const cardId =
  document.getElementById('input-card')?.value || null;

const owedBy =
  paymentMethod === 'credit'
    ? normalizarPessoa(document.getElementById('input-owedby')?.value)
    : '';

    const cartao =
      (window.cards || []).find(card => card.id === cardId);

    const valor = parseValorBR(document.getElementById('input-val').value);

    const descricao =
      document.getElementById('input-desc').value;

    const recurrence =
      document.getElementById('input-recurrence')?.value || 'single';

    const installments =
      Number(document.getElementById('input-installments')?.value || 1);

    const fixedExpense =
      document.getElementById('input-fixed-expense')?.value === 'yes';

    const fixedDuration =
      document.getElementById('input-fixed-duration')?.value || 'limited';

    const fixedMonths =
      fixedDuration === 'indefinite'
        ? 24
        : Number(document.getElementById('input-fixed-months')?.value || 1);

    const financialCategory =
      document.getElementById('input-financial-cat')?.value || 'essencial';

    if (
      tipo === 'expense' &&
      paymentMethod === 'credit' &&
      !cartao
    ) {
      window.showToast?.({
        type: 'error',
        title: 'Cartão obrigatório',
        message: 'Selecione um cartão de crédito.'
      });

      return;
    }

    if (
  tipo === 'expense' &&
  paymentMethod === 'goal' &&
  !goalPaymentId
) {
  window.showToast?.({
    type: 'error',
    title: 'Caixinha obrigatória',
    message: 'Selecione a caixinha que será usada para pagar.'
  });

  return;
}

    const dadosFatura =
      tipo === 'expense' &&
        paymentMethod === 'credit' &&
        cartao
        ? calcularDadosFaturaCartao(dataCompra, cartao)
        : {};

const nova = {
  desc: descricao,
  val: valor,
  type: tipo,
  cat: categoria,
  financialCategory,
  paymentMethod,
  goalPaymentId,
  cardId,
  ...(owedBy ? { owedBy, owedPaid: false } : {}),

      purchaseDate: Timestamp.fromDate(dataCompra),
      createdAt: Timestamp.fromDate(dataCompra),

      ...dadosFatura
    };

    const btnSubmit =
      form.querySelector('[type="submit"]');

    if (btnSubmit) {
      btnSubmit.disabled = true;
      btnSubmit.textContent = 'Validando...';
    }

    let resultadoIA;

    try {
      resultadoIA = await validarTransacao({
        tipo,
        descricao,
        valor,
        categoria,
        paymentMethod,
        financialCategory
      }, 'adicionar');
    } catch (error) {
      console.error('Erro na validação com IA:', error);

      resultadoIA = {
        aprovado: true,
        alertas: [
          'Não foi possível validar com IA. A transação será registrada normalmente.'
        ]
      };
    }

    if (btnSubmit) {
      btnSubmit.disabled = false;
      btnSubmit.textContent = 'Confirmar Registro';
    }

    if (!resultadoIA.aprovado) {
      window.showToast?.({
        type: 'error',
        title: 'Lançamento bloqueado',
        message: resultadoIA.motivo || 'Verifique os dados e tente novamente.'
      });

      return;
    }

    if (resultadoIA.alertas?.length > 0) {
      window.showToast?.({
        type: 'warning',
        title: 'Atenção',
        message: resultadoIA.alertas[0]
      });
    }

    if (
      tipo === 'expense' &&
      paymentMethod === 'credit' &&
      recurrence === 'installment'
    ) {
      const groupId = crypto.randomUUID();

      for (let i = 0; i < installments; i++) {
        const dataParcela =
          adicionarMeses(dataCompra, i);

        const dadosFaturaParcela =
          calcularDadosFaturaCartao(dataParcela, cartao);

        await addTransaction({
          ...nova,
          ...dadosFaturaParcela,

          desc: `${descricao} (${i + 1}/${installments})`,
          val: valorParcela(valor, installments, i),

          purchaseDate: Timestamp.fromDate(dataParcela),
          createdAt: Timestamp.fromDate(dataParcela),

          installmentGroupId: groupId,
          installmentNumber: i + 1,
          totalInstallments: installments
        });
      }
    }

    else if (
      tipo === 'expense' &&
      fixedExpense
    ) {
      const fixedGroupId =
        crypto.randomUUID();

      for (let i = 0; i < fixedMonths; i++) {
        const dataFixa =
          adicionarMeses(dataCompra, i);

        const dadosFaturaFixa =
          paymentMethod === 'credit'
            ? calcularDadosFaturaCartao(dataFixa, cartao)
            : {};

        await addTransaction({
          ...nova,
          ...dadosFaturaFixa,

          desc:
            fixedDuration === 'indefinite'
              ? `${descricao} (fixa)`
              : `${descricao} (${i + 1}/${fixedMonths})`,

          val: valor,

          purchaseDate: Timestamp.fromDate(dataFixa),
          createdAt: Timestamp.fromDate(dataFixa),

          fixedExpense: true,
          fixedDuration,
          fixedIndefinite: fixedDuration === 'indefinite',
          fixedGroupId,
          fixedNumber: i + 1,
          totalFixedMonths:
            fixedDuration === 'indefinite'
              ? null
              : fixedMonths
        });
      }
    }

    else {
      await addTransaction(nova);
    }

    e.target.reset();

document.getElementById('input-payment').value = 'debit';
document.getElementById('input-card').value = '';
const owedInput = document.getElementById('input-owedby');
if (owedInput) owedInput.value = '';

const goalPaymentInput =
  document.getElementById('input-goal-payment');

if (goalPaymentInput) goalPaymentInput.value = '';

    document.getElementById('credit-card-group')?.classList.add('hidden');
    document.getElementById('goal-payment-group')?.classList.add('hidden');
    document.getElementById('recurrence-group')?.classList.add('hidden');
    document.getElementById('installments-group')?.classList.add('hidden');
    document.getElementById('fixed-expense-group')?.classList.add('hidden');
    document.getElementById('fixed-duration-group')?.classList.add('hidden');
    document.getElementById('fixed-months-group')?.classList.add('hidden');

    const recurrenceInput =
      document.getElementById('input-recurrence');

    const installmentsInput =
      document.getElementById('input-installments');

    const fixedExpenseInput =
      document.getElementById('input-fixed-expense');

    const fixedDurationInput =
      document.getElementById('input-fixed-duration');

    const fixedMonthsInput =
      document.getElementById('input-fixed-months');

    if (recurrenceInput) recurrenceInput.value = 'single';
    if (installmentsInput) installmentsInput.value = 2;
    if (fixedExpenseInput) fixedExpenseInput.value = 'no';
    if (fixedDurationInput) fixedDurationInput.value = 'limited';
    if (fixedMonthsInput) fixedMonthsInput.value = 12;

    window.fecharModal?.();
  });
}

export function iniciarCamposTransacao() {
  const inputPayment =
    document.getElementById('input-payment');

  const creditCardGroup =
    document.getElementById('credit-card-group');

  const recurrenceGroup =
    document.getElementById('recurrence-group');

  const installmentsGroup =
    document.getElementById('installments-group');

  const goalPaymentGroup =
    document.getElementById('goal-payment-group');

  const goalPaymentInput =
    document.getElementById('input-goal-payment');

  inputPayment?.addEventListener('change', () => {
    const paymentMethod = inputPayment.value;

    if (paymentMethod === 'credit') {
      creditCardGroup?.classList.remove('hidden');
      recurrenceGroup?.classList.remove('hidden');

      goalPaymentGroup?.classList.add('hidden');
      if (goalPaymentInput) goalPaymentInput.value = '';
    }

    else if (paymentMethod === 'goal') {
      goalPaymentGroup?.classList.remove('hidden');
      popularCaixinhasPagamento();

      creditCardGroup?.classList.add('hidden');
      recurrenceGroup?.classList.add('hidden');
      installmentsGroup?.classList.add('hidden');
    }

    else {
      creditCardGroup?.classList.add('hidden');
      recurrenceGroup?.classList.add('hidden');
      installmentsGroup?.classList.add('hidden');

      goalPaymentGroup?.classList.add('hidden');
      if (goalPaymentInput) goalPaymentInput.value = '';
    }
  });

  document.getElementById('input-cat')?.addEventListener('change', (e) => {
    const catNorm =
      e.target.value.toLowerCase().trim();

    const financialCatInput =
      document.getElementById('input-financial-cat');

    if (!financialCatInput) return;

    financialCatInput.value =
      CATS_LAZER.includes(catNorm)
        ? 'lazer'
        : 'essencial';
  });

  document.getElementById('input-recurrence')?.addEventListener('change', (e) => {
    if (e.target.value === 'installment') {
      installmentsGroup?.classList.remove('hidden');
    } else {
      installmentsGroup?.classList.add('hidden');
    }
  });

  document.getElementById('input-fixed-expense')?.addEventListener('change', (e) => {
    const fixedDurationGroup =
      document.getElementById('fixed-duration-group');

    const fixedMonthsGroup =
      document.getElementById('fixed-months-group');

    if (e.target.value === 'yes') {
      fixedDurationGroup?.classList.remove('hidden');

      const duration =
        document.getElementById('input-fixed-duration')?.value || 'limited';

      if (duration === 'limited') {
        fixedMonthsGroup?.classList.remove('hidden');
      }
    } else {
      fixedDurationGroup?.classList.add('hidden');
      fixedMonthsGroup?.classList.add('hidden');
    }
  });

  document.getElementById('input-fixed-duration')?.addEventListener('change', (e) => {
    const fixedMonthsGroup =
      document.getElementById('fixed-months-group');

    if (e.target.value === 'limited') {
      fixedMonthsGroup?.classList.remove('hidden');
    } else {
      fixedMonthsGroup?.classList.add('hidden');
    }
  });

  recurrenceGroup?.classList.add('hidden');
  installmentsGroup?.classList.add('hidden');
  goalPaymentGroup?.classList.add('hidden');

  const recurrenceInput =
    document.getElementById('input-recurrence');

  const installmentsInput =
    document.getElementById('input-installments');

  if (recurrenceInput) recurrenceInput.value = 'single';
  if (installmentsInput) installmentsInput.value = 2;
}

