// Tela de criação de personagem (cliente) — substitui o iframe de /create/.
// Mesmo padrão visual da tela de seleção (charselect-screen.js, CSS em style.css
// sob #charcreate-overlay): janela dourada à esquerda com os passos, o personagem
// em 3D no centro (renderer próprio), caixa "AO NASCER", botão CRIAR embaixo e
// Voltar/Sair no canto inferior direito.
//
// Uso: const h = openCharCreateScreen({ hasChars, onCreate(payload), onBack() });
// payload = { name, race, sex, classId, hairStyle, hairColor, face } (inteiros).
// h.createOk() / h.createFail(msg) recebem o retorno do gateway; h.remove() fecha.
//
// Regras (confirmadas no servidor): raças/classes, índices de aparência e
// regex do nome abaixo. O cabelo ainda não tem prévia 3D no motor: vai só ao servidor.

import { Character } from '../character.js';
import { getModelIdForChar } from '../character-class.js';
import { applyWndStandard } from './wnd-standard.js';
import { createFullscreenButton } from './mobile-controls.js';
import {
  REQUEST_TIMEOUT_MS, STAGE_YAW, el, isTouchDevice, ensureLandscapeOnTouch, loadClassNames,
  makeWindow, buildStageDom, createStage,
} from './cs-common.js';

// sex: 0 = masculino, 1 = feminino. fighter/mystic = id da classe inicial (null = não existe).
const RACES = [
  { id: 0, name: 'Humano', fighter: 0, mystic: 10 },
  { id: 1, name: 'Elfo', fighter: 18, mystic: 25 },
  { id: 2, name: 'Elfo Negro', fighter: 31, mystic: 38 },
  { id: 3, name: 'Orc', fighter: 44, mystic: 49 },
  { id: 4, name: 'Anão', fighter: 53, mystic: null },
];
const SEXES = [{ id: 0, name: 'Masculino' }, { id: 1, name: 'Feminino' }];
const FACE_COUNT = 3;
const HAIR_COLOR_COUNT = 4;
const HAIR_STYLE_COUNT = { 0: 5, 1: 7 };   // por sexo (A–E / A–G)
const NAME_RE = /^[A-Za-z0-9]{2,16}$/;
const NAME_MAX = 16;
const LETTERS = 'ABCDEFG';

// Equipamento inicial exibido na prévia (itens reais iniciais do servidor).
const GEAR_FIGHTER = { chest: 1146, legs: 1147 };
const GEAR_MYSTIC = { chest: 425, legs: 461 };
const ORC_GLOVES = 2368;
function startingGear(race, mystic) {
  const armor = { ...(mystic ? GEAR_MYSTIC : GEAR_FIGHTER) };
  let weapon = 0;
  if (race === 3) armor.gloves = ORC_GLOVES;
  else if (race === 4) weapon = 2370;                       // clava
  else if (mystic) weapon = 6;                              // Cajado do Aprendiz
  else weapon = 2369;                                       // Espada do Recruta
  return { armor, weapon };
}

const FAIL_CREATE = 'Não foi possível criar o personagem. Verifique a aparência escolhida.';
const FAIL_NAME = 'Nome inválido: use 2 a 16 letras (A–Z) ou números, sem espaços, acentos ou símbolos.';
const FAIL_WAIT = 'Aguarde um instante e tente novamente.';
const FAIL_REASONS = {
  creation_failed: FAIL_CREATE,
  too_many_characters: 'Limite de personagens atingido nesta conta.',
  name_already_exists: 'Este nome já está em uso ou não é permitido.',
  '16_eng_chars': FAIL_NAME,
  invalid_name: FAIL_NAME,
  timeout: 'O servidor não respondeu. Tente novamente.',
  not_ready: FAIL_WAIT,
  create_in_progress: FAIL_WAIT,
};
export const createFailMessage = reason => FAIL_REASONS[reason] || FAIL_CREATE;

const BORN_LINES = [
  'Nível 1',
  'Tutorial ativo',
  'Skills aprendidas automaticamente',
  'Kit de 20 pergaminhos de buff',
  'Equipamento inicial da classe',
];
const BUFFS_FIGHTER = 'Haste, Might, Windwalk, Shield';
const BUFFS_MYSTIC = 'Greater Acumen, Mystic Empower, Windwalk, Shield';

