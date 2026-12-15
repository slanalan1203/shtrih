export const preferenceKey = 'shtrih.theme';
export const darkQuery = '(prefers-color-scheme: dark)';
export const themeColors = { light: '#f6f7f4', dark: '#111513' };

// Before the first paint, including direct room and invitation links. Never
// insert a storage value into the document, only the two known scheme names.
export const themeInit = `(function () {
  var p;
  try { p = sessionStorage.getItem('${preferenceKey}'); } catch {}
  try { if (!p) p = localStorage.getItem('${preferenceKey}'); } catch {}
  var dark = p === 'dark' || (p !== 'light' && matchMedia('${darkQuery}').matches);
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
})();`;
