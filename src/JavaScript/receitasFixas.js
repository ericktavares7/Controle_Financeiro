// Receitas fixas mensais (salário etc.): cadastradas uma vez com o dia do mês em que caem.
// O app lança a receita de cada mês sozinho; ela só entra no saldo a partir do dia.
import { Timestamp } from 'firebase/firestore';
import { auth } from './firebase.js';
import { setTransactionWithId } from './services/transactionService.js';
import { saveUserSettings } from './services/settingsService.js';
import { formatBRL } from './utils.js';
import { dataDaTx } from './saldoMensal.js';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, c => (
  { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
));

const geradas = new Set();
const ymDe = (ano, mes) => `${ano}-${String(mes + 1).padStart(2, '0')}`;

function regras() {
  return Array.isArray(window.receitasFixas) ? window.receitasFixas : [];
}

async function salvarRegras() {
  await saveUserSettings({ receitasFixas: regras() });
}

export function carregarReceitasFixas(settings) {
  window.receitasFixas = Array.isArray(settings?.receitasFixas) ? settings.receitasFixas : [];
}

// Lança a receita do mês selecionado (e só até o mês seguinte ao atual)
export async function gerarReceitasFixas(ano, mes) {
  const uid = auth.currentUser?.uid;
  if (!uid || !window.txCarregadas || !regras().length) return;

  const hoje = new Date();
  const limite = hoje.getFullYear() * 12 + hoje.getMonth() + 1;
  if (ano * 12 + mes > limite) return;

  const ym = ymDe(ano, mes);
  const ultimoDia = new Date(ano, mes + 1, 0).getDate();

  for (const r of regras()) {
    if (!r.id || !r.startYm || ym < r.startYm) continue;
    if ((r.skip || []).includes(ym)) continue;

    const chaveGerada = `${r.id}|${ym}`;
    if (geradas.has(chaveGerada)) continue;

    const jaExiste = (window.transactions || []).some(t => {
      if (t.fixedIncomeId !== r.id) return false;
      const d = dataDaTx(t);
      return ymDe(d.getFullYear(), d.getMonth()) === ym;
    });
    if (jaExiste) { geradas.add(chaveGerada); continue; }

    geradas.add(chaveGerada);
    const data = new Date(ano, mes, Math.min(Number(r.day) || 1, ultimoDia), 12, 0, 0);

    try {
      await setTransactionWithId(`rf_${uid}_${r.id}_${ym}`, {
        type: 'income',
        desc: r.desc,
        val: Number(r.val) || 0,
        cat: 'Salário',
        paymentMethod: 'debit',
        fixedIncomeId: r.id,
        purchaseDate: Timestamp.fromDate(data),
        createdAt: Timestamp.fromDate(data)
      });
    } catch (e) {
      geradas.delete(chaveGerada);
      console.error('Erro ao lançar receita fixa:', e);
    }
  }
}

// Ao excluir uma receita fixa de um mês, não lança de novo nesse mês
export async function pularReceitaFixaMes(regraId, ym) {
  const r = regras().find(x => x.id === regraId);
  if (!r) return;
  r.skip = Array.from(new Set([...(r.skip || []), ym]));
  await salvarRegras();
}
window.pularReceitaFixaMes = pularReceitaFixaMes;

/* ---------------- Tela de cadastro ---------------- */

function renderLista() {
  const el = document.getElementById('rf-lista');
  if (!el) return;
  const lista = regras();
  el.innerHTML = lista.length
    ? lista.map(r => `
      <div class="rf-item">
        <div class="rf-item-info">
          <strong>${esc(r.desc)}</strong>
          <small>Cai todo dia ${Number(r.day)} • desde ${esc(r.startYm)}</small>
        </div>
        <span class="rf-item-val">${formatBRL(r.val)}</span>
        <button type="button" class="rf-del" data-rf-del="${esc(r.id)}" aria-label="Remover">✕</button>
      </div>`).join('')
    : '<p class="rf-vazio">Nenhuma receita fixa cadastrada.</p>';
}

window.abrirReceitasFixas = function () {
  const modal = document.getElementById('modal-receitas-fixas');
  if (!modal) return;
  const [ano, mes] = (document.getElementById('filtro-mes')?.value || '').split('-').map(Number);
  const hoje = new Date();
  const inicio = document.getElementById('rf-inicio');
  if (inicio && !inicio.value) {
    inicio.value = Number.isFinite(ano) ? ymDe(ano, mes) : ymDe(hoje.getFullYear(), hoje.getMonth());
  }
  renderLista();
  modal.classList.add('active');
  document.body.classList.add('modal-open');
  document.getElementById('menu-panel')?.classList.remove('active');
};

window.fecharReceitasFixas = function () {
  document.getElementById('modal-receitas-fixas')?.classList.remove('active');
  document.body.classList.remove('modal-open');
};

window.salvarReceitaFixa = async function () {
  const desc = document.getElementById('rf-desc')?.value.trim();
  const val = Number(String(document.getElementById('rf-val')?.value || '')
    .replace(/\./g, '').replace(',', '.'));
  const day = Math.round(Number(document.getElementById('rf-dia')?.value));
  const startYm = document.getElementById('rf-inicio')?.value;

  if (!desc || !(val > 0) || !(day >= 1 && day <= 31) || !startYm) {
    window.showToast?.({
      type: 'error', title: 'Dados incompletos',
      message: 'Preencha nome, valor, dia (1 a 31) e o mês de início.'
    });
    return;
  }

  window.receitasFixas = [...regras(), {
    id: crypto.randomUUID(), desc, val, day, startYm, skip: []
  }];

  try {
    await salvarRegras();
    ['rf-desc', 'rf-val', 'rf-dia'].forEach(id => { const e = document.getElementById(id); if (e) e.value = ''; });
    renderLista();
    window.showToast?.({ type: 'success', title: 'Receita fixa salva', message: `${desc}: dia ${day}.` });
    window.atualizarDashboard?.();
  } catch (e) {
    console.error(e);
    window.showToast?.({ type: 'error', title: 'Erro', message: 'Não foi possível salvar.' });
  }
};

document.addEventListener('click', async (e) => {
  const btn = e.target.closest?.('[data-rf-del]');
  if (!btn) return;
  window.receitasFixas = regras().filter(r => r.id !== btn.dataset.rfDel);
  renderLista();
  try { await salvarRegras(); } catch (err) { console.error(err); }
});

// Edição de uma receita fixa propagada: atualiza a regra (vale para os próximos meses)
export async function atualizarRegraReceitaFixa(regraId, { desc, val, day }) {
  const r = regras().find(x => x.id === regraId);
  if (!r) return;
  if (desc) r.desc = desc;
  if (val > 0) r.val = val;
  if (day >= 1 && day <= 31) r.day = day;
  await salvarRegras();
}