// Linha de chips (rótulo + botões). Devolve { row, setItems, setValue }.
function chipGroup(label, onPick) {
  const row = el('div', 'cc-group');
  const lbl = el('div', 'cc-lbl', label);
  const wrap = el('div', 'cc-chips');
  row.append(lbl, wrap);
  let buttons = [];
  return {
    row,
    setItems(items, value) {
      // Mesma quantidade de itens: só atualiza (preserva o foco do teclado).
      if (buttons.length === items.length) {
        buttons.forEach((b, i) => { b.textContent = items[i].label; b.dataset.value = String(items[i].value); });
        this.setValue(value);
        return;
      }
      wrap.textContent = '';
      buttons = items.map((it) => {
        const b = el('button', 'cc-chip', it.label);
        b.type = 'button';
        b.dataset.value = String(it.value);
        b.addEventListener('click', () => onPick(it.value));
        wrap.appendChild(b);
        return b;
      });
      this.setValue(value);
    },
    setValue(v) { buttons.forEach(b => b.classList.toggle('is-on', b.dataset.value === String(v))); },
  };
}

// Seção sanfona: botão-cabeçalho (aria-expanded) + painel que anima altura/opacidade.
function accItem(cls, titleText) {
  const item = el('div', `cc-item ${cls}`);
  const head = el('button', 'cc-head');
  head.type = 'button';
  head.setAttribute('aria-expanded', 'false');
  const chev = el('span', 'cc-chev', '▸');
  chev.setAttribute('aria-hidden', 'true');
  const mark = el('span', 'cc-mark', '◆');
  mark.setAttribute('aria-hidden', 'true');
  const sum = el('span', 'cc-head-sum');
  head.append(chev, el('span', 'cc-head-title', titleText), mark, sum);
  const panel = el('div', 'cc-panel');
  panel.inert = true;
  const inner = el('div', 'cc-panel-in');
  panel.appendChild(inner);
  item.append(head, panel);
  return { item, head, sum, inner, panel };
}

