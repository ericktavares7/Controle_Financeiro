import {
  listenCreditCards,
  updateCreditCard,
  deleteCreditCard,
  addCreditCard
} from './services/cardService.js';

import {
  markInvoiceAsPaid,
  unmarkInvoiceAsPaid,
  isInvoicePaid
} from './services/invoiceService.js';

import { formatBRL, getMesSelecionado } from './utils.js';

import { deletarTransacao } from './transactions.js';

let unsubscribeCards = null;

export function calcularFaturaAtualDoCartao(cardId) {
  const { ano, mes } = getMesSelecionado();

  return (window.transactions || []).reduce((total, t) => {
    if (
      t.type !== 'expense' ||
      t.paymentMethod !== 'credit' ||
      t.cardId !== cardId
    ) {
      return total;
    }

    if (
      t.invoiceYear == null ||
      t.invoiceMonth == null
    ) {
      return total;
    }

    return Number(t.invoiceYear) === ano &&
      Number(t.invoiceMonth) === mes
      ? total + (Number(t.val) || 0)
      : total;

  }, 0);
}

export function calcularCompromissoFuturoCartao(cardId) {

  const { ano, mes } = getMesSelecionado();

  return (window.transactions || [])
    .filter(t => {

      if (
        t.type !== 'expense' ||
        t.paymentMethod !== 'credit' ||
        t.cardId !== cardId
      ) {
        return false;
      }

      if (
        t.invoiceYear == null ||
        t.invoiceMonth == null
      ) {
        return false;
      }

      return (
        Number(t.invoiceYear) > ano ||
        (
          Number(t.invoiceYear) === ano &&
          Number(t.invoiceMonth) > mes
        )
      );
    })
    .reduce(
      (acc, t) =>
        acc + (Number(t.val) || 0),
      0
    );
}


/* Mini calendário do mês selecionado: marca vencimentos e fechamentos */
function montarCalendarioVencimentos(cards) {
  const { ano, mes } = getMesSelecionado();
  const hoje = new Date();
  const ehMesAtual = hoje.getFullYear() === ano && hoje.getMonth() === mes;

  const nomesMes = ['Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho',
    'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro'];

  const primeiroDia = new Date(ano, mes, 1).getDay();
  const totalDias = new Date(ano, mes + 1, 0).getDate();

  const venc = {};
  const fecha = {};

  cards.forEach((card, i) => {
    const cor = card.colorIndex ?? card.index ?? i;
    const nome = card.name || 'Cartão';
    const d = Number(card.dueDay);
    const f = Number(card.closingDay);

    if (d >= 1 && d <= totalDias) {
      const dias = calcularDiasParaVencimento(d);
      const urg = dias <= 3 ? 'danger' : dias <= 7 ? 'warning' : 'success';
      (venc[d] ||= []).push({ nome, cor, urg: card.paid ? 'success' : urg });
    }

    if (f >= 1 && f <= totalDias) {
      (fecha[f] ||= []).push({ nome, cor });
    }
  });

  const pesoUrg = { danger: 3, warning: 2, success: 1 };

  let celulas = '';

  for (let i = 0; i < primeiroDia; i++) {
    celulas += '<span class="cal-day cal-empty"></span>';
  }

  for (let dia = 1; dia <= totalDias; dia++) {
    const v = venc[dia];
    const f = fecha[dia];
    const classes = ['cal-day'];

    if (ehMesAtual && dia === hoje.getDate()) classes.push('cal-today');
    if (v) {
      classes.push('cal-due', 'cal-' + v.reduce((m, x) => pesoUrg[x.urg] > pesoUrg[m] ? x.urg : m, 'success'));
    }
    if (f) classes.push('cal-close');

    const dicas = [
      ...(v || []).map(x => `${x.nome}: vence`),
      ...(f || []).map(x => `${x.nome}: fecha`)
    ].join(' · ');

    const pontos = (v || []).slice(0, 3)
      .map(x => `<i class="cal-dot card-dot-${x.cor % 8}"></i>`).join('');

    celulas += `
      <span class="${classes.join(' ')}" ${dicas ? `title="${dicas}"` : ''}>
        <b>${dia}</b>
        <span class="cal-dots">${pontos}</span>
      </span>`;
  }

  return `
    <div class="cal">
      <div class="cal-head">
        <strong>${nomesMes[mes]}</strong>
        <span>${ano}</span>
      </div>
      <div class="cal-week">
        <span>D</span><span>S</span><span>T</span><span>Q</span><span>Q</span><span>S</span><span>S</span>
      </div>
      <div class="cal-grid">${celulas}</div>
      <div class="cal-legend">
        <span><i class="cal-key cal-key-due"></i>Vence</span>
        <span><i class="cal-key cal-key-close"></i>Fecha</span>
        <span><i class="cal-key cal-key-today"></i>Hoje</span>
      </div>
    </div>`;
}

