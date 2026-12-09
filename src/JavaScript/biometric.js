// Entrada com digital / biometria do aparelho (WebAuthn).
// É um "bloqueio" do app neste aparelho: a sessão do Firebase continua a mesma,
// mas o app só abre depois que o celular confirma a digital (ou o rosto/PIN).

const CRED = uid => `bio:cred:${uid}`;
const RECUSOU = uid => `bio:no:${uid}`;
const LIBERADO = uid => `bio:ok:${uid}`;

const toB64 = buf =>
  btoa(String.fromCharCode(...new Uint8Array(buf)))
    .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

const fromB64 = s =>
  Uint8Array.from(
    atob(s.replace(/-/g, '+').replace(/_/g, '/')),
    c => c.charCodeAt(0)
  );

const aleatorio = n => crypto.getRandomValues(new Uint8Array(n));

export async function biometriaDisponivel() {
  try {
    return !!(
      window.isSecureContext &&
      window.PublicKeyCredential &&
      await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable()
    );
  } catch {
    return false;
  }
}

export const biometriaAtiva = uid => !!localStorage.getItem(CRED(uid));
export const biometriaRecusada = uid => !!localStorage.getItem(RECUSOU(uid));
export const recusarBiometria = uid => localStorage.setItem(RECUSOU(uid), '1');

export function deveBloquear(uid) {
  return biometriaAtiva(uid) && !sessionStorage.getItem(LIBERADO(uid));
}

export const marcarLiberado = uid => sessionStorage.setItem(LIBERADO(uid), '1');

export async function ativarBiometria(user) {
  const cred = await navigator.credentials.create({
    publicKey: {
      challenge: aleatorio(32),
      rp: { name: 'Finance Simplefy', id: location.hostname },
      user: {
        id: new TextEncoder().encode(user.uid),
        name: user.email || user.uid,
        displayName: user.displayName || user.email || 'Usuário'
      },
      pubKeyCredParams: [
        { type: 'public-key', alg: -7 },
        { type: 'public-key', alg: -257 }
      ],
      authenticatorSelection: {
        authenticatorAttachment: 'platform',
        userVerification: 'required',
        residentKey: 'discouraged'
      },
      timeout: 60000
    }
  });

  localStorage.setItem(CRED(user.uid), toB64(cred.rawId));
  localStorage.removeItem(RECUSOU(user.uid));
  marcarLiberado(user.uid);
}

export function desativarBiometria(uid) {
  localStorage.removeItem(CRED(uid));
  sessionStorage.removeItem(LIBERADO(uid));
}

export async function verificarBiometria(uid) {
  const id = localStorage.getItem(CRED(uid));
  if (!id) return false;

  try {
    const r = await navigator.credentials.get({
      publicKey: {
        challenge: aleatorio(32),
        rpId: location.hostname,
        allowCredentials: [{ type: 'public-key', id: fromB64(id), transports: ['internal'] }],
        userVerification: 'required',
        timeout: 60000
      }
    });
    return !!r;
  } catch {
    return false;
  }
}

const ICONE_DIGITAL = `
<svg viewBox="0 0 24 24" width="44" height="44" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
  <path d="M12 11c0 3-.5 5.5-2 8"/><path d="M8.5 20c1.5-2.2 2-5 2-8a1.5 1.5 0 0 1 3 0c0 3.2-.6 6-2 8.5"/>
  <path d="M16 19c.9-2 1.5-4.4 1.5-7a5.5 5.5 0 0 0-11 0c0 1 0 2-.2 3"/><path d="M19.5 17c.3-1.6.5-3.2.5-5a8 8 0 0 0-14.5-4.6"/>
</svg>`;

// Tela de bloqueio. Chama onLiberar() quando a digital confirmar.
export function mostrarBloqueio({ user, onLiberar, onUsarSenha }) {
  document.getElementById('bio-lock')?.remove();

  const nome = user.displayName || user.email?.split('@')[0] || 'Usuário';

  const el = document.createElement('div');
  el.id = 'bio-lock';
  el.className = 'bio-lock';
  el.innerHTML = `
    <div class="bio-card">
      <img src="/logo_finance.png" alt="" class="bio-logo">
      <h2>Olá, <span id="bio-nome"></span></h2>
      <p id="bio-msg">Confirme sua digital para entrar</p>
      <button type="button" id="bio-btn" class="bio-btn" aria-label="Entrar com a digital">${ICONE_DIGITAL}</button>
      <button type="button" id="bio-senha" class="bio-link">Usar e-mail e senha</button>
    </div>`;
  document.body.appendChild(el);
  el.querySelector('#bio-nome').textContent = nome;

  const msg = el.querySelector('#bio-msg');
  let ocupado = false;

  const tentar = async () => {
    if (ocupado) return;
    ocupado = true;
    msg.textContent = 'Confirme sua digital para entrar';
    msg.classList.remove('bio-erro');

    const ok = await verificarBiometria(user.uid);
    ocupado = false;

    if (ok) {
      marcarLiberado(user.uid);
      el.remove();
      onLiberar();
    } else {
      msg.textContent = 'Não consegui confirmar. Toque na digital para tentar de novo.';
      msg.classList.add('bio-erro');
    }
  };

  el.querySelector('#bio-btn').addEventListener('click', tentar);
  el.querySelector('#bio-senha').addEventListener('click', () => {
    el.remove();
    onUsarSenha();
  });

  tentar();
}
