/* External CSP-safe boot script: applies saved palette & dark theme before first paint (zero FOUC) */
(function initThemeBeforePaint() {
  try {
    var raw =
      localStorage.getItem('sachar_theme_cache_v1') ||
      localStorage.getItem('sachar_local_settings_v1');
    var parsed = raw ? JSON.parse(raw) : null;
    var palette = (parsed && parsed.themePalette) || 'mediterranean';
    var theme = parsed && parsed.colorScheme === 'dark' ? 'dark' : 'light';
    var validPalettes = { mediterranean: 1, citrus: 1, ocean: 1, pomegranate: 1 };
    if (!validPalettes[palette]) palette = 'mediterranean';
    document.documentElement.setAttribute('data-palette', palette);
    document.documentElement.setAttribute('data-theme', theme);
    var colors = {
      mediterranean: { light: '#006B5E', dark: '#0D1514' },
      citrus: { light: '#8A5100', dark: '#17130E' },
      ocean: { light: '#1858A8', dark: '#0E141D' },
      pomegranate: { light: '#9C2F4F', dark: '#1A1114' },
    };
    var meta = document.getElementById('themeColorMeta');
    if (meta && colors[palette]) {
      meta.setAttribute('content', colors[palette][theme]);
    }
  } catch (_) {
    document.documentElement.setAttribute('data-palette', 'mediterranean');
    document.documentElement.setAttribute('data-theme', 'light');
  }
})();
