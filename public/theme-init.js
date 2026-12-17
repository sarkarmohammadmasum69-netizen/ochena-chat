(function () {
  try {
    var t = localStorage.getItem('ochena_theme');
    if (t === 'light' || t === 'dark') document.documentElement.dataset.theme = t;
    var l = localStorage.getItem('ochena_lang');
    if (l === 'en' || l === 'bn') document.documentElement.lang = l;
  } catch (e) { /* private mode */ }
})();
