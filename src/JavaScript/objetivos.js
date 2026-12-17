// Aba "Objetivos": financiamento com cronograma, juros do ano e simulador de amortização.
import Chart from 'chart.js/auto';
import { saveUserSettings } from './services/settingsService.js';
import { formatBRL, parseValorBR, formatarValorInput } from './utils.js';
import { abrirConfirmacaoSimples } from './confirm.js';
import * as Fin from './financiamento.js';
import { resumoContrato } from './contratoImovel.js';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, c => (
  { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
));

const graficos = {};   // id -> { saldo, anos }
const simulacao = {};  // id -> { valor, ym, recorrente, modo }

const lista = () => (Array.isArray(window.objetivos) ? window.objetivos : []);
const salvar = () => saveUserSettings({ objetivos: lista() });

export function carregarObjetivos(settings) {
  window.objetivos = Array.isArray(settings?.objetivos) ? settings.objetivos : [];
  if (document.getElementById('tab-objetivos')?.classList.contains('active')) renderObjetivos();
}

function cor(nome, padrao) {
  return getComputedStyle(document.body).getPropertyValue(nome).trim() || padrao;
}

const ymAtual = () => {
  const h = new Date();
  return `${h.getFullYear()}-${String(h.getMonth() + 1).padStart(2, '0')}`;
};

/* ------------------------------ Cartões ------------------------------ */

function calcular(o) {
  const cron = Fin.gerarCronograma(o, o.extras || []);
  const pos = Fin.posicaoAtual(cron, o);
  const sem = Fin.gerarCronograma(o, []);
  const anoAtual = new Date().getFullYear();
  const jurosAno = cron.linhas.filter(l => l.ano === anoAtual).reduce((a, l) => a + l.juros, 0);
  const restantesLinhas = cron.linhas.slice(cron.linhas.length - pos.restantes);
  const jurosRestantes = restantesLinhas.reduce((a, l) => a + l.juros, 0);
  const pagarRestante = restantesLinhas.reduce((a, l) => a + l.parcela + l.extra, 0);
  return { cron, pos, sem, anoAtual, jurosAno, jurosRestantes, pagarRestante,
    juros12: Fin.jurosProximos12(cron, pos) };
}

const opcoesMes = (sel) => Fin.NOMES_MESES
  .map((n, i) => `<option value="${i + 1}"${i + 1 === sel ? ' selected' : ''}>${n}</option>`).join('');

const dataBR = (iso) => String(iso || '').split('-').reverse().join('/');
const CORES_SERIE = { sinal: 'var(--warning)', mensais: 'var(--accent)', subsidio: 'var(--success)', financiamento: 'var(--info)' };
const pctTxt = (n) => n.toFixed(2).replace('.', ',') + '%';

function resumoDoContrato(o, c) {
  if (!o.contrato) return null;
  return resumoContrato(o.contrato, {
    valor: Number(o.valor), saldoDevedor: c.pos.saldoDevedor, amortizado: c.pos.amortizado,
    pagarRestante: c.pagarRestante, linhas: c.cron.linhas.map(l => ({ ym: l.ym, parcela: l.parcela, extra: l.extra }))
  });
}

function detalheSerie(s, o, c) {
  if (s.chave === 'sinal') return s.pago ? `Pago em ${dataBR(s.data)}` : `Vence em ${dataBR(s.data)}`;
  if (s.chave === 'mensais') {
    const prox = s.proxima ? ` • próxima ${Fin.formatarYm(s.proxima.ym)}: ${formatBRL(s.proxima.valor)}` : '';
    const corr = s.correcao > 0 ? ` • estimado com correção de ${s.correcao.toLocaleString('pt-BR')}% ao ano` : '';
    const juros = s.jurosPos > 0 ? ` • inclui ${formatBRL(s.jurosPos)} de juros depois da entrega (estimativa)` : '';
    return `${s.pagas} de ${s.qtd} pagas${prox}${corr}${juros}`;
  }
  if (s.chave === 'subsidio') return s.pago ? `Liberado em ${dataBR(s.data)}` : `Previsto para ${dataBR(s.data)} • não sai do seu bolso`;
  const ini = c.cron.linhas[0];
  return `Banco • ${ini ? 'parcelas a partir de ' + Fin.formatarYm(ini.ym) : ''} • falta ${formatBRL(s.faltaValor)}`;
}

