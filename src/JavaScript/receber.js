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

export function renderAReceber() {
  const card = document.getElementById('a-receber-card');
  const lista = document.getElementById('a-receber-lista');
  const datalist = document.getElementById('owedby-names');

  const pessoas = resumoAReceber();

  if (datalist) {
    datalist.innerHTML = pessoas.map(p => `<option value="${esc(p.nome)}"></option>`).join('');
  }
  if (!card || !lista) return;

  const comPendencia = pessoas.filter(p => p.pendentes.length);
  if (!comPendencia.length) {
    card.hidden = true;
    lista.innerHTML = '';
    return;
  }

  card.hidden = false;
  const total = comPendencia.reduce((a, p) => a + p.totalPendente, 0);
  const totalEl = document.getElementById('a-receber-total');
  if (totalEl) totalEl.textContent = formatBRL(total);

  // Quanto sobra do mês: hoje (com tudo no cartão) e quando receberem o que é de terceiros
  const [ano, mes] = (document.getElementById('filtro-mes')?.value || '').split('-').map(Number);
  const doMes = comPendencia.flatMap(p => p.pendentes).filter(t => {
    const d = new Date(dataTx(t));
    return d.getFullYear() === ano && d.getMonth() === mes;
  }).reduce((a, t) => a + (Number(t.val) || 0), 0);
  const saldo = Number(window.saldoMesAtual) || 0;
  const proj = document.getElementById('a-receber-projecao');
  if (proj) {
    proj.innerHTML = doMes > 0 ? `
      <div><span>Sobra do mês hoje (com tudo no cartão)</span><strong>${formatBRL(saldo)}</strong></div>
      <div><span>Quando receberem ${formatBRL(doMes)} deste mês</span><strong class="receber-proj-ok">${formatBRL(saldo + doMes)}</strong></div>`
      : '';
  }

  lista.innerHTML = comPendencia.map(p => `
    <div class="receber-pessoa" data-pessoa="${esc(p.nome)}">
      <div class="receber-pessoa-head">
        <div>
          <strong>${esc(p.nome)}</strong>
          <span class="receber-sub">${p.pendentes.length} compra${p.pendentes.length > 1 ? 's' : ''} no cartão</span>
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
        Recebi tudo de ${esc(p.nome)}
      </button>
      ${p.totalRecebido > 0 ? `<small class="receber-ja">Já recebido: ${formatBRL(p.totalRecebido)}</small>` : ''}
    </div>`).join('');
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
        const p = resumoAReceber().find(x => x.nome === nome);
        if (p?.pendentes.length) await marcarRecebido(p.pendentes.map(t => t.id));
      }
    } catch (err) {
      console.error(err);
      window.showToast?.({ type: 'error', title: 'Erro', message: 'Não foi possível atualizar.' });
    }
  });
}