function calcularDiasParaVencimento(dueDay) {

  const { ano, mes } =
    getMesSelecionado();

  const hojeReal = new Date();

  const referencia = new Date(
    ano,
    mes,
    hojeReal.getDate(),
    12,
    0,
    0
  );

  const vencimento = new Date(
    ano,
    mes,
    Number(dueDay),
    12,
    0,
    0
  );

  if (vencimento < referencia) {
    vencimento.setMonth(
      vencimento.getMonth() + 1
    );
  }

  const diffMs =
    vencimento - referencia;

  return Math.ceil(
    diffMs / (1000 * 60 * 60 * 24)
  );

}

export function atualizarCartoesNaTela(cards = []) {
  window.cards = cards;

  const selectCard =
    document.getElementById('input-card');

  const editSelectCard =
    document.getElementById('edit-tx-card');

  const walletList =
    document.getElementById('wallet-cards-list');

  const optionsHtml = `
    <option value="">Selecione um cartão</option>

    ${cards.map(card => `
      <option value="${card.id}">
        ${card.name || 'Cartão sem nome'}
      </option>
    `).join('')}
  `;

  if (selectCard) {
    selectCard.innerHTML = optionsHtml;
  }

  if (editSelectCard) {
    editSelectCard.innerHTML = optionsHtml;
  }

  if (!walletList) return;

  const { ano, mes } = getMesSelecionado();

  const cardsComFatura = cards.map((card, index) => {

    const invoiceValue =
      calcularFaturaAtualDoCartao(card.id);

    const futureValue =
      calcularCompromissoFuturoCartao(card.id);

    const paid = isInvoicePaid({
      payments: window.invoicePayments || [],
      cardId: card.id,
      invoiceYear: ano,
      invoiceMonth: mes
    });

    return {
      ...card,
      index,
      invoiceValue,
      futureValue,
      invoiceYear: ano,
      invoiceMonth: mes,
      paid
    };
  });

  const totalFaturas =
    cardsComFatura.reduce(
      (acc, card) =>
        card.paid
          ? acc
          : acc + card.invoiceValue,
      0
    );

  const totalCompromissosFuturos =
    cardsComFatura.reduce(
      (acc, card) =>
        acc + (card.futureValue || 0),
      0
    );

  const totalFaturasPagas =
    cardsComFatura.reduce(
      (acc, card) =>
        card.paid
          ? acc + card.invoiceValue
          : acc,
      0
    );

  const cardsPendentes =
    cardsComFatura.filter(card => !card.paid);

  const cardsPagos =
    cardsComFatura.filter(card => card.paid);

  const maiorFatura =
    cardsPendentes.reduce(
      (maior, card) =>
        card.invoiceValue >
          (maior?.invoiceValue || 0)
          ? card
          : maior,
      null
    );

  const proximoVencimento =
    cardsPendentes
      .filter(card => Number(card.dueDay))
      .sort(
        (a, b) =>
          Number(a.dueDay) -
          Number(b.dueDay)
      )[0];

  walletList.innerHTML = cards.length
    ? `
      <div class="wallet-desktop-layout">

        <div class="wallet-cards-row">

          ${cardsComFatura.map(card => `

   <div
  class="wallet-credit-card card-color-${card.colorIndex ?? card.index % 4}"
  onclick="window.abrirDetalhesCartao('${card.id}')"
>

              <div class="wallet-card-top">

                <span>
                  ${card.name || 'Cartão sem nome'}
                </span>

                <div class="wallet-card-actions">

                  <i class="ph ph-credit-card"></i>

                  <button
                    type="button"
                    class="wallet-card-config"
                    data-card-id="${card.id}"
                    aria-label="Configurar cartão"
                  >
                    <i class="ph ph-gear-six"></i>
                  </button>

                </div>
              </div>

             <div class="wallet-card-invoice">

  <small>Fatura do mês</small>

  <strong>
    ${formatBRL(card.invoiceValue)}
  </strong>

  ${card.futureValue > 0
        ? `
      <div class="wallet-future-badge">
        + ${formatBRL(card.futureValue)}
      </div>
    `
        : ''
      }

</div>

             <div class="wallet-card-footer">

  <small>
    Fecha dia ${card.closingDay || '--'}
  </small>

  <small>
    Vence dia ${card.dueDay || '--'}
  </small>

</div>

<div class="wallet-invoice-actions">

  ${card.paid
        ? `
      <span class="wallet-paid-badge">
        <i class="ph ph-check-circle"></i>
        Pago
      </span>

      <button
        type="button"
        class="wallet-invoice-btn secondary"
        onclick="
          window.desmarcarFaturaPaga(
            '${card.id}',
            ${card.invoiceYear},
            ${card.invoiceMonth}
          )
        "
      >
        Reabrir
      </button>
    `
        : `
      <button
        type="button"
        class="wallet-invoice-btn"
        onclick="
          window.marcarFaturaPaga(
            '${card.id}',
            ${card.invoiceYear},
            ${card.invoiceMonth},
            ${card.invoiceValue}
          )
        "
        ${card.invoiceValue <= 0 ? 'disabled' : ''}
      >
        Marcar paga
      </button>
    `
      }

</div>

            </div>

          `).join('')}

        </div>

        <button
          type="button"
          class="wallet-details-toggle"
          onclick="
            document
              .querySelector('.wallet-details-area')
              ?.classList.toggle('active')
          "
        >
          Ver detalhes da carteira
        </button>

        <div class="wallet-details-area">

          <div class="wallet-kpi-grid">

  <div class="wallet-kpi-box">

    <small>
      <i class="ph ph-receipt"></i>
      Total a pagar
    </small>

    <strong class="wallet-kpi-danger">
      ${formatBRL(totalFaturas)}
    </strong>

    <span>
      ${cardsPendentes.length} faturas em aberto
    </span>

  </div>

  <div class="wallet-kpi-box">

    <small>
      <i class="ph ph-hourglass"></i>
      Compromisso futuro
    </small>

    <strong class="wallet-kpi-info">
      ${formatBRL(totalCompromissosFuturos)}
    </strong>

    <span>
      Parcelas futuras
    </span>

  </div>

  <div class="wallet-kpi-box">

    <small>
      <i class="ph ph-warning"></i>
      Próximo venc.
    </small>

    <strong class="wallet-kpi-warning">
      ${proximoVencimento
      ? `Dia ${proximoVencimento.dueDay}`
      : '--'
    }
    </strong>

    <span>
      ${proximoVencimento?.name || 'Nenhum cartão'}
    </span>

  </div>

  <div class="wallet-kpi-box">

    <small>
      <i class="ph ph-trend-up"></i>
      Maior fatura
    </small>

    <strong class="wallet-kpi-success">
      ${maiorFatura && totalFaturas > 0
      ? `${(
        (maiorFatura.invoiceValue / totalFaturas) * 100
      ).toFixed(1)}%`
      : '0%'
    }
    </strong>

    <span>
      ${maiorFatura?.name || 'Nenhum'} do total
    </span>

  </div>

  <div class="wallet-kpi-box">

    <small>
      <i class="ph ph-calendar"></i>
      Próximo fechamento
    </small>

    <strong>
      ${proximoVencimento
      ? `Dia ${proximoVencimento.closingDay || '--'}`
      : '--'
    }
    </strong>

    <span>
      ${proximoVencimento?.name || 'Nenhum cartão'}
    </span>

  </div>

</div>
          <div class="wallet-extra-grid">

            <div class="wallet-panel">

              <div class="wallet-panel-header">
                <h4>Distribuição das faturas</h4>

                <span>
                  ${formatBRL(totalFaturas)}
                </span>
              </div>

              <div class="wallet-bars">

                ${cardsPendentes.map(card => {

      const pct =
        totalFaturas > 0
          ? (card.invoiceValue / totalFaturas) * 100
          : 0;

      return `

                    <div class="wallet-bar-line">

                      <span>
                        ${card.name || 'Cartão'}
                      </span>

                      <div class="wallet-bar-track">

                        <div
                          class="wallet-bar-fill card-bar-${card.colorIndex ?? card.index % 4}"
                          style="width:${pct}%"
                        ></div>

                      </div>

                      <strong>
                        ${pct.toFixed(1)}%
                      </strong>

                    </div>

                  `;
    }).join('')}

              </div>

            </div>

            <div class="wallet-panel">

              <div class="wallet-panel-header">
                <h4>Calendário de vencimentos</h4>
              </div>

              ${montarCalendarioVencimentos(cardsComFatura)}

              <div class="wallet-due-list">

                ${cardsPendentes
      .filter(card => Number(card.dueDay))
      .sort(
        (a, b) =>
          Number(a.dueDay) -
          Number(b.dueDay)
      )
      .map(card => {

        const diasRestantes =
          calcularDiasParaVencimento(card.dueDay);

        const badgeClass =
          diasRestantes <= 3
            ? 'danger'
            : diasRestantes <= 7
              ? 'warning'
              : 'success';

        return `

                   <div class="wallet-due-item">

                   <span
                      class="wallet-due-dot card-dot-${card.colorIndex ?? card.index % 4}"
                     ></span>

                  <div>

                  <strong>
                    ${card.name || 'Cartão'}
                  </strong>

                <div class="wallet-due-meta">

                <small>
                  Vence dia ${card.dueDay}
                </small>

                <span class="
                  wallet-due-badge
                  ${badgeClass}
                ">
                  Em ${diasRestantes} dias
                </span>

               </div>

        </div>

        <b>
          ${formatBRL(card.invoiceValue)}
        </b>

      </div>

    `;

      }).join('')}

              </div>

            </div>

          </div>

        </div>

      </div>
    `
    : `
      <p class="msg-vazio">
        Nenhum cartão cadastrado.
      </p>
    `;
}