function secaoContrato(o, c, r) {
  if (!r) return '';
  const segmentos = r.series.map(s => {
    const larg = r.soma > 0 ? (s.valor / r.soma) * 100 : 0;
    const pre = s.valor > 0 ? (s.pagoValor / s.valor) * 100 : 0;
    return `<span class="ctr-seg" style="width:${larg.toFixed(3)}%;--cor:${CORES_SERIE[s.chave]}" title="${esc(s.nome)}"><i style="width:${pre.toFixed(2)}%"></i></span>`;
  }).join('');

  const linhas = r.series.map(s => {
    const status = s.chave === 'financiamento'
      ? (s.faltaValor <= 0.005 ? 'Quitado' : 'Em andamento')
      : (s.chave === 'mensais' ? (s.faltaValor <= 0.005 ? 'Quitado' : s.pagas > 0 ? 'Em andamento' : 'A começar')
        : (s.pago ? 'Pago ✓' : 'A pagar'));
    return `
      <div class="ctr-linha">
        <span class="ctr-ponto" style="background:${CORES_SERIE[s.chave]}"></span>
        <div class="ctr-info">
          <strong>${esc(s.nome)}</strong>
          <small>${esc(detalheSerie(s, o, c))}</small>
        </div>
        <div class="ctr-valores">
          <strong>${formatBRL(s.valor)}</strong>
          <small>${r.soma > 0 ? pctTxt((s.valor / r.soma) * 100) : ''} • ${status}</small>
        </div>
      </div>`;
  }).join('');

  const nota = Math.abs(r.diferenca) >= 0.5
    ? `<p class="obj-dica ctr-aviso">A soma das partes (${formatBRL(r.soma)}) difere do valor do contrato (${formatBRL(r.total)}) em ${formatBRL(Math.abs(r.diferenca))}. Confira os valores cadastrados.</p>` : '';

  return `
    <section class="ctr">
      <div class="ctr-topo">
        <span class="obj-hero-rotulo">📋 Contrato do apartamento</span>
        <strong class="ctr-total">${formatBRL(r.total)}</strong>
      </div>
      <div class="ctr-barra" role="img" aria-label="Divisão do contrato">${segmentos}</div>
      <div class="ctr-resumo">
        <div><small>Já pago</small><strong class="obj-ok">${formatBRL(r.pago)}</strong><em>${pctTxt(r.percentualPago)} do contrato</em></div>
        <div><small>Falta pagar</small><strong>${formatBRL(r.falta)}</strong><em>inclui o subsídio</em></div>
      </div>
      <div class="ctr-series">${linhas}</div>
      ${r.extras.length ? `
      <div class="ctr-extras">
        <span class="obj-hero-rotulo">Custos fora do preço do contrato</span>
        ${r.extras.map(e => `
        <div class="ctr-linha">
          <span class="ctr-ponto" style="background:${e.chave === 'obra' ? 'var(--danger)' : 'var(--warning)'}"></span>
          <div class="ctr-info">
            <strong>${esc(e.nome)}</strong>
            <small>${e.chave === 'obra'
              ? `${e.n} meses até a entrega • falta ${formatBRL(e.faltaValor)}`
              : (e.paga ? 'Já paga ✓' : 'Ainda não paga')}</small>
          </div>
          <div class="ctr-valores"><strong>${formatBRL(e.valor)}</strong></div>
        </div>`).join('')}
      </div>` : ''}
      <div class="obj-kpi obj-kpi--largo ctr-bolso">
        <small>Do seu bolso até o fim</small>
        <strong>${formatBRL(r.seuBolso)}</strong>
        <em>mensais que faltam${r.extras.length ? ' + custos extras' : ''} + todas as parcelas do banco, já com os juros${r.estimado ? ' (valores estimados)' : ''}</em>
      </div>
      ${nota}
    </section>`;
}

