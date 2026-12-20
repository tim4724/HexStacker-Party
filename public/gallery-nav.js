'use strict';

// Single source for the gallery page navigation (Display / Phone / Artwork /
// TV): fills <nav data-gallery-nav> on every gallery page, the generated TV
// comparison included, and highlights the entry matching the current path.
(function() {

var PAGES = [
  { href: '/gallery', label: 'Display' },
  { href: '/gallery-controller', label: 'Phone' },
  { href: '/gallery-artwork', label: 'Artwork' },
  { href: '/gallery-tv/', label: 'TV' }
];

// Normalize a path for active-matching: legacy .html URLs and trailing
// slashes highlight the same entry as their clean form.
function normalize(p) {
  return p.replace(/\.html$/, '').replace(/\/$/, '') || '/';
}

// The script tag follows the nav on every page.
var nav = document.querySelector('nav[data-gallery-nav]');
for (var i = 0; i < PAGES.length; i++) {
  var a = document.createElement('a');
  a.href = PAGES[i].href;
  a.textContent = PAGES[i].label;
  if (normalize(window.location.pathname) === normalize(PAGES[i].href)) a.className = 'active';
  nav.appendChild(a);
}

})();