export function openCharCreateScreen({ hasChars, onCreate, onBack }) {
  ensureLandscapeOnTouch();
  let closed = false, busy = false, done = false;
  const sel = { race: 0, sex: 0, mystic: false, hairStyle: 0, hairColor: 0, face: 0 };
  let classNames = {};

  const root = el('div');
  root.id = 'charcreate-overlay';
  const { canvas, nameTag, loading } = buildStageDom(root);

  let fullscreenBtn = null;
  if (isTouchDevice()) {
    root.classList.add('cs-touch');
    fullscreenBtn = createFullscreenButton();
    root.appendChild(fullscreenBtn.btn);
  }

  // ---- Janela CRIAR PERSONAGEM (passos) ------------------------------------------
  const left = makeWindow('cc-left', 'CRIAR PERSONAGEM');
  const body = el('div', 'cs-body cc-body');
  const faceG = chipGroup('Rosto', (v) => { sel.face = v; refresh(false); applyFace(); });
  const hairG = chipGroup('Estilo de cabelo', (v) => { sel.hairStyle = v; refresh(false); });
  const colorG = chipGroup('Cor de cabelo', (v) => { sel.hairColor = v; refresh(false); });
  const hairNote = el('div', 'cc-note', 'O cabelo aparece no jogo');

  // Sanfona: uma raça por vez (ou Aparência). openKey = 'race:<id>' | 'app' | null.
  const acc = el('div', 'cc-acc');
  const sections = new Map();   // key -> { head, item, panel }
  let openKey = `race:${sel.race}`;
  function setOpen(key) {
    openKey = key;
    for (const [k, sct] of sections) {
      const open = k === key;
      sct.item.classList.toggle('is-open', open);
      sct.head.setAttribute('aria-expanded', String(open));
      sct.panel.inert = !open;
    }
  }
  function toggle(key) { setOpen(openKey === key ? null : key); }

  const raceUi = RACES.map((r) => {
    const a = accItem('cc-race', r.name);
    const sexG = chipGroup('Gênero', (v) => { sel.sex = v; refresh(true); });
    const classRow = el('div', 'cc-classes');
    const cards = [false, true].filter(m => !m || r.mystic != null).map((mystic) => {
      const b = el('button', 'cc-class');
      b.type = 'button';
      const nm = el('span', 'cc-class-name');
      b.append(nm, el('span', 'cc-class-sub', mystic ? 'Místico' : 'Lutador'));
      b.addEventListener('click', () => { sel.mystic = mystic; refresh(true); });
      classRow.appendChild(b);
      return { b, nm, mystic };
    });
    a.inner.append(sexG.row, el('div', 'cc-lbl', 'Classe'), classRow);
    a.head.addEventListener('click', () => {
      if (openKey === `race:${r.id}`) { setOpen(null); return; }
      if (sel.race !== r.id) { sel.race = r.id; refresh(true); }
      setOpen(`race:${r.id}`);
    });
    sections.set(`race:${r.id}`, a);
    acc.appendChild(a.item);
    return { r, a, sexG, cards };
  });

  const appUi = accItem('cc-app', 'Aparência');
  appUi.inner.append(faceG.row, hairG.row, colorG.row, hairNote);
  appUi.head.addEventListener('click', () => toggle('app'));
  sections.set('app', appUi);
  acc.appendChild(appUi.item);

  const nameGroup = el('div', 'cc-group');
  nameGroup.appendChild(el('div', 'cc-lbl', 'Nome'));
  const nameInput = el('input', 'cc-input');
  Object.assign(nameInput, { type: 'text', maxLength: NAME_MAX, autocomplete: 'off', spellcheck: false,
    placeholder: '2 a 16 letras ou números' });
  nameInput.setAttribute('autocapitalize', 'off');
  nameInput.setAttribute('autocorrect', 'off');
  nameInput.setAttribute('enterkeyhint', 'done');
  const nameHint = el('div', 'cc-hint');
  nameGroup.append(nameInput, nameHint);

  nameGroup.classList.add('cc-namebox');
  body.append(acc, nameGroup);
  left.w.appendChild(body);
  applyWndStandard(left.w);
  const col = el('div', 'cs-col cc-col');
  col.appendChild(left.w);

  // ---- Caixa AO NASCER --------------------------------------------------------------
  const info = makeWindow('cc-info', 'AO NASCER');
  const infoBody = el('div', 'cs-body cc-born');
  const bornList = el('ul', 'cc-born-list');
  for (const t of BORN_LINES) bornList.appendChild(el('li', '', t));
  const buffLine = el('li', 'cc-born-buffs');
  bornList.children[3].appendChild(buffLine);
  infoBody.append(bornList, el('div', 'cc-note', 'Sem adena inicial.'));
  info.w.appendChild(infoBody);

  // ---- CRIAR + status ---------------------------------------------------------------
  const status = el('div', 'cc-status');
  const createBtn = el('button', 'login-cta cs-start', 'Criar');
  createBtn.type = 'button';
  createBtn.style.setProperty('--flow-tile', 'calc(5 * var(--cta-h))');
  const createBlock = el('div', 'cs-startblock cc-createblock');
  createBlock.append(status, createBtn);

  // ---- Voltar / Sair ------------------------------------------------------------------
  const acts = el('div', 'cs-wnd cs-actions');
  for (let i = 0; i < 4; i++) acts.appendChild(el('i', 'cs-corner'));
  const backBtn = el('button', `cs-btn${hasChars ? '' : ' cs-exit'}`, hasChars ? 'Voltar' : 'Sair');
  backBtn.type = 'button';
  acts.appendChild(backBtn);

  root.append(col, info.w, createBlock, acts);
  document.body.appendChild(root);

  // ---- Cena 3D ----------------------------------------------------------------------
  const stage = createStage({ root, canvas, nameTag });
  const figures = new Map();   // "raça-sexo-místico" -> { status, ch, h }
  let current = null;          // figura exibida
  const figKey = () => `${sel.race}-${sel.sex}-${sel.mystic ? 1 : 0}`;
  const classId = () => { const r = RACES[sel.race]; return sel.mystic ? r.mystic : r.fighter; };

  function loadFigure(key, race, sex, mystic, cid) {
    let fig = figures.get(key);
    if (fig && fig.status !== 'error') return fig;
    fig = { status: 'loading', ch: null, h: 0.42 };
    figures.set(key, fig);
    (async () => {
      const ch = new Character();
      await ch.load(`/characters/models/${getModelIdForChar(race, sex, cid)}.gltf`);
      if (closed) return;
      const gear = startingGear(race, mystic);
      ch.setWeapon(gear.weapon);
      await ch.setArmor(gear.armor).catch(() => {});
      ch.group.rotation.y = STAGE_YAW;
      ch.group.visible = false;
      stage.scene.add(ch.group);
      fig.ch = ch;
      fig.h = ch.heightM || 0.42;
      fig.status = 'ready';
    })().catch((err) => {
      console.warn('[CharCreate] falha ao carregar o modelo', err);
      fig.status = 'error';
    }).then(() => { if (!closed && figKey() === key) showCurrent(); });
    return fig;
  }

  // Rosto: prévia via setAppearance; qualquer falha é ignorada (a criação segue).
  function applyFace() {
    if (!current?.ch) return;
    try { Promise.resolve(current.ch.setAppearance({ face: sel.face })).catch(() => {}); } catch { /* ignora */ }
  }

  function showCurrent() {
    for (const f of figures.values()) if (f.ch) f.ch.group.visible = false;
    const fig = loadFigure(figKey(), sel.race, sel.sex, sel.mystic, classId());
    current = fig;
    const ready = fig.status === 'ready';
    if (ready) { fig.ch.group.visible = true; applyFace(); }
    stage.plate.visible = ready;
    loading.style.display = ready ? 'none' : 'flex';
    loading.classList.toggle('is-error', fig.status === 'error');
    loading.querySelector('.cs-loading-text').textContent =
      fig.status === 'error' ? 'Não foi possível carregar o personagem.' : 'Carregando…';
    stage.resetView();
    if (ready) stage.setHeight(fig.h);
    stage.setNameVisible(ready);
  }

  // ---- Estado -> interface ------------------------------------------------------------
  const nameValue = () => nameInput.value.trim();
  const nameValid = () => NAME_RE.test(nameInput.value);

  function updateName() {
    const v = nameInput.value;
    nameTag.textContent = v || classNames[classId()] || '';
    if (!v) { nameHint.textContent = ''; nameHint.className = 'cc-hint'; }
    else if (nameValid()) { nameHint.textContent = '◆ Nome válido'; nameHint.className = 'cc-hint is-ok'; }
    else {
      nameHint.className = 'cc-hint is-bad';
      nameHint.textContent = /[^A-Za-z0-9]/.test(v) ? 'Use apenas letras (A–Z) e números, sem espaços ou acentos.'
        : 'Mínimo de 2 caracteres.';
    }
    updateButtons();
  }

  function updateButtons() {
    createBtn.disabled = busy || done || !nameValid();
    backBtn.disabled = done;
  }

  // reload: raça/gênero/classe mudaram -> troca o modelo.
  function refresh(reload) {
    const race = RACES[sel.race];
    if (!race.mystic) sel.mystic = false;
    const styles = HAIR_STYLE_COUNT[sel.sex];
    if (sel.hairStyle >= styles) sel.hairStyle = styles - 1;
    for (const u of raceUi) {
      const on = u.r.id === sel.race;
      u.a.item.classList.toggle('is-selected', on);
      u.a.sum.textContent = on ? `${SEXES[sel.sex].name} · ${sel.mystic ? 'Místico' : 'Lutador'}` : '';
      u.sexG.setItems(SEXES.map(x => ({ value: x.id, label: x.name })), on ? sel.sex : -1);
      for (const c of u.cards) {
        const cid = c.mystic ? u.r.mystic : u.r.fighter;
        c.nm.textContent = classNames[cid] || (c.mystic ? 'Místico' : 'Lutador');
        c.b.classList.toggle('is-selected', on && c.mystic === sel.mystic);
        c.b.setAttribute('aria-pressed', String(on && c.mystic === sel.mystic));
      }
    }
    appUi.sum.textContent = `Rosto ${LETTERS[sel.face]} · Estilo ${LETTERS[sel.hairStyle]} · Cor ${sel.hairColor + 1}`;
    faceG.setItems(Array.from({ length: FACE_COUNT }, (_, i) => ({ value: i, label: `Rosto ${LETTERS[i]}` })), sel.face);
    hairG.setItems(Array.from({ length: styles }, (_, i) => ({ value: i, label: `Estilo ${LETTERS[i]}` })), sel.hairStyle);
    colorG.setItems(Array.from({ length: HAIR_COLOR_COUNT }, (_, i) => ({ value: i, label: `Cor ${i + 1}` })), sel.hairColor);
    buffLine.textContent = sel.mystic ? BUFFS_MYSTIC : BUFFS_FIGHTER;
    updateName();
    if (reload) { setStatus(''); showCurrent(); }
  }

  function setStatus(text, kind = '') {
    status.textContent = text || '';
    status.className = `cc-status${kind ? ` is-${kind}` : ''}`;
  }

  let busyTimer = 0;
  function setBusy(v) {
    busy = v;
    clearTimeout(busyTimer);
    if (v) {
      busyTimer = setTimeout(() => {
        if (closed || done) return;
        setBusy(false);
        setStatus(createFailMessage('timeout'), 'bad');
      }, REQUEST_TIMEOUT_MS);
    }
    updateButtons();
  }

  function submit() {
    if (closed || busy || done) return;
    if (!nameValid()) { nameInput.focus(); return; }
    const payload = {
      name: nameValue(), race: sel.race, sex: sel.sex, classId: classId(),
      hairStyle: sel.hairStyle, hairColor: sel.hairColor, face: sel.face,
    };
    setStatus('Criando personagem…');
    setBusy(true);
    onCreate(payload);
  }

  function back() { if (!closed && !done) onBack(); }

  // ---- Eventos ------------------------------------------------------------------------
  createBtn.addEventListener('click', submit);
  backBtn.addEventListener('click', back);
  nameInput.addEventListener('input', () => { if (!busy) setStatus(''); updateName(); });
  // Digitar no nome não pode acionar atalhos do jogo.
  for (const t of ['keydown', 'keyup', 'keypress']) nameInput.addEventListener(t, e => e.stopPropagation());
  const onKey = (e) => {
    if (e.key === 'Escape') { e.preventDefault(); back(); return; }
    if (e.key === 'Enter' && e.target === nameInput) { e.preventDefault(); submit(); }
  };
  document.addEventListener('keydown', onKey, true);

  // Teclado virtual (celular): a janela e o CRIAR passam a ocupar só a área visível
  // (visualViewport), mantendo o campo de nome e o botão à vista.
  const vv = window.visualViewport;
  const KB_MIN_SHRINK = 100;
  let baseH = vv ? vv.height : window.innerHeight;
  function evaluateKeyboard() {
    if (closed || !vv) return;
    const h = vv.height;
    if (document.activeElement !== nameInput) baseH = h;
    baseH = Math.max(baseH, h);
    const open = isTouchDevice() && document.activeElement === nameInput && baseH - h > KB_MIN_SHRINK;
    root.classList.toggle('cc-kb-open', open);
    if (open) {
      root.style.setProperty('--kb-h', `${h}px`);
      root.style.setProperty('--kb-top', `${vv.offsetTop}px`);
      nameInput.scrollIntoView?.({ block: 'nearest' });
    } else {
      root.style.removeProperty('--kb-h');
      root.style.removeProperty('--kb-top');
    }
  }
  nameInput.addEventListener('focus', () => { if (isTouchDevice()) setOpen(null); evaluateKeyboard(); setTimeout(evaluateKeyboard, 350); });
  nameInput.addEventListener('blur', () => setTimeout(evaluateKeyboard, 120));
  vv?.addEventListener('resize', evaluateKeyboard);
  vv?.addEventListener('scroll', evaluateKeyboard);

  // ---- Loop ---------------------------------------------------------------------------
  let raf = 0, last = performance.now();
  const loop = (now) => {
    if (closed) return;
    raf = requestAnimationFrame(loop);
    const dt = Math.min(0.1, (now - last) / 1000);
    last = now;
    if (current?.ch) {
      current.ch.mixer?.update(dt);
      current.ch.group.rotation.y = stage.yaw;
    }
    stage.step(dt);
  };

  stage.layout();
  refresh(true);
  setOpen(openKey);
  raf = requestAnimationFrame(loop);
  loadClassNames().then((names) => { classNames = names; if (!closed) { refresh(false); updateName(); } });

  return {
    root,
    // Retornos do gateway.
    createOk() {
      if (closed) return;
      done = true;
      clearTimeout(busyTimer);
      busy = true;
      setStatus('Personagem criado!', 'ok');
      updateButtons();
    },
    createFail(msg) {
      if (closed) return;
      setBusy(false);
      setStatus(createFailMessage(msg && msg.reason), 'bad');
    },
    remove() {
      if (closed) return;
      closed = true;
      cancelAnimationFrame(raf);
      clearTimeout(busyTimer);
      document.removeEventListener('keydown', onKey, true);
      vv?.removeEventListener('resize', evaluateKeyboard);
      vv?.removeEventListener('scroll', evaluateKeyboard);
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