function cardObjetivo(o) {
  const c = calcular(o);
  const { pos, cron } = c;
  const pct = Math.min(100, Math.max(0, pos.percentualQuitado));
  const quitado = pos.restantes === 0;
  const prox = pos.proxima;
  const efetiva = Fin.taxaEfetivaAnual(o.taxaAnual, o.taxaTipo);
  const patrimonio = Number(o.valorImovel) > 0 ? Number(o.valorImovel) - pos.saldoDevedor : null;
  const rc = resumoDoContrato(o, c);

  return `
  <article class="obj-card" data-obj="${esc(o.id)}">
    <header class="obj-top">
      <div class="obj-titulo">
        <span class="obj-emoji">🏠</span>
        <div>
          <h3>${esc(o.nome)}</h3>
          <small>${o.sistema === 'PRICE' ? 'Tabela Price' : 'SAC'} • ${Number(o.taxaAnual).toLocaleString('pt-BR')}% a.a. (${efetiva.toLocaleString('pt-BR', { maximumFractionDigits: 2 })}% efetiva) • ${o.prazo} meses</small>
        </div>
      </div>
      <div class="obj-acoes">
        <button type="button" class="obj-mini" data-obj-editar="${esc(o.id)}" aria-label="Editar">✎</button>
        <button type="button" class="obj-mini" data-obj-excluir="${esc(o.id)}" aria-label="Excluir">🗑</button>
      </div>
    </header>

    ${secaoContrato(o, c, rc)}

    ${rc ? `
    <section class="obj-grafico">
      <h4>Quanto sai por mês (próximos 24 meses)</h4>
      <div class="obj-canvas"><canvas id="obj-mes-${esc(o.id)}"></canvas></div>
      <p class="obj-dica">Mensais da obra, juros de obra e parcela do banco. O subsídio é pago pelo governo e não entra aqui.</p>
    </section>` : ''}

    <section class="obj-hero">
      <span class="obj-hero-rotulo">${quitado ? 'Financiamento quitado 🎉' : (rc ? 'Financiamento do banco • falta pagar' : 'Falta pagar (saldo devedor)')}</span>
      <strong class="obj-hero-valor">${formatBRL(pos.saldoDevedor)}</strong>
      <div class="obj-barra" role="progressbar" aria-valuenow="${pct.toFixed(1)}" aria-valuemin="0" aria-valuemax="100">
        <span style="width:${pct.toFixed(2)}%"></span>
      </div>
      <div class="obj-barra-legenda">
        <span><b>${pct.toFixed(1).replace('.', ',')}%</b> já amortizado (${formatBRL(pos.amortizado)})</span>
        <span>de ${formatBRL(o.valor)}</span>
      </div>
      <div class="obj-mini-stats">
        <div><small>Parcelas pagas</small><strong>${pos.pagas} de ${cron.prazoReal}</strong></div>
        <div><small>Próxima parcela</small><strong>${prox ? formatBRL(prox.parcela) : '—'}</strong>${prox ? `<em>${Fin.formatarYm(prox.ym)}</em>` : ''}</div>
        <div><small>Quita em</small><strong>${Fin.formatarYm(cron.quitacaoYm)}</strong><em>${pos.restantes ? 'faltam ' + Fin.formatarPrazo(pos.restantes) : ''}</em></div>
      </div>
    </section>

    <section class="obj-kpis">
      <div class="obj-kpi obj-kpi--juros">
        <small>Juros em ${c.anoAtual}</small>
        <strong>${formatBRL(c.jurosAno)}</strong>
        <em>o que o banco cobra só de juros neste ano</em>
      </div>
      <div class="obj-kpi obj-kpi--juros">
        <small>Juros nos próximos 12 meses</small>
        <strong>${formatBRL(c.juros12)}</strong>
        <em>${prox && prox.parcelaBase > 0 ? Math.round((prox.juros / prox.parcelaBase) * 100) + '% da próxima parcela é só juros' : ''}</em>
      </div>
      <div class="obj-kpi">
        <small>Juros que ainda vai pagar</small>
        <strong>${formatBRL(c.jurosRestantes)}</strong>
        <em>até o fim do contrato</em>
      </div>
      <div class="obj-kpi">
        <small>Ainda vai desembolsar</small>
        <strong>${formatBRL(c.pagarRestante)}</strong>
        <em>${pos.saldoDevedor > 0 ? (c.pagarRestante / pos.saldoDevedor).toFixed(2).replace('.', ',') + '× o saldo devedor' : ''}</em>
      </div>
      ${patrimonio !== null ? `
      <div class="obj-kpi obj-kpi--ok obj-kpi--largo">
        <small>Seu patrimônio no imóvel</small>
        <strong>${formatBRL(patrimonio)}</strong>
        <em>${formatBRL(o.valorImovel)} (valor do imóvel) − ${formatBRL(pos.saldoDevedor)} (o que falta pagar)</em>
      </div>` : ''}
    </section>

    <section class="obj-grafico">
      <h4>Quanto você ainda deve ao longo do tempo</h4>
      <div class="obj-canvas"><canvas id="obj-saldo-${esc(o.id)}"></canvas></div>
      <p class="obj-dica" id="obj-saldo-legenda-${esc(o.id)}">Linha cheia: contrato atual${(o.extras || []).length ? ' (com suas amortizações)' : ''}.</p>
    </section>

    <section class="obj-grafico">
      <h4>Juros × amortização por ano</h4>
      <div class="obj-canvas"><canvas id="obj-anos-${esc(o.id)}"></canvas></div>
      <p class="obj-dica">Veja como no começo quase tudo é juros — por isso amortizar cedo vale tanto.</p>
    </section>

    <section class="obj-sim" data-sim="${esc(o.id)}">
      <h4>💡 E se eu amortizar?</h4>
      <div class="obj-sim-form">
        <label>Quanto vou amortizar (R$)
          <input type="text" inputmode="decimal" data-sim-campo="valor" placeholder="Ex.: 20.000,00">
        </label>
        <label>Repetição
          <select data-sim-campo="recorrente">
            <option value="no">Só uma vez</option>
            <option value="yes">Todo mês</option>
            <option value="ano">Todo ano (13º + PIS)</option>
          </select>
        </label>
        <label>A partir de
          <input type="month" data-sim-campo="ym" value="${ymAtual()}">
        </label>
        <label>Efeito
          <select data-sim-campo="modo">
            <option value="prazo">Terminar antes (parcela igual)</option>
            <option value="parcela">Parcela menor (mesmo prazo)</option>
          </select>
        </label>
      </div>
      <div class="obj-sim-anual" data-sim-anual hidden>
        <p class="obj-dica">Todo ano, no mês escolhido, você usa o 13º e o saldo do PIS para amortizar — até quitar.</p>
        <div class="obj-sim-form">
          <label>13º salário por ano (R$)
            <input type="text" inputmode="decimal" data-sim-campo="decimo" placeholder="Ex.: 4.500,00">
          </label>
          <label>Mês em que cai o 13º
            <select data-sim-campo="mesDecimo">${opcoesMes(12)}</select>
          </label>
          <label>PIS por ano (R$)
            <input type="text" inputmode="decimal" data-sim-campo="pis" placeholder="Ex.: 1.500,00">
          </label>
          <label>Mês em que cai o PIS
            <select data-sim-campo="mesPis">${opcoesMes(2)}</select>
          </label>
        </div>
      </div>
      <div class="obj-sim-res" id="obj-sim-res-${esc(o.id)}"></div>
      <button type="button" class="obj-btn-registrar" data-sim-registrar="${esc(o.id)}" hidden>
        Registrar essa amortização no financiamento
      </button>
    </section>

    ${(o.extras || []).length ? `
    <section class="obj-extras">
      <h4>Amortizações registradas</h4>
      ${(o.extras || []).map(e => `
        <div class="obj-extra">
          <div><strong>${formatBRL(e.valor)}${e.anual ? ' por ano' : e.recorrente ? ' por mês' : ''}${e.rotulo ? ' (' + esc(e.rotulo) + ')' : ''}</strong>
            <small>${e.anual ? `todo ${Fin.NOMES_MESES[(Number(e.mes) || 1) - 1]}, a partir de` : e.recorrente ? 'a partir de' : 'em'} ${Fin.formatarYm(e.ym)} • ${e.modo === 'parcela' ? 'reduz a parcela' : 'reduz o prazo'}</small></div>
          <button type="button" class="obj-mini" data-extra-del="${esc(o.id)}|${esc(e.id)}" aria-label="Remover">✕</button>
        </div>`).join('')}
    </section>` : ''}

    <footer class="obj-rodape">Cálculo com juros compostos mensais, sem TR/correção monetária${Number(o.seguroMensal) > 0 ? ` e com ${formatBRL(o.seguroMensal)}/mês de seguros e taxas` : ''}. Os valores do seu banco podem variar um pouco.</footer>
  </article>`;
}

