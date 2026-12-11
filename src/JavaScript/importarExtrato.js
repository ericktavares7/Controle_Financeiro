import { Timestamp } from 'firebase/firestore';
import { auth } from './firebase.js';
import { setTransactionWithId } from './services/transactionService.js';
import { saveUserSettings } from './services/settingsService.js';
import { formatBRL } from './utils.js';
import { dataDaTx } from './saldoMensal.js';
import { lerLinhasExtrato, classificarMovimento } from './extratoMP.js';

const CATS_DESPESA = ['Alimentação', 'Transporte', 'Lazer', 'Moradia', 'Energia', 'Água', 'Internet', 'Saúde', 'Educação', 'Outros'];
const CATS_RECEITA = ['Salário', 'Freelance', 'Investimentos', 'Presente', 'Extra'];

let itens = [];

// Categorias que o usuário já escolheu por destinatário (ex.: "age" → Moradia)
const chaveRegra = (desc) => String(desc || '')
  .replace(/^(Pagamento com Pix|Pix enviado|Pix recebido|Pagamento de conta)\s+/i, '')
  .toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, ' ').trim();

export function carregarRegrasExtrato(settings) {
  window.regrasExtrato = settings?.regrasExtrato && typeof settings.regrasExtrato === 'object' ? settings.regrasExtrato : {};
}

function aplicarRegras(m) {
  const r = (window.regrasExtrato || {})[chaveRegra(m.desc)];
  return r && r.tipo === m.tipo && !m.ignorar ? { ...m, cat: r.cat, aviso: m.aviso || "Categoria lembrada" } : m;
}

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const $ = (id) => document.getElementById(id);
const dataBR = (iso) => iso.split('-').reverse().join('/');

async function lerPdf(arquivo) {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  pdfjs.GlobalWorkerOptions.workerSrc = new URL('pdfjs-dist/legacy/build/pdf.worker.min.mjs', import.meta.url).toString();
  const pdf = await pdfjs.getDocument({ data: new Uint8Array(await arquivo.arrayBuffer()) }).promise;
  const paginas = [];
  for (let p = 1; p <= pdf.numPages; p++) {
    const t = await (await pdf.getPage(p)).getTextContent();
    paginas.push(t.items.filter(i => i.str && i.str.trim()).map(i => ({ str: i.str, x: i.transform[4], y: i.transform[5], h: i.height })));
  }
  const linhas = lerLinhasExtrato(paginas);
  if (!linhas.length && paginas.some(pg => !pg.length)) {
    const erro = new Error('pdf-imagem');
    erro.codigo = 'imagem';
    throw erro;
  }
  return linhas;
}

// Já existe no app? (mesmo ID do Mercado Pago, ou mesmo valor/dia lançado à mão)
function marcarExistentes(lista) {
  const txs = window.transactions || [];
  const ids = new Set(txs.filter(t => t.mpId).map(t => String(t.mpId)));
  const manuais = txs.filter(t => !t.mpId && t.type !== 'adjustment');
  return lista.map(m => {
    if (m.id && ids.has(m.id)) return { ...m, jaImportado: true, marcar: false, aviso: 'Já importado antes' };
    const dia = new Date(m.data + 'T12:00:00').getTime();
    const parecido = manuais.some(t => {
      const d = dataDaTx(t);
      return d && t.type === m.tipo && Math.abs(Math.abs(Number(t.val)) - Math.abs(m.valor)) < 0.005
        && Math.abs(d.getTime() - dia) <= 36 * 3600 * 1000;
    });
    if (parecido && m.marcar) return { ...m, marcar: false, aviso: 'Parece que você já lançou este no app' };
    return m;
  });
}

function opcoes(tipo, atual) {
  return (tipo === 'income' ? CATS_RECEITA : CATS_DESPESA).map(c => `<option${c === atual ? ' selected' : ''}>${esc(c)}</option>`).join('');
}

function render() {
  const el = $('ext-lista');
  if (!el) return;
  const sel = itens.filter(i => i.marcar && !i.jaImportado);
  const entra = sel.filter(i => i.tipo === 'income').reduce((a, i) => a + Math.abs(i.valor), 0);
  const sai = sel.filter(i => i.tipo === 'expense').reduce((a, i) => a + Math.abs(i.valor), 0);

  const ocultas = itens.filter(i => i.ignorar).length;
  el.innerHTML = itens.map((i, k) => i.ignorar ? '' : `
    <div class="ext-item${i.marcar ? '' : ' ext-off'}">
      <label class="ext-check"><input type="checkbox" data-ext-chk="${k}" ${i.marcar ? 'checked' : ''} ${i.jaImportado ? 'disabled' : ''}></label>
      <div class="ext-main">
        <strong>${esc(i.desc || 'Sem descrição')}</strong>
        <small>${dataBR(i.data)}${i.aviso ? ` • <span class="ext-aviso">${esc(i.aviso)}</span>` : ''}</small>
        ${i.ignorar || i.jaImportado ? '' : `<select data-ext-cat="${k}">${opcoes(i.tipo, i.cat)}</select>`}
      </div>
      <span class="ext-val ${i.valor >= 0 ? 'ext-pos' : 'ext-neg'}">${formatBRL(i.valor)}</span>
    </div>`).join('') + (ocultas ? `<p class="rf-ajuda">${ocultas} movimentações entre as suas caixinhas do Mercado Pago foram ignoradas.</p>` : '') || '<p class="rf-vazio">Nenhuma movimentação encontrada neste PDF.</p>';

  $('ext-resumo').innerHTML = sel.length
    ? `<b>${sel.length}</b> lançamentos • entradas <b class="ext-pos">${formatBRL(entra)}</b> • saídas <b class="ext-neg">${formatBRL(sai)}</b>`
    : 'Nada selecionado.';
  const btn = $('ext-importar');
  if (btn) { btn.disabled = !sel.length; btn.textContent = sel.length ? `Importar ${sel.length} lançamentos` : 'Importar'; }
}

