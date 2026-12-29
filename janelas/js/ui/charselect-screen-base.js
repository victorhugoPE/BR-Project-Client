// Tela de seleção de personagem (cliente) — substitui o antigo painel 2D azul.
//
//  - janela "PERSONAGEM" (canto sup. esq.): nome (select), classe, losango de nível
//    + barras CP/HP/MP no visual da StatusWnd, barra de EXP real, SP e Karma;
//  - centro: o personagem escolhido em 3D (renderer próprio), parado sobre uma
//    placa em losango, com o nome flutuando acima da cabeça;
//  - janela "PERSONAGENS" (coluna esquerda, sob a PERSONAGEM): cartões empilhados
//    na vertical (padrão de janela .brpc-wnd: translúcida em repouso);
//  - dica + INICIAR no centro inferior, sob o palco do 3D;
//  - arrastar no palco gira o modelo; roda do mouse / pinça dão zoom até o busto;
//  - botões Criar / Excluir (ou Restaurar) / Sair (embaixo à direita).
//  - Excluir abre confirmação; personagem com exclusão pendente (deleteSeconds > 0)
//    mostra o prazo, troca Excluir por Restaurar e não pode entrar.
//
// Uso: const h = openCharSelectScreen({ chars, selectedSlot, onEnter, onCreate, onExit,
//   onDelete(slot), onRestore(slot) });
// h.deleteResult(msg) / h.restoreResult(msg) recebem o retorno do gateway; h.getSelectedSlot().
// h.remove() fecha e libera o WebGL. Estilos em style.css (#charsel-overlay).
//
// Dados opcionais do gateway (chars[i]): curHp, curMp, maxHp, maxMp, sp, exp, karma
// e paperdoll {head,rhand,lhand,gloves,chest,legs,feet,lrhand,hair,face}. Sem eles
// (gateway antigo) as barras ficam cheias com "—", o EXP mostra "—" e o modelo vai
// sem equipamento. O CP não é enviado na seleção: a barra CP fica cheia, sem número.

import { Character } from '../character.js';
import { getModelIdForChar } from '../character-class.js';
import {
  GAUGES, createLevelBadge, createGauge, setGauge, loadExpTable, expFraction,
} from './statuswnd.js';
import { applyWndStandard } from './wnd-standard.js';
import { createFullscreenButton } from './mobile-controls.js';
import {
  REQUEST_TIMEOUT_MS, STAGE_YAW, el, isTouchDevice, ensureLandscapeOnTouch, loadClassNames,
  makeWindow, buildStageDom, createStage,
} from './cs-common.js';

const MAX_SLOTS = 7;
const NO_VALUE = '—';
// Dias até a exclusão definitiva. DEVE bater com o DeleteCharAfterDays do servidor (=7, confirmado).
const DELETE_DAYS = 7;
// Motivos de charDeleteResult{ok:false}: inteiros do servidor e strings do gateway.
const RETRY_LATER = 'Não foi possível concluir agora. Tente novamente.';
const DELETE_REASONS = {
  1: 'Falha ao excluir o personagem.',
  2: 'Você não pode excluir um membro de clã. Saia do clã primeiro.',
  3: 'Líderes de clã não podem ser excluídos. Dissolva o clã ou transfira a liderança.',
  not_ready: RETRY_LATER, bad_slot: RETRY_LATER, in_progress: RETRY_LATER,
};
const DELETE_REASON_DEFAULT = DELETE_REASONS[1];
function fmtRemaining(sec) {
  const m = Math.max(0, Math.floor(sec / 60));
  const d = Math.floor(m / 1440), h = Math.floor((m % 1440) / 60), mi = m % 60;
  if (d > 0) return `${d}d ${h}h`;
  return h > 0 ? `${h}h ${mi}min` : `${mi}min`;
}
const isPending = c => Number(c.deleteSeconds) > 0;

const fmt = n => (n == null || Number.isNaN(Number(n)) ? NO_VALUE : Number(n).toLocaleString('en-US'));