/* ------------------------------ Gráficos ------------------------------ */

function opcoesBase(prefixo = 'R$ ') {
  const texto = cor('--txt-secundario', '#B0AEA5');
  const grade = cor('--border-color', '#3a3935');
  return {
    responsive: true,
    maintainAspectRatio: false,
    interaction: { mode: 'index', intersect: false },
    plugins: {
      datalabels: { display: false },
      legend: { labels: { color: texto, boxWidth: 10, boxHeight: 10, usePointStyle: true } },
      tooltip: {
        callbacks: { label: (ctx) => ` ${ctx.dataset.label}: ${formatBRL(ctx.parsed.y)}` }
      }
    },
    scales: {
      x: {
        ticks: {
          color: texto, maxTicksLimit: 7, maxRotation: 0, autoSkipPadding: 18,
          callback(valor) {
            const l = String(this.getLabelForValue(valor));
            return l.includes('/') ? l.split('/')[1] : l;
          }
        },
        grid: { display: false }
      },
      y: {
        ticks: {
          color: texto, maxTicksLimit: 5,
          callback: (v) => prefixo + (Math.abs(v) >= 1000 ? (v / 1000).toLocaleString('pt-BR') + 'k' : v)
        },
        grid: { color: grade }
      }
    }
  };
}

function serieSaldo(o, cron) {
  return [Number(o.valor), ...cron.linhas.map(l => l.saldo)];
}