export function abrirEditorCartao(cardId) {
  const card = (window.cards || []).find(c => c.id === cardId);

  if (!card) return;

  document.getElementById('edit-card-id').value = card.id;
  document.getElementById('edit-card-name').value = card.name || '';
  document.getElementById('edit-card-closing').value = card.closingDay || '';
  document.getElementById('edit-card-due').value = card.dueDay || '';
  document.getElementById('edit-card-color').value = card.colorIndex ?? 0;

  document.body.classList.add('modal-open');

  requestAnimationFrame(() => {
    document.getElementById('modal-editar-cartao')?.classList.add('active');
  });
}

export function fecharEditorCartao() {
  document.getElementById('modal-editar-cartao')?.classList.remove('active');
  document.body.classList.remove('modal-open');
}

export async function removerCartaoAtual() {
  const cardId = document.getElementById('edit-card-id')?.value;

  if (!cardId) return;

  window.abrirConfirmacaoSimples?.({
    title: 'Remover cartão?',
    text: 'As transações antigas continuarão salvas.',
    confirmText: 'Remover',
    cancelText: 'Cancelar',
    onConfirm: async () => {
      await deleteCreditCard(cardId);
      fecharEditorCartao();
    }
  });
}

export function initCardsListener(uid) {
  if (unsubscribeCards) {
    unsubscribeCards();
  }

  unsubscribeCards = listenCreditCards(uid, atualizarCartoesNaTela);
}