export function openCharSelectScreen({
  chars, selectedSlot, onEnter, onCreate, onExit, onDelete, onRestore,
}) {
  ensureLandscapeOnTouch();
  let selected = Math.max(0, chars.findIndex((c, i) => (c.slot ?? i) === selectedSlot));
  let busy = false;       // pedido de excluir/restaurar em andamento
  let closed = false;
  let entered = false;

  const root = el('div');
  root.id = 'charsel-overlay';
  const { canvas, nameTag, loading } = buildStageDom(root);

  // Só celular/touch: botões maiores (CSS .cs-touch) e o mesmo botão de tela cheia do jogo, no canto sup. direito.
  let fullscreenBtn = null;
  if (isTouchDevice()) {
    root.classList.add('cs-touch');
    fullscreenBtn = createFullscreenButton();
    root.appendChild(fullscreenBtn.btn);
  }

  // ---- Janela PERSONAGEM ----------------------------------------------------
  const left = makeWindow('cs-left', 'PERSONAGEM');
  const counter = el('span', 'cs-counter');
  left.head.appendChild(counter);
  const lbody = el('div', 'cs-body');
  const nameRow = el('label', 'cs-row cs-namerow');
  nameRow.appendChild(el('span', 'cs-lbl', 'Nome'));
  const select = el('select', 'cs-select');
  chars.forEach((c, i) => {
    const o = el('option', '', c.name || '?');
    o.value = String(i);
    select.appendChild(o);
  });
  nameRow.appendChild(select);
  const classLine = el('div', 'cs-classline');

  // Mesmo visual da StatusWnd: losango de nível + CP/HP/MP (cores de GAUGES).
  const statRow = el('div', 'cs-statrow');
  const badge = createLevelBadge(1);
  const gaugeCol = el('div', 'cs-gauges');
  const bars = {};
  for (const key of ['cp', 'hp', 'mp']) {
    bars[key] = createGauge(GAUGES[key]);
    gaugeCol.appendChild(bars[key].container);
  }
  statRow.append(badge.box, gaugeCol);

  const expBar = createGauge({ label: 'EXP', h: 12, top: '#c9ad4a', bottom: '#7d6a1c' });
  expBar.container.classList.add('cs-exp');
  const spRow = el('div', 'cs-row cs-split');
  const spVal = el('b'), karmaVal = el('b');
  const spCell = el('span'); spCell.append('SP ', spVal);
  const karmaCell = el('span'); karmaCell.append('Karma ', karmaVal);
  spRow.append(spCell, karmaCell);
  lbody.append(nameRow, classLine, statRow, expBar.container, spRow);
  left.w.appendChild(lbody);

  // ---- Janela PERSONAGENS (lista) ---------------------------------------------
  const list = makeWindow('cs-list', 'PERSONAGENS');
  const cardsWrap = el('div', 'cs-cards');
  const cards = chars.map((c, i) => {
    const card = el('button', 'cs-card');
    card.type = 'button';
    const lv = el('span', 'cs-card-lv');
    lv.appendChild(el('b', '', String(c.level ?? 1)));
    const txt = el('span', 'cs-card-txt');
    const nm = el('span', 'cs-card-name', c.name || '?');
    const cl = el('span', 'cs-card-class');
    const dl = el('span', 'cs-card-del');
    txt.append(nm, cl, dl);
    card.append(lv, txt, el('span', 'cs-card-slot', String((c.slot ?? i) + 1)));
    card.addEventListener('click', () => select_(i));
    card.addEventListener('dblclick', () => { select_(i); enter(); });
    cardsWrap.appendChild(card);
    return { card, cl, dl };
  });
  const hint = el('span', 'cs-hint');
  const msgLine = el('span', 'cs-msg');
  const startBtn = el('button', 'login-cta cs-start', 'Iniciar');
  startBtn.type = 'button';
  startBtn.style.setProperty('--flow-tile', 'calc(5 * var(--cta-h))');
  const startBlock = el('div', 'cs-startblock');
  startBlock.append(hint, startBtn);
  list.w.append(cardsWrap, msgLine);
  applyWndStandard(list.w);

  // ---- Botões ---------------------------------------------------------------
  const acts = el('div', 'cs-wnd cs-actions');
  for (let i = 0; i < 4; i++) acts.appendChild(el('i', 'cs-corner'));
  const mkBtn = (label, cls) => {
    const b = el('button', `cs-btn ${cls}`, label);
    b.type = 'button';
    acts.appendChild(b);
    return b;
  };
  const createBtn = mkBtn('Criar', '');
  const deleteBtn = mkBtn('Excluir', 'cs-danger');
  const exitBtn = mkBtn('Sair', 'cs-exit');
  // Linha vermelha de exclusão pendente na janela PERSONAGEM
  const delInfo = el('div', 'cs-delline');
  lbody.insertBefore(delInfo, statRow);

  // Coluna esquerda: PERSONAGEM em cima, PERSONAGENS ocupa o resto (rola se não couber).
  const col = el('div', 'cs-col');
  col.append(left.w, list.w);

  // ---- Diálogo de confirmação de exclusão ---------------------------------------
  const dlg = el('div', 'cs-modal');
  const dlgWnd = makeWindow('cs-dialog', 'Excluir personagem');
  const dlgBody = el('div', 'cs-dlg-body');
  const dlgText = el('div', 'cs-dlg-text');
  const dlgBtns = el('div', 'cs-dlg-btns');
  const dlgOk = el('button', 'cs-btn cs-danger', 'Excluir');
  const dlgCancel = el('button', 'cs-btn', 'Cancelar');
  dlgOk.type = dlgCancel.type = 'button';
  dlgBtns.append(dlgOk, dlgCancel);
  dlgBody.append(dlgText, dlgBtns);
  dlgWnd.w.appendChild(dlgBody);
  dlg.appendChild(dlgWnd.w);
  const dialogOpen = () => dlg.classList.contains('is-open');
  const closeDialog = () => dlg.classList.remove('is-open');

  root.append(col, startBlock, acts, dlg);
  document.body.appendChild(root);

  // ---- Cena 3D ----------------------------------------------------------------
  const stage = createStage({ root, canvas, nameTag });
  const scene = stage.scene, plate = stage.plate;

  const figures = new Map();   // índice -> { status, ch, h, promise }
  const layout = stage.layout;

  function loadFigure(i) {
    let fig = figures.get(i);
    if (fig && fig.status !== 'error') return fig;
    const c = chars[i];
    fig = { status: 'loading', ch: null, h: 0.42, error: null };
    figures.set(i, fig);
    fig.promise = (async () => {
      const ch = new Character();
      await ch.load(`/characters/models/${getModelIdForChar(c.race, c.sex, c.classId)}.gltf`);
      if (closed) return;
      const pd = c.paperdoll || null;
      if (pd) {
        ch.setWeapon(pd.rhand || pd.lrhand || 0);
        if (pd.lhand) ch.setOffhand(pd.lhand);
        await ch.setArmor({ chest: pd.chest, legs: pd.legs, gloves: pd.gloves, feet: pd.feet })
          .catch(() => {});
      }
      const app = {};
      for (const k of ['face', 'hairStyle', 'hairColor']) if (c[k] != null) app[k] = c[k];
      if (Object.keys(app).length) Promise.resolve(ch.setAppearance(app)).catch(() => {});
      ch.group.rotation.y = STAGE_YAW;
      ch.group.visible = false;
      scene.add(ch.group);
      fig.ch = ch;
      fig.h = ch.heightM || 0.42;
      fig.status = 'ready';
    })().catch(err => {
      console.warn('[CharSelect] falha ao carregar o modelo', err);
      fig.status = 'error';
    }).then(() => { if (!closed && selected === i) showSelected(); });
    return fig;
  }

  function showSelected() {
    for (const [i, f] of figures) if (f.ch) f.ch.group.visible = (i === selected && f.status === 'ready');
    const fig = loadFigure(selected);
    const ready = fig.status === 'ready';
    plate.visible = ready;
    loading.style.display = ready ? 'none' : 'flex';
    loading.classList.toggle('is-error', fig.status === 'error');
    loading.querySelector('.cs-loading-text').textContent =
      fig.status === 'error' ? 'Não foi possível carregar o personagem.' : 'Carregando…';
    stage.resetView();   // trocar de personagem reseta rotação e zoom
    if (ready) stage.setHeight(fig.h);
    stage.setNameVisible(ready);
  }

  // ---- Dados na janela --------------------------------------------------------
  let classNames = {};
  const className = c => classNames[c.classId] || `Classe #${c.classId}`;

  function renderInfo() {
    const c = chars[selected];
    counter.textContent = `${chars.length} / ${MAX_SLOTS}`;
    select.value = String(selected);
    classLine.textContent = `Lv ${c.level ?? 1} ${className(c)}`;
    badge.label.textContent = String(c.level ?? 1);
    nameTag.textContent = c.name || '?';
    const hasHp = c.maxHp > 0, hasMp = c.maxMp > 0;
    setGauge(bars.hp, hasHp ? c.curHp : 1, hasHp ? c.maxHp : 1);
    setGauge(bars.mp, hasMp ? c.curMp : 1, hasMp ? c.maxMp : 1);
    if (!hasHp) { bars.hp.cur.textContent = NO_VALUE; bars.hp.max.textContent = ''; }
    if (!hasMp) { bars.mp.cur.textContent = NO_VALUE; bars.mp.max.textContent = ''; }
    // CP não vem na seleção: barra cheia e sem número.
    setGauge(bars.cp, 1, 1);
    bars.cp.cur.textContent = ''; bars.cp.max.textContent = '';
    const frac = expFraction(c.exp, c.level);
    expBar.fill.style.width = `${(frac ?? 0) * 100}%`;
    expBar.cur.textContent = frac == null ? NO_VALUE : `${(frac * 100).toFixed(2)}%`;
    expBar.max.textContent = '';
    spVal.textContent = fmt(c.sp);
    karmaVal.textContent = fmt(c.karma);
    cards.forEach((x, i) => {
      x.card.classList.toggle('is-selected', i === selected);
      x.cl.textContent = className(chars[i]);
      const p = isPending(chars[i]);
      x.card.classList.toggle('is-pending', p);
      x.dl.textContent = p ? `Exclusão em ${fmtRemaining(chars[i].deleteSeconds)}` : '';
    });
    const pend = isPending(c);
    delInfo.textContent = pend ? `Exclusão em ${fmtRemaining(c.deleteSeconds)}` : '';
    delInfo.style.display = pend ? 'block' : 'none';
    hint.textContent = pend ? 'Restaure o personagem para entrar.' : '◆ Selecione um personagem para entrar no mundo.';
    hint.classList.toggle('is-warn', pend);
    deleteBtn.textContent = pend ? 'Restaurar' : 'Excluir';
    deleteBtn.classList.toggle('cs-danger', !pend);
    updateButtons();
    cards[selected]?.card.scrollIntoView?.({ inline: 'nearest', block: 'nearest' });
  }

  function updateButtons() {
    const pend = isPending(chars[selected]);
    startBtn.disabled = pend || busy;
    deleteBtn.disabled = busy || !(pend ? onRestore : onDelete);
    createBtn.disabled = busy || chars.length >= MAX_SLOTS;
    createBtn.title = chars.length >= MAX_SLOTS ? `Limite de ${MAX_SLOTS} personagens` : '';
  }

  function setMsg(text) { msgLine.textContent = text || ''; msgLine.style.display = text ? 'block' : 'none'; }
  let busyTimer = 0;
  function setBusy(v) {
    busy = v;
    clearTimeout(busyTimer);
    if (v) busyTimer = setTimeout(() => { if (!closed) setBusy(false); }, REQUEST_TIMEOUT_MS);
    updateButtons();
  }

  function askDelete() {
    const c = chars[selected];
    if (busy || !c) return;
    if (isPending(c)) {
      setMsg(''); setBusy(true); onRestore?.(c.slot ?? selected);
      return;
    }
    dlgText.textContent = `O personagem ${c.name} será excluído em ${DELETE_DAYS} dias. `
      + 'Durante esse prazo você pode cancelar a exclusão.';
    dlg.classList.add('is-open');
    dlgCancel.focus();
  }

  function select_(i) {
    if (closed || i < 0 || i >= chars.length) return;
    selected = i;
    setMsg('');
    renderInfo();
    showSelected();
  }

  function enter() {
    if (closed || entered || busy || isPending(chars[selected])) return;
    entered = true;
    onEnter(chars[selected]);
  }

  // ---- Eventos ----------------------------------------------------------------
  select.addEventListener('change', () => select_(Number(select.value)));
  startBtn.addEventListener('click', enter);
  createBtn.addEventListener('click', () => { if (!createBtn.disabled) onCreate(); });
  deleteBtn.addEventListener('click', askDelete);
  dlgCancel.addEventListener('click', closeDialog);
  dlgOk.addEventListener('click', () => {
    const c = chars[selected];
    closeDialog();
    if (!c || busy) return;
    setMsg(''); setBusy(true); onDelete?.(c.slot ?? selected);
  });
  exitBtn.addEventListener('click', () => onExit());
  const onKey = (e) => {
    if (dialogOpen()) {   // diálogo: só Esc cancela; Enter/Espaço agem no botão focado
      if (e.key === 'Escape') { e.preventDefault(); closeDialog(); }
      return;
    }
    if (e.key === 'Enter') { e.preventDefault(); enter(); return; }
    const dir = { ArrowLeft: -1, ArrowUp: -1, ArrowRight: 1, ArrowDown: 1 }[e.key];
    if (dir && e.target !== select) {
      e.preventDefault();
      select_(Math.max(0, Math.min(chars.length - 1, selected + dir)));
    }
  };
  document.addEventListener('keydown', onKey, true);
  // ---- Loop -------------------------------------------------------------------
  let raf = 0, last = performance.now();
  const loop = (now) => {
    if (closed) return;
    raf = requestAnimationFrame(loop);
    const dt = Math.min(0.1, (now - last) / 1000);
    last = now;
    const fig = figures.get(selected);
    fig?.ch?.mixer?.update(dt);
    if (fig?.ch) fig.ch.group.rotation.y = stage.yaw;
    stage.step(dt);
  };

  layout();
  renderInfo();
  showSelected();
  raf = requestAnimationFrame(loop);
  // Nomes de classe e tabela de EXP chegam de forma assíncrona: re-renderiza ao chegar.
  Promise.all([loadClassNames(), loadExpTable()]).then(([names]) => {
    classNames = names;
    if (!closed) renderInfo();
  });

  return {
    root,
    getSelectedSlot: () => chars[selected]?.slot ?? selected,
    // Retornos do gateway (a lista nova chega depois num auth_ok e recria a tela).
    deleteResult(msg) {
      if (closed) return;
      if (msg && msg.ok) return;   // sucesso: a lista nova (auth_ok) vem logo depois e recria a tela
      setBusy(false);
      setMsg(DELETE_REASONS[msg && msg.reason] || DELETE_REASON_DEFAULT);
    },
    restoreResult(msg) {
      if (closed) return;
      setBusy(false);
      if (!msg || !msg.ok) setMsg(DELETE_REASONS[msg && msg.reason] || 'Não foi possível restaurar o personagem.');
    },
    remove() {
      if (closed) return;
      closed = true;
      cancelAnimationFrame(raf);
      clearTimeout(busyTimer);
      document.removeEventListener('keydown', onKey, true);
      fullscreenBtn?.destroy();
      for (const f of figures.values()) {
        if (!f.ch) continue;
        f.ch.cancelAppearance();
        f.ch.mixer?.stopAllAction();
        f.ch.group.traverse(o => { if (o.geometry) o.geometry.dispose(); });
      }
      figures.clear();
      stage.dispose();
      root.remove();
    },
  };
}