function desenharGraficos(o) {
  const c = calcular(o);
  const id = o.id;
  graficos[id]?.saldo?.destroy();
  graficos[id]?.anos?.destroy();
  graficos[id]?.mes?.destroy();
  graficos[id] = {};

  const cSaldo = document.getElementById(`obj-saldo-${id}`);
  const cAnos = document.getElementById(`obj-anos-${id}`);
  if (!cSaldo || !cAnos) return;

  const labels = ['Início', ...c.cron.linhas.map(l => Fin.formatarYm(l.ym))];
  const accent = cor('--accent', '#D97757');

  graficos[id].saldo = new Chart(cSaldo, {
    type: 'line',
    data: {
      labels,
      datasets: [
        { label: 'Contrato atual', data: serieSaldo(o, c.cron), borderColor: accent,
          backgroundColor: accent + '22', fill: true, pointRadius: 0, borderWidth: 2.5, tension: 0.15 },
        { label: 'Com a amortização simulada', data: [], borderColor: cor('--success', '#22C55E'),
          borderDash: [6, 5], pointRadius: 0, borderWidth: 2.5, tension: 0.15, hidden: true }
      ]
    },
    options: opcoesBase()
  });

  const anos = Fin.porAno(c.cron);
  graficos[id].anos = new Chart(cAnos, {
    type: 'bar',
    data: {
      labels: anos.map(a => String(a.ano)),
      datasets: [
        { label: 'Juros', data: anos.map(a => a.juros), backgroundColor: cor('--danger', '#F0384A'), borderRadius: 4 },
        { label: 'Amortização', data: anos.map(a => a.amort), backgroundColor: cor('--info', '#5B9BFF'), borderRadius: 4 }
      ]
    },
    options: {
      ...opcoesBase(),
      scales: { ...opcoesBase().scales, x: { ...opcoesBase().scales.x, stacked: true, ticks: { ...opcoesBase().scales.x.ticks, maxTicksLimit: 8 } }, y: { ...opcoesBase().scales.y, stacked: true } }
    }
  });

  const rc = resumoDoContrato(o, c);
  const cMes = document.getElementById(`obj-mes-${id}`);
  if (rc && cMes) {
    const base = opcoesBase();
    graficos[id].mes = new Chart(cMes, {
      type: 'bar',
      data: {
        labels: rc.meses.map(m => Fin.formatarYm(m.ym)),
        datasets: [
          { label: 'Mensais da obra', data: rc.meses.map(m => m.mensais), backgroundColor: accent, borderRadius: 4 },
          { label: 'Juros de obra', data: rc.meses.map(m => m.obra), backgroundColor: cor('--warning', '#F5A524'), borderRadius: 4 },
          { label: 'Parcela do banco', data: rc.meses.map(m => m.banco), backgroundColor: cor('--info', '#5B9BFF'), borderRadius: 4 }
        ]
      },
      options: { ...base, scales: { ...base.scales, x: { ...base.scales.x, stacked: true, ticks: { ...base.scales.x.ticks, maxTicksLimit: 5, callback(v) { return String(this.getLabelForValue(v)); } } }, y: { ...base.scales.y, stacked: true } } }
    });
  }

  renderSimulacao(o);
}

/* ----------------------------- Simulador ----------------------------- */

function lerSimulacao(raiz) {
  const g = (n) => raiz.querySelector(`[data-sim-campo="${n}"]`);
  const modo = g('modo')?.value === 'parcela' ? 'parcela' : 'prazo';
  const ym = g('ym')?.value || ymAtual();
  const rep = g('recorrente')?.value || 'no';

  const extras = [];
  if (rep === 'ano') {
    const decimo = parseValorBR(g('decimo')?.value);
    const pis = parseValorBR(g('pis')?.value);
    if (decimo > 0) extras.push({ ym, valor: decimo, modo, anual: true, mes: Number(g('mesDecimo')?.value) || 12, rotulo: '13º' });
    if (pis > 0) extras.push({ ym, valor: pis, modo, anual: true, mes: Number(g('mesPis')?.value) || 2, rotulo: 'PIS' });
  } else {
    const valor = parseValorBR(g('valor')?.value);
    if (valor > 0) extras.push({ ym, valor, modo, recorrente: rep === 'yes' });
  }
  return { rep, modo, extras };
}

