// Small helpers for building the interface.
import * as U from '../units.js';
import { icon } from './icons.js';

/** h('button.big', {onclick, title}, 'text', child…) */
export function h(tag, props, ...kids) {
  const [name, ...cls] = tag.split('.'), el = document.createElement(name || 'div');
  if (cls.length) el.className = cls.join(' ');
  if (props && (typeof props !== 'object' || props.nodeType || Array.isArray(props))) { kids.unshift(props); props = null; }
  for (const k in props || {}) {
    const v = props[k];
    if (v === undefined || v === null || v === false) continue;
    if (k === 'class') el.className += ' ' + v; else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v); else if (k.startsWith('on')) el[k] = v; else if (k in el && k !== 'list' && k !== 'form' && typeof v !== 'string') el[k] = v; else el.setAttribute(k, v === true ? '' : v);
  }
  put(el, kids);
  return el;
}
function put(el, kids) { for (const k of kids) if (Array.isArray(k)) put(el, k); else if (k !== null && k !== undefined && k !== false && k !== 0) el.append(k); }
export const fill = (el, ...kids) => { el.replaceChildren(); put(el, kids); return el; };
export { icon };

export const button = (label, run, { ico, cls = '', title, on, disabled, key } = {}) => h('button', { type: 'button', class: cls, onclick: run, title: title || (key ? `${label} (${key})` : null), 'aria-label': label, 'aria-pressed': on === undefined ? null : String(!!on), disabled }, ico && icon(ico), cls.includes('only') ? null : h('span', label));

/**
 * One control from a description, as used by tools and the properties palette:
 * {kind: length|number|text|area|select|check|seg|button|info|color|type, label, value, set, …}
 */
export function control(app, d) {
  const units = app.doc?.units || 'mm';
  switch (d.kind) {
    case 'length': {
      const show = v => v === null || v === undefined || !isFinite(v) ? '' : U.length(v, units);
      return typed(d, show(d.value), s => { if (s.trim() === '' && d.empty) return d.set(null); const v = U.parseLength(s, units); return isFinite(v) && (d.min === undefined || v >= d.min) ? d.set(v) : false; }, U.imperial(units) ? 'text' : 'decimal');
    }
    case 'number': return typed(d, d.value === null || d.value === undefined ? '' : String(d.value), s => { const v = parseFloat(s.replace(',', '.')); return isFinite(v) && (d.min === undefined || v >= d.min) && (d.max === undefined || v <= d.max) ? d.set(v) : false; }, 'decimal');
    case 'text': return typed(d, d.value ?? '', s => d.set(s));
    case 'area': { const t = h('textarea', { rows: d.rows || 2, 'aria-label': d.label, placeholder: d.empty || null, disabled: d.fixed }); t.value = d.value ?? ''; t.onchange = () => d.set(t.value); t.onkeydown = e => e.stopPropagation(); return t; }
    case 'select': {
      const s = h('select', { 'aria-label': d.label, disabled: d.fixed, onchange: () => d.set(s.value) });
      const opts = d.options.some(([v]) => String(v) === String(d.value ?? '')) ? d.options : [[d.value ?? '', d.varies ? 'Varies' : d.missing || '–'], ...d.options];
      for (const [v, n] of opts) s.append(h('option', { value: v, selected: String(v) === String(d.value ?? '') }, n));
      s.value = String(d.value ?? '');
      return s;
    }
    case 'check': { const i = h('input', { type: 'checkbox', checked: !!d.value, disabled: d.fixed, onchange: () => d.set(i.checked) }); if (d.varies) i.indeterminate = true; return h('label.check', i, h('span', d.label)); }
    case 'seg': return h('div.seg', { role: 'group', 'aria-label': d.label }, d.options.map(([v, n, ico]) => h('button', { type: 'button', 'aria-pressed': String(v === d.value), onclick: () => d.set(v), title: n }, ico && icon(ico, 20), h('span', n))));
    case 'button': return button(d.label, d.run, { ico: d.icon, cls: (d.primary ? 'go' : '') + (d.on ? ' on' : ''), on: d.on });
    case 'color': { const i = h('input', { type: 'color', value: d.value, 'aria-label': d.label, onchange: () => d.set(i.value), oninput: d.live ? () => d.live(i.value) : null }); return i; }
    case 'type': return app.ui.typeButton(d);
    case 'node': return d.node;
    default: return h('span.info', d.value ?? '');
  }
}
function typed(d, text, set, mode = 'text') {
  const i = h('input', { type: 'text', inputmode: mode, 'aria-label': d.label, placeholder: d.varies ? 'Varies' : d.empty || null, disabled: d.fixed, autocomplete: 'off', autocapitalize: d.kind === 'text' ? 'sentences' : 'off', spellcheck: 'false', enterkeyhint: 'done' });
  i.value = d.varies ? '' : text;
  let was = i.value;
  i.onfocus = () => { if (d.kind !== 'text') requestAnimationFrame(() => document.activeElement === i && i.select()); };
  i.onkeydown = e => { e.stopPropagation(); if (e.key === 'Enter') i.blur(); if (e.key === 'Escape') { i.value = was; i.blur(); } };
  i.onchange = () => { if (i.value === was) return; if (set(i.value) === false) { i.value = was; i.classList.remove('no'); void i.offsetWidth; i.classList.add('no'); } else was = i.value; };
  return d.suffix ? h('span.unit', i, h('span', d.suffix)) : i;
}
/** A labelled row. */
export function row(app, d) {
  if (d.kind === 'check' || d.kind === 'button') return h('div.row.wide', control(app, d));
  return h('div.row', { class: d.kind === 'info' ? 'fixed' : d.kind === 'area' ? 'tall' : '' }, h('span.name', { title: d.label }, d.label), control(app, d));
}

export const plural = (n, one, many = one + 's') => `${n.toLocaleString()} ${n === 1 ? one : many}`;
export const clean = s => String(s ?? '').replace(/[\\/:*?"<>|]+/g, ' ').trim() || 'Untitled';
