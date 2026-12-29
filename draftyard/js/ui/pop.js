// Things that float: menus, dialogs, notes, and the box for typing a number.
import { button, h, icon } from './dom.js';

const layer = () => document.getElementById('layer');

/** Esc closes what floats wherever the focus is: a touch screen may have a keyboard too. Returns how to stop listening. */
const onEsc = shut => { const f = e => { if (e.key !== 'Escape') return; e.preventDefault(); e.stopPropagation(); shut(); }; addEventListener('keydown', f, true); return () => removeEventListener('keydown', f, true); };

/** items: {label, icon, run, key, on, danger, disabled} or '-' or a heading string. */
export function menu(at, items, { cls = '' } = {}) {
  closeMenus();
  const list = h('div.menu', { role: 'menu', class: cls }), back = h('div.back');
  const shut = () => { quiet(); back.remove(); list.remove(); if (menu.shut === shut) menu.shut = null; at.focus?.({ preventScroll: true }); }, quiet = onEsc(() => shut());
  back.onpointerdown = e => { e.preventDefault(); shut(); };
  for (const i of items) {
    if (!i) continue;
    if (i === '-') list.append(h('hr'));
    else if (typeof i === 'string') list.append(h('div.head', i));
    else list.append(h('button', { type: 'button', role: i.on === undefined ? 'menuitem' : 'menuitemcheckbox', 'aria-checked': i.on === undefined ? null : String(!!i.on), class: i.danger ? 'danger' : '', disabled: i.disabled, onclick: () => { shut(); i.run(); } }, i.on !== undefined ? h('span.tick', i.on && icon('check', 18)) : i.icon ? icon(i.icon, 20) : h('span.tick'), h('span.what', i.label), i.key && h('kbd', i.key)));
  }
  layer().append(back, list);
  place(list, at);
  list.onkeydown = e => {
    const b = [...list.querySelectorAll('button:not(:disabled)')], k = b.indexOf(document.activeElement);
    if (e.key === 'ArrowDown') b[(k + 1) % b.length]?.focus(); else if (e.key === 'ArrowUp') b[(k + b.length - 1) % b.length]?.focus(); else return;
    e.preventDefault(); e.stopPropagation();
  };
  if (matchMedia('(hover: hover)').matches) list.querySelector('button')?.focus({ preventScroll: true });
  menu.shut = shut;
  return shut;
}
export const closeMenus = () => { menu.shut?.(); popover.shut?.(); };

/** Any content in a floating panel by an element. */
export function popover(at, content, { cls = '', wide } = {}) {
  closeMenus();
  const back = h('div.back'), el = h('div.pop', { class: cls, role: 'dialog' }, content), shut = () => { quiet(); back.remove(); el.remove(); if (popover.shut === shut) popover.shut = null; }, quiet = onEsc(() => shut());
  back.onpointerdown = e => { e.preventDefault(); shut(); };
  if (wide) el.style.width = `min(${wide}px, calc(100vw - 24px))`;
  layer().append(back, el);
  place(el, at);
  popover.shut = shut;
  return shut;
}
/** Beside a button or at a point, wherever there is room. */
function place(el, at) {
  const W = innerWidth, H = innerHeight, m = 8, r = at.getBoundingClientRect ? at.getBoundingClientRect() : { left: at.x, right: at.x, top: at.y, bottom: at.y };
  el.style.maxHeight = H - m * 2 + 'px';
  const w = el.offsetWidth, hh = el.offsetHeight;
  let x = Math.min(r.left, W - w - m), y = r.bottom + 4;
  if (y + hh > H - m) y = r.top - hh - 4 > m ? r.top - hh - 4 : Math.max(m, H - m - hh);
  el.style.left = Math.max(m, x) + 'px'; el.style.top = y + 'px';
}

