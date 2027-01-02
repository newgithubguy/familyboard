// Apply saved theme before first paint (separate file: CSP blocks inline scripts).
(function () {
  var FIXED = ['light', 'dark', 'skyblue', 'sunny', 'sunnysky', 'cloudy', 'rainy', 'snowy', 'storm'];
  try {
    var q = new URLSearchParams(location.search).get('theme');
    var lastUser = localStorage.getItem('fb-last-user');
    var t = q || (lastUser && localStorage.getItem('fb-theme-' + lastUser)) ||
      localStorage.getItem('fb-theme') || 'sunny';
    var resolved;
    if (FIXED.indexOf(t) >= 0) resolved = t;
    else if (t === 'weather') {
      // Last scheme the weather picked, so the board does not flash Light
      // while today's weather loads. app.js corrects it once weather lands.
      var cached = localStorage.getItem('fb-resolved-theme');
      resolved = FIXED.indexOf(cached) >= 0 ? cached : 'sunny';
    } else {
      resolved = matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
    }
    document.documentElement.dataset.theme = resolved;
  } catch (e) { document.documentElement.dataset.theme = 'sunny'; }
})();
