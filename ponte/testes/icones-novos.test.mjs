// Ponteiro e ícones em alta definição.
import test from 'node:test';
import assert from 'node:assert/strict';
import { cssDosBotoes, cssDosPonteiros } from '../src/icones-novos.js';
import { FIGURAS } from '../src/icones-gerados.js';

test('adaga no monstro, balão em quem conversa, manopla no item, ponta de metal no resto', () => {
  const css = cssDosPonteiros();
  for (const [classe, figura] of [['attack', 'interact'], ['interact', 'pickup'], ['pickup', 'ponteiro_manopla']]) {
    const regra = css.split('\n').find(l => l.startsWith(`#view#view.cursor-${classe}`)); assert.ok(regra.includes(`${figura}.png`), classe);
  }
  assert.ok(css.split('\n')[0].includes('/ui/cursors/cursor_attack.png'));
});

test('os botões de aproximar e afastar usam as medalhas', () => {
  assert.ok(cssDosBotoes().includes(FIGURAS.mais) && cssDosBotoes().includes(FIGURAS.menos));
});