function renderSimulacao(o) {
  const raiz = document.querySelector(`[data-sim="${o.id}"]`);
  const res = document.getElementById(`obj-sim-res-${o.id}`);
  const btn = raiz?.querySelector('[data-sim-registrar]');
  if (!raiz || !res) return;

  const h = lerSimulacao(raiz);
  simulacao[o.id] = h;

  // "Todo ano": mostra 13º e PIS; senão, o campo de valor único
  const anual = h.rep === 'ano';
  raiz.querySelector('[data-sim-anual]').hidden = !anual;
  const campoValor = raiz.querySelector('[data-sim-campo="valor"]')?.closest('label');
  if (campoValor) campoValor.hidden = anual;

  const graf = graficos[o.id]?.saldo;

  if (!h.extras.length) {
    res.innerHTML = `<p class="obj-sim-dica">${anual
      ? 'Digite o valor do 13º e/ou do PIS para ver em quanto tempo você quita.'
      : 'Digite um valor para ver quanto você economiza em juros e quanto tempo ganha.'}</p>`;
    if (btn) btn.hidden = true;
    if (graf) { graf.data.datasets[1].hidden = true; graf.update(); }
    return;
  }

  const extras = o.extras || [];
  const s = Fin.simularAmortizacao(o, extras, h.extras);
  const atual = calcular(o);
  const idxProx = atual.cron.linhas.length - atual.pos.restantes;
  // Parcela menor: a mudança só vale a partir do mês seguinte à primeira amortização,
  // então comparamos nesse ponto (e daqui a 3 anos), não com a parcela de agora
  const jPrimeira = s.simulado.linhas.findIndex((l, i) => l.extra > (atual.cron.linhas[i]?.extra || 0));
  const jNova = Math.min(Math.max(jPrimeira + 1, idxProx), s.simulado.linhas.length - 1);
  const parcelaNova = h.modo === 'parcela' && jPrimeira >= 0
    ? s.simulado.linhas[jNova]?.parcela
    : s.simulado.linhas[idxProx]?.parcela;
  const parcelaNovaAtual = atual.cron.linhas[jNova]?.parcela;
  const j3 = idxProx + 36;
  const em3 = h.modo === 'parcela' && s.simulado.linhas[j3] && atual.cron.linhas[j3]
    ? `Em ${Fin.formatarYm(s.simulado.linhas[j3].ym)}: ${formatBRL(s.simulado.linhas[j3].parcela)} (sem amortizar: ${formatBRL(atual.cron.linhas[j3].parcela)})`
    : '';
  const totalAmortizado = s.simulado.linhas.reduce((a, l) => a + l.extra, 0) - atual.cron.linhas.reduce((a, l) => a + l.extra, 0);
  const porReal = totalAmortizado > 0 ? s.economiaJuros / totalAmortizado : 0;
  const boa = s.economiaJuros > 0;
  const porAno = h.extras.filter(e => e.anual).reduce((a, e) => a + e.valor, 0);
  const anosParaQuitar = Math.max(0, s.simulado.prazoReal - atual.pos.pagas) / 12; // daqui para frente

  res.innerHTML = `
    <div class="obj-sim-tiles">
      <div class="obj-tile obj-tile--ok">
        <small>💰 Você economiza em juros</small>
        <strong>${formatBRL(s.economiaJuros)}</strong>
        <em>${boa ? `Cada R$ 1 amortizado economiza R$ ${porReal.toFixed(2).replace('.', ',')}` : ''}</em>
      </div>
      <div class="obj-tile">
        <small>⏱ ${anual ? 'Você quita em' : 'Termina antes'}</small>
        <strong>${anual ? Fin.formatarYm(s.novaQuitacaoYm) : (s.mesesAMenos > 0 ? Fin.formatarPrazo(s.mesesAMenos) : 'Mesmo prazo')}</strong>
        <em>${anual
          ? `${s.mesesAMenos > 0 ? Fin.formatarPrazo(s.mesesAMenos) + ' antes do contrato (' + Fin.formatarYm(s.atual.quitacaoYm) + ')' : 'no prazo do contrato'}`
          : `quita em ${Fin.formatarYm(s.novaQuitacaoYm)} (antes: ${Fin.formatarYm(s.atual.quitacaoYm)})`}</em>
      </div>
      <div class="obj-tile">
        <small>📉 ${h.modo === 'parcela' ? 'Parcela depois de amortizar' : 'Parcela'}</small>
        <strong>${formatBRL(parcelaNova ?? 0)}</strong>
        <em>${h.modo === 'parcela' && jPrimeira >= 0
          ? `a partir de ${Fin.formatarYm(s.simulado.linhas[jNova].ym)} (sem amortizar: ${formatBRL(parcelaNovaAtual ?? 0)})${em3 ? '<br>' + em3 : ''}`
          : 'continua igual'}</em>
      </div>
    </div>
    <div class="obj-comp">
      <div class="obj-comp-col">
        <small>Sem amortizar</small>
        <strong>${formatBRL(s.atual.totalPago)}</strong>
        <em>total pago até quitar (${Fin.formatarYm(s.atual.quitacaoYm)})</em>
      </div>
      <div class="obj-comp-col obj-comp-col--ok">
        <small>Amortizando</small>
        <strong>${formatBRL(s.simulado.totalPago)}</strong>
        <em>total pago até quitar (${Fin.formatarYm(s.novaQuitacaoYm)})</em>
      </div>
      <p class="obj-comp-dif">${s.atual.totalPago - s.simulado.totalPago > 0.005
        ? `Você paga <b class="obj-ok">${formatBRL(s.atual.totalPago - s.simulado.totalPago)}</b> a menos no final`
        : 'Sem diferença no total pago'}</p>
    </div>
    <p class="obj-sim-resumo">
      ${porAno > 0 ? `Você usa <b>${formatBRL(porAno)}</b> por ano (13º + PIS) • ` : ''}Total que você coloca a mais: <b>${formatBRL(totalAmortizado)}</b>${anual ? ` em ${anosParaQuitar.toFixed(1).replace('.', ',')} anos` : ''}<br>
      Total de juros do contrato: <b>${formatBRL(s.atual.totalJuros)}</b> → <b class="obj-ok">${formatBRL(s.simulado.totalJuros)}</b>
    </p>`;

  if (btn) btn.hidden = false;

  if (graf) {
    const serie = serieSaldo(o, s.simulado);
    const alvo = graf.data.labels.length;
    while (serie.length < alvo) serie.push(0);
    graf.data.datasets[1].data = serie;
    graf.data.datasets[1].hidden = false;
    graf.update();
  }
}

/* ------------------------------ Tela ------------------------------ */