export function iniciarEventosCartoes() {
  document.addEventListener('click', (e) => {
    const btn = e.target.closest('.wallet-card-config');

    if (!btn) return;

    e.preventDefault();
    e.stopPropagation();

    abrirEditorCartao(btn.dataset.cardId);
  });

  document
    .getElementById('form-editar-cartao')
    ?.addEventListener('submit', async (e) => {
      e.preventDefault();

      const cardId = document.getElementById('edit-card-id')?.value;

      if (!cardId) return;

      await updateCreditCard(cardId, {
        name: document.getElementById('edit-card-name')?.value || '',
        closingDay: Number(document.getElementById('edit-card-closing')?.value),
        dueDay: Number(document.getElementById('edit-card-due')?.value),
        colorIndex: Number(document.getElementById('edit-card-color')?.value)
      });

      fecharEditorCartao();
    });
}

export function iniciarFormularioCartao() {
  const formCartao = document.getElementById('form-cartao');

  formCartao?.addEventListener('submit', async (e) => {
    e.preventDefault();

    await addCreditCard({
      name: document.getElementById('card-name')?.value || '',
      closingDay: Number(document.getElementById('card-closing')?.value),
      dueDay: Number(document.getElementById('card-due')?.value),
      colorIndex: 0
    });

    formCartao.reset();

    window.fecharModalCartao?.();

    window.showToast?.({
      type: 'success',
      title: 'Cartão adicionado',
      message: 'Seu cartão foi salvo com sucesso.'
    });
  });
}

