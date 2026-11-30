// Nexin Systems website — shared behaviour (WS-K K3): the phone menu and the wizard's step list.
// No dependencies. Above 900px both controls are hidden by CSS and this script does nothing visible.
(function () {
  var d = document, wide = window.matchMedia('(min-width: 900px)');

  // ── phone menu ──
  var nav = d.querySelector('.nav'), toggle = d.querySelector('.menu-toggle');
  function setNav(open) {
    if (!nav || !toggle) return;
    nav.classList.toggle('open', open);
    toggle.setAttribute('aria-expanded', open ? 'true' : 'false');
    toggle.setAttribute('aria-label', open ? 'Close menu' : 'Open menu');
  }
  if (nav && toggle) {
    toggle.addEventListener('click', function (e) { e.stopPropagation(); setNav(!nav.classList.contains('open')); });
    d.addEventListener('click', function (e) { if (nav.classList.contains('open') && !nav.contains(e.target)) setNav(false); });
    d.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && nav.classList.contains('open')) { setNav(false); toggle.focus(); }
    });
    var links = d.getElementById('nav-links');
    if (links) links.addEventListener('click', function (e) { if (e.target.closest('a')) setNav(false); });
  }

  // ── wizard: the step list collapses into one "current step" button on phones ──
  var rail = d.getElementById('rail'), railToggle = d.getElementById('rail-toggle');
  function setRail(open) {
    if (!rail || !railToggle) return;
    rail.classList.toggle('open', open);
    railToggle.setAttribute('aria-expanded', open ? 'true' : 'false');
  }
  if (rail && railToggle) {
    var label = d.getElementById('rail-toggle-label'), steps = d.getElementById('rail-steps'), progress = d.getElementById('rail-progress');
    var update = function () {
      var cur = steps.querySelector('.rail-step.cur');
      var text = (cur ? cur.textContent.trim() : 'Steps') + (progress ? ' · ' + progress.textContent.trim() : '');
      if (label.textContent !== text) label.textContent = text;
    };
    railToggle.addEventListener('click', function () { setRail(!rail.classList.contains('open')); });
    steps.addEventListener('click', function () { if (!wide.matches) setRail(false); });
    var mo = new MutationObserver(update);
    mo.observe(steps, { childList: true, subtree: true, attributes: true, attributeFilter: ['class'] });
    if (progress) mo.observe(progress, { childList: true, characterData: true, subtree: true });
    update();
  }

  // rotating or resizing to desktop closes both
  var onWide = function (e) { if (e.matches) { setNav(false); setRail(false); } };
  if (wide.addEventListener) wide.addEventListener('change', onWide); else if (wide.addListener) wide.addListener(onWide);
})();
