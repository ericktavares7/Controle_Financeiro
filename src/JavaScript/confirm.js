export function abrirConfirmacaoSimples({
  title = 'Confirmar ação?',
  text = 'Essa ação não poderá ser desfeita.',
  confirmText = 'Confirmar',
  cancelText = 'Cancelar',
  onConfirm,
  onCancel
}) {
  const modal = document.getElementById('modal-confirmacao');
  const titleEl = document.getElementById('confirm-title');
  const textEl = document.getElementById('confirm-text');
  const btnPrimary = document.getElementById('confirm-primary');
  const btnSecondary = document.getElementById('confirm-secondary');

  if (!modal || !titleEl || !textEl || !btnPrimary || !btnSecondary) {
    console.error('Modal de confirmação não encontrado.');
    return;
  }

  titleEl.textContent = title;
  textEl.textContent = text;

  btnPrimary.textContent = confirmText;
  btnSecondary.textContent = cancelText;

  const btnCancelBottom = document.querySelector('.confirm-cancel');

  if (btnCancelBottom) {
    btnCancelBottom.style.display = 'none';
  }

  btnPrimary.onclick = async () => {
    await onConfirm?.();
    fecharConfirmacao();
  };

  btnSecondary.onclick = () => {
    onCancel?.();
    fecharConfirmacao();
  };

  requestAnimationFrame(() => {
    modal.classList.add('active');
  });
}

export function abrirConfirmacaoParcelas({
  onDeleteAll,
  onDeleteOne
}) {
  const modal = document.getElementById('modal-confirmacao');
  const btnAll = document.getElementById('confirm-primary');
  const btnOne = document.getElementById('confirm-secondary');
  const btnCancelBottom = document.querySelector('.confirm-cancel');

  const title = document.getElementById('confirm-title');
  const text = document.getElementById('confirm-text');

  if (!modal || !btnAll || !btnOne || !title || !text) {
    console.error('Modal de confirmação não encontrado.');
    return;
  }

  title.textContent = 'Excluir dívida?';
  text.textContent = 'Essa despesa possui parcelas futuras.';

  btnOne.textContent = 'Apenas esta';
  btnAll.textContent = 'Excluir tudo';

  if (btnCancelBottom) {
    btnCancelBottom.style.display = 'block';
  }

  btnAll.onclick = async () => {
    await onDeleteAll?.();
    fecharConfirmacao();
  };

  btnOne.onclick = async () => {
    await onDeleteOne?.();
    fecharConfirmacao();
  };

  requestAnimationFrame(() => {
    modal.classList.add('active');
  });
}

// Escolha do alcance de uma edição em despesa/receita recorrente.
// Resolve com 'one' | 'next' | 'all' (ou null se fechar sem escolher).
export function escolherEscopoEdicao({ total = 0 } = {}) {
  return new Promise((resolve) => {
    const modal = document.getElementById('modal-confirmacao');
    const title = document.getElementById('confirm-title');
    const text = document.getElementById('confirm-text');
    const btnNext = document.getElementById('confirm-primary');
    const btnOne = document.getElementById('confirm-secondary');
    const btnAll = document.querySelector('.confirm-cancel');

    if (!modal || !title || !text || !btnNext || !btnOne || !btnAll) {
      resolve('one');
      return;
    }

    let resolvido = false;
    const fim = (valor) => {
      if (resolvido) return;
      resolvido = true;
      modal.removeEventListener('click', fora);
      fecharConfirmacao();
      resolve(valor);
    };
    // fechar tocando fora = cancela (não aplica nos outros meses)
    const fora = (e) => { if (e.target === modal) fim(null); };
    modal.addEventListener('click', fora);

    title.textContent = 'Aplicar a mudança em quais meses?';
    text.textContent = `Este lançamento se repete em outros ${total} mês(es). Toque fora para cancelar.`;

    btnOne.textContent = 'Apenas este mês';
    btnNext.textContent = 'Este e os próximos';
    btnNext.classList.remove('danger');
    btnAll.textContent = 'Todos os meses';
    btnAll.style.display = 'block';
    btnAll.style.border = '1px solid currentColor';
    btnAll.style.borderRadius = '14px';
    btnAll.style.padding = '12px';
    btnAll.style.width = '100%';

    btnOne.onclick = () => fim('one');
    btnNext.onclick = () => fim('next');
    btnAll.onclick = () => fim('all');

    requestAnimationFrame(() => modal.classList.add('active'));
  });
}

export function fecharConfirmacao() {
  const modal = document.getElementById('modal-confirmacao');
  modal?.classList.remove('active');

  // devolve os botões ao estado padrão (usados por outras confirmações)
  const btnPrimary = document.getElementById('confirm-primary');
  const btnCancel = document.querySelector('.confirm-cancel');
  btnPrimary?.classList.add('danger');
  if (btnCancel) {
    btnCancel.textContent = 'Cancelar';
    btnCancel.style.border = '';
    btnCancel.style.borderRadius = '';
    btnCancel.style.padding = '';
    btnCancel.style.width = '';
    btnCancel.onclick = () => fecharConfirmacao();
  }
}

export function iniciarConfirmacao() {
  const modal = document.getElementById('modal-confirmacao');

  modal?.addEventListener('click', (e) => {
    if (e.target === modal) {
      fecharConfirmacao();
    }
  });
}