window.marcarFaturaPaga = async function (cardId, invoiceYear, invoiceMonth, amount) {
  await markInvoiceAsPaid({
    cardId,
    invoiceYear,
    invoiceMonth,
    amount
  });

  window.showToast?.({
    type: 'success',
    title: 'Fatura paga',
    message: 'A fatura foi marcada como paga.'
  });
};

window.desmarcarFaturaPaga = async function (cardId, invoiceYear, invoiceMonth) {
  await unmarkInvoiceAsPaid({
    cardId,
    invoiceYear,
    invoiceMonth
  });

  window.showToast?.({
    type: 'success',
    title: 'Fatura reaberta',
    message: 'A fatura voltou para pendente.'
  });
};

window.fecharModalFaturaCartao = function () {
  document
    .getElementById('modal-fatura-cartao')
    ?.classList.remove('active');

  document.body.classList.remove('modal-open');
};

window.abrirDetalhesCartao = function (cardId) {
  window.cardFaturaAbertaId = cardId;

  const card =
    (window.cards || [])
      .find(c => c.id === cardId);

  if (!card) return;

  const { ano, mes } = getMesSelecionado();

  const transacoes =
    (window.transactions || [])
      .filter(t =>
        t.type === 'expense' &&
        t.paymentMethod === 'credit' &&
        t.cardId === cardId &&
        Number(t.invoiceYear) === ano &&
        Number(t.invoiceMonth) === mes
      );

  const container =
    document.getElementById('card-invoice-details');

  const titulo =
    document.getElementById('titulo-fatura-cartao');

  if (titulo) {
    const meses = [
      'Jan', 'Fev', 'Mar', 'Abr',
      'Mai', 'Jun', 'Jul', 'Ago',
      'Set', 'Out', 'Nov', 'Dez'
    ];

    titulo.textContent =
      `${card.name} • ${meses[mes]}/${ano}`;
  }

  const total =
    transacoes.reduce(
      (acc, t) =>
        acc + (Number(t.val) || 0),
      0
    );

  const parceladas = transacoes.filter(t => t.installmentGroupId);
  const unicas = transacoes.filter(t => !t.installmentGroupId);
  const renderItem = (t) => {
    const installmentNumber =
      Number(t.installmentNumber) || 0;

    const totalInstallments =
      Number(t.totalInstallments) || 0;

    const parcelasRestantes =
      totalInstallments && installmentNumber
        ? Math.max(totalInstallments - installmentNumber, 0)
        : 0;

    const badgeParcela =
      t.installmentGroupId && parcelasRestantes === 0
        ? `<span class="invoice-installment-badge done">Finaliza este mês</span>`
        : t.installmentGroupId && parcelasRestantes === 1
          ? `<span class="invoice-installment-badge warning">Última próxima</span>`
          : '';

    const meta = t.installmentGroupId
      ? `Parcela ${installmentNumber}/${totalInstallments} • Restam ${parcelasRestantes}`
      : 'Compra única';

    return `
    <div
      class="invoice-item"
      onclick="window.abrirEdicaoTransacaoPorId?.('${t.id}')"
    >
      <div>
        <strong>
  ${t.installmentGroupId
        ? String(t.desc || 'Sem descrição')
          .replace(/\s*\(\d+\/\d+\)\s*/g, '')
        : t.desc || 'Sem descrição'
      }
</strong>

        <small>
          ${meta}
          ${t.cat ? ` • ${t.cat}` : ''}
          ${badgeParcela}
        </small>
        
      </div>

      <div class="invoice-item-actions">
  <b>${formatBRL(t.val)}</b>

  <button
    type="button"
    class="invoice-delete-btn"
    onclick="
      event.stopPropagation();
      window.excluirTransacaoDaFatura?.('${t.id}');
    "
    title="Excluir transação"
  >
    <i class="ph ph-trash"></i>
  </button>
</div>
    </div>
  `;
  };
  const futuras =
    (window.transactions || [])
      .filter(t =>
        t.type === 'expense' &&
        t.paymentMethod === 'credit' &&
        t.cardId === cardId &&
        t.invoiceYear != null &&
        t.invoiceMonth != null &&
        (
          Number(t.invoiceYear) > ano ||
          (
            Number(t.invoiceYear) === ano &&
            Number(t.invoiceMonth) > mes
          )
        )
      )
      .sort((a, b) =>
        Number(a.invoiceYear) - Number(b.invoiceYear) ||
        Number(a.invoiceMonth) - Number(b.invoiceMonth)
      );

  const mesesNome = [
    'Jan', 'Fev', 'Mar', 'Abr',
    'Mai', 'Jun', 'Jul', 'Ago',
    'Set', 'Out', 'Nov', 'Dez'
  ];

  const totalFuturo =
    futuras.reduce(
      (acc, t) => acc + (Number(t.val) || 0),
      0
    );

  const totalParcelasFuturas =
    futuras.length;

  const ultimaFutura =
    futuras[futuras.length - 1];

  const ateMes =
    ultimaFutura
      ? `${mesesNome[Number(ultimaFutura.invoiceMonth)]}/${ultimaFutura.invoiceYear}`
      : null;

  const futurasAgrupadas = futuras.reduce((acc, tx) => {

    const chave =
      `${tx.invoiceYear}-${tx.invoiceMonth}`;

    if (!acc[chave]) {
      acc[chave] = [];
    }

    acc[chave].push(tx);

    return acc;

  }, {});

  const htmlFuturo = Object.entries(futurasAgrupadas)
    .map(([chave, itens]) => {

      const [anoGrupo, mesGrupo] =
        chave.split('-');

      const totalMes =
        itens.reduce(
          (acc, t) =>
            acc + (Number(t.val) || 0),
          0
        );

      return `

      <div class="future-month-group">

        <div class="future-month-header">

          <div>

            <strong>
              ${mesesNome[Number(mesGrupo)]}/${anoGrupo}
            </strong>

            <small>
              ${itens.length} lançamento(s)
            </small>

          </div>

          <b>
            ${formatBRL(totalMes)}
          </b>

        </div>

        ${itens.map(renderItem).join('')}

      </div>

    `;
    })
    .join('');

  const faturaPaga = isInvoicePaid({
    payments: window.invoicePayments || [],
    cardId,
    invoiceYear: ano,
    invoiceMonth: mes
  });


  container.innerHTML = `

<div class="invoice-summary">

  <div class="invoice-total-block">

    <span class="invoice-label">
      Fatura atual
    </span>

    <strong class="invoice-total">
      ${formatBRL(total)}
    </strong>

    <div class="invoice-meta">
      ${transacoes.length} lançamento(s)
    </div>

    <div class="invoice-breakdown">
      ${parceladas.length} parcelada(s)
      •
      ${unicas.length} única(s)
    </div>

  </div>

</div>

${faturaPaga
      ? `
    <div class="invoice-paid-alert">
      <i class="ph ph-check-circle"></i>
      Fatura quitada
    </div>
  `
      : ''
    }

<div class="invoice-tabs">
  <button
    type="button"
    class="invoice-tab-btn active"
    onclick="window.trocarAbaFatura('atual')"
  >
    Fatura atual
  </button>

  <button
    type="button"
    class="invoice-tab-btn"
    onclick="window.trocarAbaFatura('futuro')"
  >
    Futuro
  </button>
</div>

<div id="invoice-current-tab" class="invoice-tab-content active">

  <div class="invoice-list">

    ${parceladas.length
      ? `
        <div class="invoice-section-title">
          <i class="ph ph-stack"></i>
          Parceladas
        </div>

        ${parceladas.map(renderItem).join('')}
      `
      : ''
    }

    ${unicas.length
      ? `
        <div class="invoice-section-title">
          <i class="ph ph-receipt"></i>
          Compras únicas
        </div>

        ${unicas.map(renderItem).join('')}
      `
      : ''
    }

    ${!transacoes.length
      ? `
        <p class="msg-vazio">
          Nenhuma transação encontrada.
        </p>
      `
      : ''
    }

  </div>

</div>

<div id="invoice-future-tab" class="invoice-tab-content">


${futuras.length
      ? `
    <div class="invoice-future-kpi">

      <span>
        Compromisso futuro
      </span>

      <strong>
        ${formatBRL(totalFuturo)}
      </strong>

      <small>
        ${totalParcelasFuturas} parcela(s) futura(s)
        ${ateMes ? ` • Até ${ateMes}` : ''}
      </small>

    </div>
  `
      : ''
    } 
    
  <div class="invoice-list">

    ${futuras.length
      ? htmlFuturo
      : `
        <p class="msg-vazio">
          Nenhum compromisso futuro.
        </p>
      `
    }

  </div>

</div>
`;

  document.body.classList.add('modal-open');

  document
    .getElementById('modal-fatura-cartao')
    ?.classList.add('active');
};

window.trocarAbaFatura = function (aba) {
  const current = document.getElementById('invoice-current-tab');
  const future = document.getElementById('invoice-future-tab');

  const buttons = document.querySelectorAll('.invoice-tab-btn');

  buttons.forEach(btn => btn.classList.remove('active'));

  if (aba === 'atual') {
    current?.classList.add('active');
    future?.classList.remove('active');
    buttons[0]?.classList.add('active');
  }

  if (aba === 'futuro') {
    future?.classList.add('active');
    current?.classList.remove('active');
    buttons[1]?.classList.add('active');
  }
};

window.excluirTransacaoDaFatura = async function (txId) {
  await deletarTransacao(txId);

  setTimeout(() => {
    const cardId = window.cardFaturaAbertaId;

    if (cardId) {
      window.abrirDetalhesCartao(cardId);
    }

    atualizarCartoesNaTela(window.cards || []);
  }, 300);
};