/** A modal. `buttons`: {label, run, primary, danger}; run returning false keeps it open. */
export function dialog(title, content, buttons = [{ label: 'Close' }], { cls = '', onclose, wide } = {}) {
  closeMenus();
  const d = h('dialog', { class: cls, 'aria-label': title }), shut = () => { if (!d.isConnected) return; d.close(); d.remove(); onclose?.(); };
  if (wide) d.style.width = `min(${wide}px, calc(100vw - 24px))`;
  d.append(h('header', h('h2', title), button('Close', shut, { ico: 'close', cls: 'only' })), h('div.content', content));
  if (buttons.length) d.append(h('footer', buttons.map(b => b.spacer ? h('span.grow') : button(b.label, () => { if (b.run?.() !== false) shut(); }, { ico: b.icon, cls: b.primary ? 'go' : b.danger ? 'danger' : '' }))));
  d.oncancel = e => { e.preventDefault(); shut(); };
  d.onkeydown = e => { e.stopPropagation(); if (e.key === 'Enter' && e.target.matches('input:not([type=checkbox])')) { const p = d.querySelector('footer .go'); if (p) { e.target.blur(); p.click(); } } };
  d.onpointerdown = e => { if (e.target !== d) return; const r = d.getBoundingClientRect(); if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) shut(); };
  layer().append(d);
  d.showModal();
  return Object.assign(shut, { el: d });
}
/** Ask yes or no; resolves to whether they said yes. */
export const confirm = (title, text, yes = 'Yes', { danger } = {}) => new Promise(done => { let said = false; dialog(title, h('p', text), [{ label: 'Cancel' }, { label: yes, primary: !danger, danger, run: () => { said = true; } }], { cls: 'small', onclose: () => done(said) }); });
/** Ask for one of a few things: [value, name, small print]. Resolves to the value, or null. */
export const askWhich = (title, list) => new Promise(done => {
  let said = null;
  const shut = dialog(title, h('div.which', list.map(([v, name, more]) => h('button', { type: 'button', onclick: () => { said = v; shut(); } }, h('span.what', name), more && h('small', more)))), [{ label: 'Cancel' }], { cls: 'small', onclose: () => done(said) });
});
/** Ask for one line of text; resolves to it, or null. */
export const askText = (title, value = '', label = 'Name', yes = 'OK') => new Promise(done => {
  let said = null;
  const i = h('input', { type: 'text', value, 'aria-label': label, autocomplete: 'off' });
  dialog(title, h('label.field', h('span', label), i), [{ label: 'Cancel' }, { label: yes, primary: true, run: () => { if (!i.value.trim()) return false; said = i.value.trim(); } }], { cls: 'small', onclose: () => done(said) });
  i.focus(); i.select();
});

let noteTimer = 0;
/** A short message at the foot of the screen. */
export function note(text, action, { bad, stay } = {}) {
  let el = document.getElementById('note');
  if (!el) { el = h('div', { id: 'note', role: 'status' }); layer().append(el); }
  el.className = bad ? 'bad' : '';
  el.replaceChildren(h('span', text));
  const shut = () => { el.classList.remove('up'); };
  if (action) el.append(button(action.label, () => { shut(); action.run(); }, { cls: 'plain' }));
  if (bad) el.append(button('Dismiss', shut, { ico: 'close', cls: 'only' }));
  void el.offsetWidth; el.classList.add('up'); note.hide = shut;
  clearTimeout(noteTimer); noteTimer = setTimeout(shut, stay ? 30000 : bad ? 12000 : action ? 7000 : 3200);
}

/** Type a value right on the drawing. */
export function ask(stage, { x, y, value = '', ok, label, centre, caret, lines }) {
  ask.shut?.();
  const i = lines ? h('textarea', { rows: 2, 'aria-label': label }) : h('input', { type: 'text', 'aria-label': label, autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false', enterkeyhint: 'done' });
  i.value = value;
  const el = h('div.ask', { class: lines ? 'lines' : '' }, i, lines && button('Done', () => finish(true), { cls: 'go' }));
  let open = true;
  const finish = keep => { if (!open) return; if (keep && i.value !== '' && (caret || lines || i.value !== value) && ok(i.value) === false) { i.classList.remove('no'); void i.offsetWidth; i.classList.add('no'); return; } open = false; ask.shut = null; el.remove(); };
  stage.append(el);
  const W = stage.clientWidth, w = el.offsetWidth, h2 = el.offsetHeight;
  el.style.left = Math.max(6, Math.min(W - w - 6, centre ? x - w / 2 : x)) + 'px'; el.style.top = Math.max(6, Math.min(stage.clientHeight - h2 - 6, centre ? y - h2 / 2 : y)) + 'px';
  i.onkeydown = e => { e.stopPropagation(); if (e.key === 'Escape') finish(false); else if (e.key === 'Enter' && (!lines || e.metaKey || e.ctrlKey)) { e.preventDefault(); finish(true); } };
  i.onblur = () => setTimeout(() => { if (open && !el.contains(document.activeElement)) finish(true); if (open && !lines) { open = false; ask.shut = null; el.remove(); } }, 60);
  ask.shut = () => finish(false);
  i.focus();
  if (caret) i.setSelectionRange(i.value.length, i.value.length); else i.select();
}

/** Something slow, with a way out. Returns {set(text, share), done()}. */
export function progress(title, stop) {
  const text = h('p', ' '), bar = h('div.bar', h('i')), d = h('dialog.small.wait', { 'aria-label': title }, h('div.content', h('h2', title), text, bar), stop && h('footer', button('Cancel', () => { stop(); end(); })));
  const end = () => { if (d.isConnected) { d.close(); d.remove(); } };
  d.oncancel = e => e.preventDefault();
  layer().append(d); d.showModal();
  return { show(el) { d.firstChild.prepend(el); }, set(t, k) { text.textContent = t; bar.classList.toggle('busy', k === undefined || k === null); bar.firstChild.style.width = Math.round((k || 0) * 100) + '%'; }, done: end };
}
