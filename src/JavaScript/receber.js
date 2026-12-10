// "A receber": compras no cartão que são de outra pessoa (ex.: irmão),
// contabilizadas no mesmo cartão, mas separadas para lembrar de cobrar.
import { Timestamp } from 'firebase/firestore';
import { updateTransaction } from './services/transactionService.js';
import { formatBRL, formatDate } from './utils.js';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, c => (
  { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
));

export function normalizarPessoa(nome) {
  return String(nome || '').trim().replace(/\s+/g, ' ');
}

function lancamentosDeTerceiros() {
  return (window.transactions || []).filter(t =>
    t.type === 'expense' && normalizarPessoa(t.owedBy)
  );
}

// { pessoa: { pendentes: [tx], recebidos: [tx], totalPendente, totalRecebido } }
export function resumoAReceber() {
  const mapa = {};
  lancamentosDeTerceiros().forEach(t => {
    const nome = normalizarPessoa(t.owedBy);
    const p = mapa[nome] || (mapa[nome] = {
      nome, pendentes: [], recebidos: [], totalPendente: 0, totalRecebido: 0
    });
    const v = Number(t.val) || 0;
    if (t.owedPaid) { p.recebidos.push(t); p.totalRecebido += v; }
    else { p.pendentes.push(t); p.totalPendente += v; }
  });
  return Object.values(mapa);
}

function dataTx(t) {
  const d = t.purchaseDate?.toDate ? t.purchaseDate.toDate()
    : t.createdAt?.toDate ? t.createdAt.toDate() : new Date(t.createdAt);
  return d.getTime();
}

function noMes(t, ano, mes) {
  const d = new Date(dataTx(t));
  return d.getFullYear() === ano && d.getMonth() === mes;
}

export function renderAReceber() {
  const card = document.getElementById('a-receber-card');
  const lista = document.getElementById('a-receber-lista');
  const datalist = document.getElementById('owedby-names');

  const pessoas = resumoAReceber();

  if (datalist) {
    datalist.innerHTML = pessoas.map(p => `<option value="${esc(p.nome)}"></option>`).join('');
  }
  if (!card || !lista) return;

  const [ano, mes] = (document.getElementById('filtro-mes')?.value || '').split('-').map(Number);

  // Só o mês selecionado; o que está em outros meses vira um aviso
  const doMes = pessoas.map(p => {
    const pendentes = p.pendentes.filter(t => noMes(t, ano, mes));
    const recebidos = p.recebidos.filter(t => noMes(t, ano, mes));
    const soma = (arr) => arr.reduce((a, t) => a + (Number(t.val) || 0), 0);
    return { nome: p.nome, pendentes, totalPendente: soma(pendentes), totalRecebido: soma(recebidos) };
  }).filter(p => p.pendentes.length);

  const pendentesOutros = pessoas.flatMap(p => p.pendentes).filter(t => !noMes(t, ano, mes));
  const totalOutros = pendentesOutros.reduce((a, t) => a + (Number(t.val) || 0), 0);

  if (!doMes.length && !pendentesOutros.length) {
    card.hidden = true;
    lista.innerHTML = '';
    return;
  }

  card.hidden = false;
  const total = doMes.reduce((a, p) => a + p.totalPendente, 0);
  const totalEl = document.getElementById('a-receber-total');
  if (totalEl) totalEl.textContent = formatBRL(total);

  // Quanto sobra do mês: hoje (com tudo no cartão) e quando receberem o que é de terceiros
  const saldo = Number(window.saldoMesAtual) || 0;
  const proj = document.getElementById('a-receber-projecao');
  if (proj) {
    proj.innerHTML = total > 0 ? `
      <div><span>Sobra do mês hoje (com tudo no cartão)</span><strong>${formatBRL(saldo)}</strong></div>
      <div><span>Quando receberem ${formatBRL(total)} deste mês</span><strong class="receber-proj-ok">${formatBRL(saldo + total)}</strong></div>`
      : '';
  }

  const aviso = pendentesOutros.length
    ? `<p class="receber-outros">Em outros meses (não somado acima): ${formatBRL(totalOutros)} em ${pendentesOutros.length} compra${pendentesOutros.length > 1 ? 's' : ''} a receber.</p>`
    : '';
  const vazio = !doMes.length
    ? '<p class="receber-vazio">Nada a receber neste mês.</p>'
    : '';

  lista.innerHTML = vazio + doMes.map(p => `
    <div class="receber-pessoa" data-pessoa="${esc(p.nome)}">
      <div class="receber-pessoa-head">
        <div>
          <strong>${esc(p.nome)}</strong>
          <span class="receber-sub">${p.pendentes.length} compra${p.pendentes.length > 1 ? 's' : ''} neste mês</span>
        </div>
        <span class="receber-valor">${formatBRL(p.totalPendente)}</span>
      </div>
      <div class="receber-itens">
        ${p.pendentes.sort((a, b) => dataTx(a) - dataTx(b)).map(t => `
          <div class="receber-item">
            <div class="receber-item-info">
              <span>${esc(t.desc)}</span>
              <small>${formatDate(t.purchaseDate || t.createdAt)}</small>
            </div>
            <span class="receber-item-val">${formatBRL(t.val)}</span>
            <button type="button" class="receber-btn" data-receber-id="${esc(t.id)}">Recebi</button>
          </div>`).join('')}
      </div>
      <button type="button" class="receber-tudo" data-receber-pessoa="${esc(p.nome)}">
        Recebi tudo de ${esc(p.nome)} (deste mês)
      </button>
      ${p.totalRecebido > 0 ? `<small class="receber-ja">Já recebido neste mês: ${formatBRL(p.totalRecebido)}</small>` : ''}
    </div>`).join('') + aviso;
}

