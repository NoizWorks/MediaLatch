// First-paint hints. The UI reconciles the extension storage after startup.
(function () {
  const root = document.documentElement;
  let theme = 'obsidian';
  if (typeof location !== 'undefined' && location.hash?.startsWith('#post:')) {
    root.dataset.embedded = 'true';
    root.dataset.embeddedPost = 'true';
  }
  try {
    const saved = localStorage.getItem('medialatch.uiTheme');
    if (saved === 'red') theme = 'sakura';
    else if (['sakura', 'dark', 'light'].includes(saved)) theme = saved;
    const motion = localStorage.getItem('medialatch.uiMotion');
    if (motion === 'full' || motion === 'reduced') root.dataset.motion = motion;
  } catch { /* Local storage can be unavailable inside an embedded frame. */ }
  if (typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches) {
    root.dataset.systemMotion = 'reduced';
  }
  root.dataset.theme = theme;
  root.classList.toggle('dark', theme !== 'light');
  document.querySelector('link[data-medialatch-favicon]')?.setAttribute('href', theme === 'sakura' ? './assets/sakura-favicon.svg' : '../icons/' + (theme === 'obsidian' ? 'red' : theme) + '-32.png');
})();
