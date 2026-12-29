// Colours for the drawing area, read from the page's own CSS so light and dark
// drawings follow the rest of the app.
export const theme = {};
const rgb = s => { const m = /^#(..)(..)(..)$/.exec(s.trim()); return m ? [1, 2, 3].map(i => parseInt(m[i], 16) / 255) : [0, 0, 0]; };
export function readTheme() {
  const css = getComputedStyle(document.documentElement), v = n => css.getPropertyValue(n).trim();
  for (const k of ['paper', 'ink', 'accent', 'accent-ink', 'red', 'note', 'faint', 'guide', 'sky-top', 'sky-low', 'chrome']) theme[k] = v('--' + k) || '#000000';
  theme.font = v('--font') || 'system-ui, sans-serif';
  theme.gl = { paper: rgb(theme.paper), ink: rgb(theme.ink), accent: rgb(theme.accent), sky: [rgb(theme['sky-top']), rgb(theme['sky-low'])] };
  theme.dark = theme.gl.paper[0] < 0.5;
  return theme;
}
