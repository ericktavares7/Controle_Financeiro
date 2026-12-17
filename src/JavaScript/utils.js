export const formatBRL = (v) =>
  Number(v || 0).toLocaleString('pt-BR', {
    style: 'currency',
    currency: 'BRL'
  });

export const formatDate = (date) => {
  if (!date) return '--/--/--';

  const d =
    date?.toDate
      ? date.toDate()
      : date instanceof Date
        ? date
        : new Date(date);

  return d.toLocaleDateString('pt-BR');
};

export function calcularDataFatura(dataCompra, fechamento, vencimento) {
  const data = new Date(dataCompra);

  let ano = data.getFullYear();
  let mes = data.getMonth();

  if (data.getDate() > fechamento) {
    mes += 1;
  }

  return new Date(ano, mes, vencimento);
}

export function getMesSelecionado() {
  const select = document.getElementById('filtro-mes');

  if (!select) {
    const hoje = new Date();

    return {
      ano: hoje.getFullYear(),
      mes: hoje.getMonth()
    };
  }

  const [ano, mes] = select.value.split('-').map(Number);

  return { ano, mes };
}

// Converte o que a pessoa digitou em número, aceitando "34,45", "34.45", "1.234,56" e "1234.5"
export function parseValorBR(entrada) {
  if (typeof entrada === 'number') return Math.round(entrada * 100) / 100 || 0;

  let s = String(entrada ?? '').trim().replace(/[^\d.,-]/g, '');
  if (!s) return 0;

  const negativo = s.startsWith('-');
  s = s.replace(/-/g, '');

  let n;
  if (s.includes(',')) {
    // vírgula é o decimal; pontos são separador de milhar
    n = s.replace(/\./g, '').replace(',', '.');
  } else if (s.includes('.')) {
    const partes = s.split('.');
    const ultimo = partes[partes.length - 1];
    const decimal = partes.length === 2 && (ultimo.length !== 3 || partes[0] === '0');
    n = decimal ? s : s.replace(/\./g, '');
  } else {
    n = s;
  }

  const valor = Math.round(Number(n) * 100) / 100;
  if (Number.isNaN(valor)) return 0;
  return negativo ? -valor : valor;
}

// Valor para colocar num campo de edição: sempre com 2 casas e vírgula (34,45)
export function formatarValorInput(valor) {
  const n = Number(valor);
  if (!Number.isFinite(n)) return '';
  return n.toFixed(2).replace('.', ',');
}

// Ao sair do campo de dinheiro, deixa no formato 1.234,56
const CAMPOS_DINHEIRO = ['input-val', 'edit-tx-val', 'rf-val', 'fixed-bill-value', 'ajuste-saldo-input', 'obj-valor', 'obj-seguro', 'obj-imovel', 'obj-c-total', 'obj-c-sinal-valor', 'obj-c-mens-valor', 'obj-c-sub-valor', 'obj-c-obra', 'obj-c-corret'];
document.addEventListener('focusout', (e) => {
  const el = e.target;
  if (!el || !CAMPOS_DINHEIRO.includes(el.id) || !String(el.value).trim()) return;
  el.value = parseValorBR(el.value).toLocaleString('pt-BR', {
    minimumFractionDigits: 2, maximumFractionDigits: 2
  });
});