window.abrirImportarExtrato = function () {
  $('modal-extrato')?.classList.add('active');
  document.body.classList.add('modal-open');
  document.getElementById('menu-panel')?.classList.remove('active');
  itens = [];
  $('ext-lista').innerHTML = '';
  $('ext-resumo').textContent = '';
  $('ext-status').textContent = '';
  $('ext-arquivo').value = '';
  $('ext-importar').disabled = true;
};

window.fecharImportarExtrato = function () {
  $('modal-extrato')?.classList.remove('active');
  document.body.classList.remove('modal-open');
};

async function aoEscolherArquivo(e) {
  const arq = e.target.files?.[0];
  if (!arq) return;
  const status = $('ext-status');
  status.textContent = 'Lendo o extrato…';
  try {
    const linhas = await lerPdf(arq);
    if (!linhas.length) {
      status.textContent = 'Não encontrei movimentações. Use o "Extrato de conta" em PDF do Mercado Pago.';
      itens = []; render(); return;
    }
    itens = marcarExistentes(linhas.map(classificarMovimento).map(aplicarRegras));
    status.textContent = `${linhas.length} movimentações encontradas. Revise e confirme.`;
    render();
  } catch (err) {
    console.error('Erro ao ler PDF:', err);
    if (err.codigo === 'imagem') {
      status.textContent = 'Esse PDF é só uma imagem (sem texto), então não dá para ler. No Mercado Pago, baixe o "Extrato de conta" em PDF (Seu dinheiro → Extrato), e não o resumo "Movimentações".';
      itens = []; render(); return;
    }
    status.textContent = 'Não consegui ler esse arquivo. Baixe o extrato em PDF direto do app do Mercado Pago.';
  }
}

async function importar() {
  if (!auth.currentUser) return;
  const sel = itens.filter(i => i.marcar && !i.jaImportado);
  if (!sel.length) return;
  const btn = $('ext-importar');
  btn.disabled = true; btn.textContent = 'Importando…';
  try {
    await Promise.all(sel.map(i => {
      const d = new Date(i.data + 'T12:00:00');
      const ts = Timestamp.fromDate(d);
      const receita = i.tipo === 'income';
      return setTransactionWithId(`mp_${auth.currentUser.uid}_${i.id || (i.data + '_' + Math.abs(i.valor))}`, {
        desc: i.desc.replace(/^(Pagamento com Pix|Pix enviado|Pix recebido|Pagamento de conta)\s+/i, '') || i.desc,
        val: Math.abs(i.valor),
        type: i.tipo,
        cat: i.cat,
        ...(receita ? {} : { financialCategory: i.fin || 'essencial' }),
        paymentMethod: receita ? 'pix' : 'pix',
        purchaseDate: ts,
        createdAt: ts,
        source: 'mercadopago',
        mpId: i.id || ''
      });
    }));
    window.showToast?.({ type: 'success', title: 'Extrato importado', message: `${sel.length} lançamentos adicionados.` });
    window.fecharImportarExtrato();
    window.atualizarDashboard?.();
  } catch (err) {
    console.error('Erro ao importar:', err);
    window.showToast?.({ type: 'error', title: 'Erro ao importar', message: 'Tente novamente.' });
    btn.disabled = false; btn.textContent = 'Importar';
  }
}

document.addEventListener('change', (e) => {
  if (e.target.id === 'ext-arquivo') return aoEscolherArquivo(e);
  const chk = e.target.dataset?.extChk;
  if (chk !== undefined) { itens[chk].marcar = e.target.checked; render(); }
  const cat = e.target.dataset?.extCat;
  if (cat !== undefined) {
    const i = itens[cat];
    i.cat = e.target.value;
    // lembra para as próximas importações (mesmo destinatário)
    window.regrasExtrato = { ...(window.regrasExtrato || {}), [chaveRegra(i.desc)]: { tipo: i.tipo, cat: i.cat } };
    saveUserSettings({ regrasExtrato: window.regrasExtrato });
  }
});
document.addEventListener('click', (e) => { if (e.target.id === 'ext-importar') importar(); });
