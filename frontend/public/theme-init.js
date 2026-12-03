/* global window, document */
(function () {
  try {
    var mode = window.localStorage.getItem('partsignal:theme') || 'system';
    var dark =
      mode === 'dark' ||
      (mode !== 'light' &&
        window.matchMedia &&
        window.matchMedia('(prefers-color-scheme: dark)').matches);
    var resolved = dark ? 'dark' : 'light';
    document.documentElement.dataset.theme = resolved;
    document.documentElement.style.colorScheme = resolved;

    var storedTransparency = window.localStorage.getItem('partsignal:reduce-transparency');
    var reduceTransparency =
      storedTransparency === '1' ||
      (storedTransparency !== '0' &&
        Boolean(
          window.matchMedia &&
            window.matchMedia('(prefers-reduced-transparency: reduce)').matches,
        ));
    document.documentElement.dataset.reduceTransparency = reduceTransparency ? 'true' : 'false';
  } catch {
    document.documentElement.dataset.theme = 'light';
    document.documentElement.dataset.reduceTransparency = 'false';
  }
})();
