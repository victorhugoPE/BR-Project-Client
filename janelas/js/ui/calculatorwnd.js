// CalculatorWnd — Calculadora In-Game (Silent Dark Glass Edition)
//
// Baseada na especificação canônica de CalculatorWnd.uc + Interface.xdat do Silent Dark R2
// (256x211 com display numérico e teclado matemático completo).
// Construída com o design system Silent Dark Glass (kit-silent.js).

import { makeGlassWindow, GLASS, makeGlassButton } from './kit-silent.js';

const W = 256;
const H = 225;

export class CalculatorWnd {
  constructor(parent = document.body) {
    this.w = W;
    this.h = H;
    this.currentVal = '0';
    this.operator = null;
    this.previousVal = null;
    this.shouldResetOnNextDigit = false;

    const win = makeGlassWindow({
      title: 'Calculadora',
      width: W,
      height: H,
      id: 'l2-calculatorwnd',
      closable: true,
      onClose: () => this.hide(),
    });
    this.win = win;
    this.root = win.root;

    const body = win.body;
    body.style.cssText += 'display:flex;flex-direction:column;padding:10px 12px;gap:8px;box-sizing:border-box;';

    // --- Display Numérico (editBoxCalculate) ---
    const display = document.createElement('div');
    display.className = 'silent-calc-display';
    display.style.cssText = `height:28px;background:rgba(12,11,9,0.85);border:1px solid ${GLASS.borderSoft};`
      + `border-radius:4px;padding:0 8px;display:flex;align-items:center;justify-content:flex-end;`
      + `font-size:15px;font-weight:700;color:${GLASS.gold};letter-spacing:0.04em;font-family:monospace;`
      + 'overflow:hidden;text-overflow:ellipsis;white-space:nowrap;user-select:text;';
    display.textContent = '0';
    body.appendChild(display);
    this.display = display;

    // --- Teclado Numérico / Operações ---
    const keyGrid = document.createElement('div');
    keyGrid.style.cssText = 'display:flex;flex-direction:column;gap:5px;';

    const rows = [
      [
        { label: '7', val: '7' }, { label: '8', val: '8' }, { label: '9', val: '9' },
        { label: '+', op: '+', color: GLASS.accent }, { label: 'CE', act: 'ce', color: '#f87171' },
      ],
      [
        { label: '4', val: '4' }, { label: '5', val: '5' }, { label: '6', val: '6' },
        { label: '-', op: '-', color: GLASS.accent }, { label: 'C', act: 'c', color: '#f87171' },
      ],
      [
        { label: '1', val: '1' }, { label: '2', val: '2' }, { label: '3', val: '3' },
        { label: '&times;', op: '*', color: GLASS.accent }, { label: '&#9003;', act: 'bs', color: '#fbbf24' },
      ],
      [
        { label: '0', val: '0' }, { label: '00', val: '00', width: 73 },
        { label: '&divide;', op: '/', color: GLASS.accent }, { label: '=', act: 'eq', color: '#4ade80' },
      ],
    ];

    for (const r of rows) {
      const rowEl = document.createElement('div');
      rowEl.style.cssText = 'display:flex;gap:4px;justify-content:space-between;';
      for (const btn of r) {
        const b = document.createElement('button');
        const btnW = btn.width || 36;
        b.style.cssText = `width:${btnW}px;height:26px;background:linear-gradient(180deg,rgba(40,34,26,0.9),rgba(12,11,9,0.95));`
          + `border:1px solid ${GLASS.borderSoft};border-radius:4px;color:${btn.color || GLASS.text};`
          + 'font-size:12px;font-weight:700;cursor:pointer;display:flex;align-items:center;justify-content:center;transition:all 0.12s;';
        b.innerHTML = btn.label;

        b.onmouseenter = () => {
          b.style.borderColor = GLASS.border;
          b.style.background = 'linear-gradient(180deg,rgba(61,53,40,0.95),rgba(40,34,26,0.98))';
        };
        b.onmouseleave = () => {
          b.style.borderColor = GLASS.borderSoft;
          b.style.background = 'linear-gradient(180deg,rgba(40,34,26,0.9),rgba(12,11,9,0.95))';
        };

        b.onclick = (e) => {
          e.stopPropagation();
          if (btn.val) this._inputDigit(btn.val);
          else if (btn.op) this._setOperator(btn.op);
          else if (btn.act === 'c') this._clear();
          else if (btn.act === 'ce') this._clearEntry();
          else if (btn.act === 'bs') this._backspace();
          else if (btn.act === 'eq') this._compute();
        };
        rowEl.appendChild(b);
      }
      keyGrid.appendChild(rowEl);
    }

    body.appendChild(keyGrid);
    parent.appendChild(win.root);
    this.place({ left: 550, top: 230 });
  }

  _updateDisplay() {
    this.display.textContent = this.currentVal;
  }

  _inputDigit(d) {
    if (this.shouldResetOnNextDigit) {
      this.currentVal = d === '00' ? '0' : d;
      this.shouldResetOnNextDigit = false;
    } else {
      if (this.currentVal === '0') {
        this.currentVal = d === '00' ? '0' : d;
      } else {
        if (this.currentVal.length < 14) {
          this.currentVal += d;
        }
      }
    }
    this._updateDisplay();
  }

  _setOperator(op) {
    if (this.operator && !this.shouldResetOnNextDigit) {
      this._compute();
    }
    this.previousVal = Number(this.currentVal);
    this.operator = op;
    this.shouldResetOnNextDigit = true;
  }

  _compute() {
    if (this.operator == null || this.previousVal == null) return;
    const curr = Number(this.currentVal);
    let result = 0;
    switch (this.operator) {
      case '+': result = this.previousVal + curr; break;
      case '-': result = this.previousVal - curr; break;
      case '*': result = this.previousVal * curr; break;
      case '/': result = curr !== 0 ? this.previousVal / curr : 0; break;
    }
    if (!Number.isInteger(result)) {
      result = Number(result.toFixed(6));
    }
    this.currentVal = String(result);
    this.operator = null;
    this.previousVal = null;
    this.shouldResetOnNextDigit = true;
    this._updateDisplay();
  }

  _clear() {
    this.currentVal = '0';
    this.operator = null;
    this.previousVal = null;
    this.shouldResetOnNextDigit = false;
    this._updateDisplay();
  }

  _clearEntry() {
    this.currentVal = '0';
    this._updateDisplay();
  }

  _backspace() {
    if (this.shouldResetOnNextDigit) return;
    if (this.currentVal.length > 1) {
      this.currentVal = this.currentVal.slice(0, -1);
    } else {
      this.currentVal = '0';
    }
    this._updateDisplay();
  }

  place(o) {
    if (o) this.win.place(o);
    return this;
  }

  show() {
    this.win.show();
    return this;
  }

  hide() {
    this.win.hide();
    return this;
  }

  get visible() {
    return this.win.visible;
  }

  toggle(force) {
    if (force === false || this.visible) this.hide();
    else this.show();
    return this;
  }
}