export function renderObjetivos() {
  const el = document.getElementById('obj-lista');
  if (!el) return;

  Object.values(graficos).forEach(g => { g?.saldo?.destroy(); g?.anos?.destroy(); g?.mes?.destroy(); });

  if (!lista().length) {
    el.innerHTML = `
      <div class="obj-vazio">
        <div class="obj-vazio-emoji">🏠</div>
        <h3>Acompanhe seu financiamento</h3>
        <p>Cadastre o financiamento do apartamento e veja quanto falta pagar, quanto vai de juros por ano e quanto você economiza se amortizar.</p>
        <button type="button" class="obj-add-btn" onclick="window.abrirNovoObjetivo()">+ Adicionar financiamento</button>
      </div>`;
    return;
  }

  el.innerHTML = lista().map(cardObjetivo).join('');
  lista().forEach(desenharGraficos);
}
window.renderObjetivos = renderObjetivos;

/* --------------------------- Cadastro / edição --------------------------- */

const campo = (id) => document.getElementById(id);

window.abrirNovoObjetivo = function (id = null) {
  const modal = campo('modal-objetivo');
  if (!modal) return;
  const o = id ? lista().find(x => x.id === id) : null;

  campo('obj-id').value = o?.id || '';
  campo('obj-titulo-modal').textContent = o ? 'Editar financiamento' : 'Novo financiamento';
  campo('obj-nome').value = o?.nome || 'Financiamento do apartamento';
  campo('obj-valor').value = o ? formatarValorInput(o.valor) : '';
  campo('obj-taxa').value = o ? String(o.taxaAnual).replace('.', ',') : '';
  campo('obj-taxa-tipo').value = o?.taxaTipo || 'nominal';
  campo('obj-prazo').value = o?.prazo || '';
  campo('obj-sistema').value = o?.sistema || 'SAC';
  campo('obj-inicio').value = o?.primeiraParcela || ymAtual();
  campo('obj-dia').value = o?.diaVencimento || 5;
  campo('obj-seguro').value = o?.seguroMensal ? formatarValorInput(o.seguroMensal) : '';
  campo('obj-imovel').value = o?.valorImovel ? formatarValorInput(o.valorImovel) : '';

  const k = o?.contrato || {};
  const dinheiro = (v) => (v > 0 ? formatarValorInput(v) : '');
  campo('obj-c-total').value = dinheiro(k.total);
  campo('obj-c-sinal-valor').value = dinheiro(k.sinal?.valor);
  campo('obj-c-sinal-data').value = k.sinal?.data || '';
  campo('obj-c-mens-valor').value = dinheiro(k.mensais?.valor);
  campo('obj-c-mens-qtd').value = k.mensais?.qtd || '';
  campo('obj-c-mens-inicio').value = k.mensais?.inicio || '';
  campo('obj-c-mens-corr').value = k.mensais?.correcao ? String(k.mensais.correcao).replace('.', ',') : '';
  campo('obj-c-sub-valor').value = dinheiro(k.subsidio?.valor);
  campo('obj-c-sub-data').value = k.subsidio?.data || '';
  campo('obj-c-entrega').value = k.entrega || '';
  campo('obj-c-jpos').value = k.jurosPos != null ? String(k.jurosPos).replace('.', ',') : (o?.contrato ? '' : '1');
  campo('obj-c-fin-data').value = k.financiamentoData || '';
  campo('obj-c-obra').value = dinheiro(k.obra);
  campo('obj-c-corret').value = dinheiro(k.corretagem?.valor);
  campo('obj-c-corret-paga').value = k.corretagem?.paga ? 'sim' : 'nao';
  campo('obj-contrato-det').open = !!o?.contrato;

  modal.classList.add('active');
  document.body.classList.add('modal-open');
  document.getElementById('menu-panel')?.classList.remove('active');
};

window.fecharModalObjetivo = function () {
  campo('modal-objetivo')?.classList.remove('active');
  document.body.classList.remove('modal-open');
};