async function marcarRecebido(ids) {
  const alvo = new Set(ids);
  const agora = Timestamp.now();

  // Atualiza a tela na hora (tudo de uma vez) e grava em paralelo no banco
  const antes = (window.transactions || []).filter(t => alvo.has(t.id))
    .map(t => ({ t, owedPaid: t.owedPaid, owedPaidAt: t.owedPaidAt }));
  antes.forEach(({ t }) => { t.owedPaid = true; t.owedPaidAt = agora; });
  window.atualizarDashboard?.();

  try {
    await Promise.all(ids.map(id =>
      updateTransaction(id, { owedPaid: true, owedPaidAt: agora })
    ));
    window.showToast?.({
      type: 'success', title: 'Recebido',
      message: ids.length > 1 ? `${ids.length} compras marcadas como recebidas.` : 'Marcado como recebido.'
    });
  } catch (err) {
    // desfaz na tela se não conseguiu gravar
    antes.forEach(({ t, owedPaid, owedPaidAt }) => { t.owedPaid = owedPaid; t.owedPaidAt = owedPaidAt; });
    window.atualizarDashboard?.();
    throw err;
  }
}

export function iniciarAReceber() {
  const lista = document.getElementById('a-receber-lista');
  if (!lista || lista.dataset.bound) return;
  lista.dataset.bound = '1';

  lista.addEventListener('click', async (e) => {
    const um = e.target.closest('[data-receber-id]');
    const tudo = e.target.closest('[data-receber-pessoa]');
    try {
      if (um) {
        await marcarRecebido([um.dataset.receberId]);
      } else if (tudo) {
        const nome = tudo.dataset.receberPessoa;
        const [ano, mes] = (document.getElementById('filtro-mes')?.value || '').split('-').map(Number);
        const p = resumoAReceber().find(x => x.nome === nome);
        const ids = (p?.pendentes || []).filter(t => noMes(t, ano, mes)).map(t => t.id);
        if (ids.length) await marcarRecebido(ids);
      }
    } catch (err) {
      console.error(err);
      window.showToast?.({ type: 'error', title: 'Erro', message: 'Não foi possível atualizar.' });
    }
  });
}