window.salvarObjetivo = async function () {
  const dados = {
    nome: campo('obj-nome').value.trim() || 'Financiamento',
    valor: parseValorBR(campo('obj-valor').value),
    taxaAnual: parseValorBR(campo('obj-taxa').value),
    taxaTipo: campo('obj-taxa-tipo').value,
    prazo: Math.round(Number(campo('obj-prazo').value)),
    sistema: campo('obj-sistema').value,
    primeiraParcela: campo('obj-inicio').value,
    diaVencimento: Math.round(Number(campo('obj-dia').value)) || 5,
    seguroMensal: parseValorBR(campo('obj-seguro').value),
    valorImovel: parseValorBR(campo('obj-imovel').value)
  };

  // contrato com a construtora (opcional)
  const k = {
    total: parseValorBR(campo('obj-c-total').value),
    sinal: { valor: parseValorBR(campo('obj-c-sinal-valor').value), data: campo('obj-c-sinal-data').value },
    mensais: {
      valor: parseValorBR(campo('obj-c-mens-valor').value),
      qtd: Math.round(Number(campo('obj-c-mens-qtd').value)) || 0,
      inicio: campo('obj-c-mens-inicio').value,
      correcao: parseValorBR(campo('obj-c-mens-corr').value)
    },
    subsidio: { valor: parseValorBR(campo('obj-c-sub-valor').value), data: campo('obj-c-sub-data').value },
    entrega: campo('obj-c-entrega').value,
    jurosPos: parseValorBR(campo('obj-c-jpos').value),
    financiamentoData: campo('obj-c-fin-data').value,
    obra: parseValorBR(campo('obj-c-obra').value),
    corretagem: { valor: parseValorBR(campo('obj-c-corret').value), paga: campo('obj-c-corret-paga').value === 'sim' }
  };
  const temContrato = k.total > 0 || k.sinal.valor > 0 || k.mensais.valor > 0 || k.subsidio.valor > 0 || k.corretagem.valor > 0;
  const incompleto = (k.sinal.valor > 0 && !k.sinal.data) || (k.subsidio.valor > 0 && !k.subsidio.data)
    || (k.mensais.valor > 0 && (!k.mensais.qtd || !k.mensais.inicio));
  if (temContrato && k.obra > 0 && (!k.entrega || !k.financiamentoData)) {
    window.showToast?.({
      type: 'error', title: 'Juros de obra',
      message: 'Para calcular os juros de obra, informe a previsão de entrega e o vencimento do financiamento.'
    });
    return;
  }
  if (temContrato && incompleto) {
    window.showToast?.({
      type: 'error', title: 'Contrato incompleto',
      message: 'Informe a data do sinal e do subsídio, e a quantidade e o primeiro vencimento das mensais.'
    });
    return;
  }
  dados.contrato = temContrato ? k : null;

  if (!(dados.valor > 0) || !(dados.prazo >= 1 && dados.prazo <= 480) || dados.taxaAnual < 0 || !dados.primeiraParcela) {
    window.showToast?.({
      type: 'error', title: 'Dados incompletos',
      message: 'Informe valor financiado, taxa de juros, prazo (1 a 480 meses) e a primeira parcela.'
    });
    return;
  }

  const id = campo('obj-id').value;
  if (id) {
    window.objetivos = lista().map(o => o.id === id ? { ...o, ...dados } : o);
  } else {
    window.objetivos = [...lista(), { id: crypto.randomUUID(), tipo: 'financiamento', ...dados, extras: [] }];
  }

  try {
    await salvar();
    window.fecharModalObjetivo();
    renderObjetivos();
    window.showToast?.({ type: 'success', title: 'Salvo', message: 'Financiamento atualizado.' });
  } catch (e) {
    console.error(e);
    window.showToast?.({ type: 'error', title: 'Erro', message: 'Não foi possível salvar.' });
  }
};

/* --------------------------- Eventos da aba --------------------------- */

document.addEventListener('click', async (e) => {
  const ed = e.target.closest?.('[data-obj-editar]');
  const ex = e.target.closest?.('[data-obj-excluir]');
  const reg = e.target.closest?.('[data-sim-registrar]');
  const del = e.target.closest?.('[data-extra-del]');

  if (ed) { window.abrirNovoObjetivo(ed.dataset.objEditar); return; }

  if (ex) {
    const id = ex.dataset.objExcluir;
    abrirConfirmacaoSimples({
      title: 'Excluir financiamento?',
      text: 'Ele some da aba Objetivos. Seus lançamentos de despesas não são afetados.',
      confirmText: 'Excluir',
      cancelText: 'Cancelar',
      onConfirm: async () => {
        window.objetivos = lista().filter(o => o.id !== id);
        await salvar();
        renderObjetivos();
      }
    });
    return;
  }

  if (reg) {
    const id = reg.dataset.simRegistrar;
    const h = simulacao[id];
    if (!h || !h.extras?.length) return;
    window.objetivos = lista().map(o => o.id === id
      ? { ...o, extras: [...(o.extras || []), ...h.extras.map(x => ({ id: crypto.randomUUID(), ...x }))] } : o);
    try {
      await salvar();
      renderObjetivos();
      window.showToast?.({ type: 'success', title: 'Amortização registrada', message: 'O cronograma foi atualizado.' });
    } catch (err) {
      console.error(err);
      window.showToast?.({ type: 'error', title: 'Erro', message: 'Não foi possível salvar.' });
    }
    return;
  }

  if (del) {
    const [oid, eid] = del.dataset.extraDel.split('|');
    window.objetivos = lista().map(o => o.id === oid
      ? { ...o, extras: (o.extras || []).filter(x => x.id !== eid) } : o);
    try { await salvar(); } catch (err) { console.error(err); }
    renderObjetivos();
  }
});

['input', 'change'].forEach(tipo => {
  document.addEventListener(tipo, (e) => {
    const raiz = e.target.closest?.('[data-sim]');
    if (!raiz || !e.target.dataset.simCampo) return;
    const o = lista().find(x => x.id === raiz.dataset.sim);
    if (o) renderSimulacao(o);
  });
});
