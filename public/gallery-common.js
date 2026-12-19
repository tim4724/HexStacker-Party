'use strict';

// =====================================================================
// Shared gallery helpers — card factory, URL builder, lazy loading,
// state persisted in localStorage so settings survive page nav.
// =====================================================================

var Gallery = (function() {
  var PLAYER_COLOR_NAMES = ['red', 'tangerine', 'honey', 'mint', 'teal', 'indigo', 'violet', 'magenta'];

  var DISPLAY_AR_DIMS = {
    '16x9': { w: 1920, h: 1080 },
    '21x9': { w: 2560, h: 1080 },
    '4x3':  { w: 1600, h: 1200 },
    '1x1':  { w: 1200, h: 1200 }
  };

  // Controller preview devices. Dimensions are CSS pixels in the device's
  // native portrait orientation. Orientation + browser-chrome toggles in the
  // UI derive the final iframe dims from these base values.
  var CONTROLLER_DEVICES = [
    { id: 'iphone15pm', label: 'iPhone 15 Pro Max', w: 430, h: 932 },
    { id: 'iphone14',   label: 'iPhone 14',         w: 390, h: 844 },
    { id: 'iphonese',   label: 'iPhone SE (3rd)',   w: 375, h: 667 },
    { id: 'pixel8',     label: 'Pixel 8',           w: 412, h: 915 },
    { id: 'galaxys23',  label: 'Galaxy S23',        w: 360, h: 780 },
    { id: 'zfoldcover', label: 'Galaxy Z Fold cover', w: 280, h: 653 }
  ];
  // Approximate visible browser chrome (address bar + system UI) that steals
  // viewport height when the page is not in fullscreen mode.
  var BROWSER_CHROME = { portrait: 120, landscape: 48 };

  function findDevice(id) {
    for (var i = 0; i < CONTROLLER_DEVICES.length; i++) {
      if (CONTROLLER_DEVICES[i].id === id) return CONTROLLER_DEVICES[i];
    }
    return CONTROLLER_DEVICES[1]; // iPhone 14 fallback
  }
  function computeControllerDims(state) {
    var dev = findDevice(state.controllerDevice);
    var w = dev.w, h = dev.h;
    if (state.controllerOrientation === 'landscape') { var t = w; w = h; h = t; }
    var chromePx = state.controllerBrowserChrome
      ? BROWSER_CHROME[state.controllerOrientation === 'landscape' ? 'landscape' : 'portrait']
      : 0;
    // iframeH is the page's visible viewport (device minus chrome). chromePx
    // renders as a gray bar above the iframe; the card's total aspect ratio
    // stays at the device's physical dims so devices are comparable on-screen.
    return { iframeW: w, iframeH: h - chromePx, chromePx: chromePx, label: dev.label };
  }

  var STATE_KEY = 'hex_gallery_state_v1';
  var defaults = {
    displayAR: '16x9',
    controllerDevice: 'iphone14',
    controllerOrientation: 'portrait',
    controllerBrowserChrome: false,
    players: 4,
    viewAs: 0,
    level: 1,
    lang: 'en',
    // 'long' swaps every roster to the 16-char LONG_NAMES fixture so the
    // shrink-to-fit name paths can be reviewed on any screen.
    names: 'standard'
  };
  function loadState() {
    try {
      var raw = localStorage.getItem(STATE_KEY);
      if (!raw) return Object.assign({}, defaults);
      return Object.assign({}, defaults, JSON.parse(raw));
    } catch (e) { return Object.assign({}, defaults); }
  }
  function saveState(state) {
    try { localStorage.setItem(STATE_KEY, JSON.stringify(state)); } catch (e) {}
  }

  // --- URL helpers ---
  function qs(obj) {
    var parts = [];
    for (var k in obj) {
      if (obj[k] === undefined || obj[k] === null || obj[k] === '') continue;
      parts.push(encodeURIComponent(k) + '=' + encodeURIComponent(obj[k]));
    }
    return parts.length ? '?' + parts.join('&') : '';
  }

  // 'standard' is the harness default — leave the param off entirely so the
  // URLs stay as short as they were before the toggle existed.
  function namesParam(state) {
    return state.names === 'long' ? 'long' : undefined;
  }

  function displayURL(state, scenario, levelOverride, extra) {
    var p = {
      test: 1, bg: 1, lang: state.lang,
      scenario: scenario,
      players: state.players,
      names: namesParam(state),
      level: levelOverride !== undefined ? levelOverride : state.level
    };
    if (extra) for (var k in extra) p[k] = extra[k];
    return '/' + qs(p);
  }

  function controllerURL(state, scenario, colorIdx, extra) {
    var p = {
      test: 1, bg: 1, lang: state.lang,
      scenario: scenario,
      color: colorIdx,
      level: state.level,
      players: state.players,
      names: namesParam(state),
      // Not a browser means the phone app (Paper Balloon launcher).
      platform: state.controllerBrowserChrome ? '' : 'paperballoon'
    };
    if (extra) for (var k in extra) p[k] = extra[k];
    // First path segment is the controller's roomCode — any value works in test mode.
    return '/GALLERY' + qs(p);
  }

  // --- Lazy loading queue ---
  // Limits concurrent iframe loads so we don't blow past browser connection
  // limits (ERR_INSUFFICIENT_RESOURCES). Queue drains when iframes emit
  // 'load' events or after a timeout fallback.
  var MAX_CONCURRENT = 6;
  var active = 0;
  var queue = [];
  // Paused while a header <select> popup is (or may be) open. Chrome closes
  // open <select> popups whenever an iframe load completes in the same
  // document, so we hold off starting new loads while the popup is visible.
  var paused = false;
  var pauseSafetyTimer = null;
  var PAUSE_SAFETY_MS = 3000;
  function setLoadingPaused(p) {
    if (paused === p) return;
    paused = p;
    clearTimeout(pauseSafetyTimer);
    pauseSafetyTimer = null;
    if (paused) {
      // Safety net: if a resume event is missed (focus stolen, devtools, etc.)
      // never stay paused longer than PAUSE_SAFETY_MS.
      pauseSafetyTimer = setTimeout(function() { setLoadingPaused(false); }, PAUSE_SAFETY_MS);
    } else {
      _drain();
    }
  }
  function _drain() {
    while (!paused && active < MAX_CONCURRENT && queue.length) {
      // Use `let` so each iteration closes over its own task/done/iframe.
      // With `var` (function-scoped), every concurrent `finish` would share
      // the same `done` and the first completion would silently no-op the rest.
      let task = queue.shift();
      let iframe = task.iframe;
      let url = task.url;
      let done = false;
      active++;
      let finish = function() {
        if (done) return; done = true;
        active--;
        task.onDone && task.onDone();
        _drain();
      };
      iframe.addEventListener('load', finish, { once: true });
      iframe.addEventListener('error', finish, { once: true });
      // Fallback: treat 8s without load event as done.
      setTimeout(finish, 8000);
      // Not `src`: every navigation would be one more step for the Back button.
      iframe.contentWindow.location.replace(url);
    }
  }
  function enqueueLoad(iframe, url, onDone) {
    queue.push({ iframe: iframe, url: url, onDone: onDone });
    _drain();
  }
  // Drop pending work but let in-flight loads finish naturally — zeroing
  // `active` here would push it negative as their `finish` callbacks fire.
  function resetQueue() { queue = []; }
  function dequeue(iframe) {
    queue = queue.filter(function(task) { return task.iframe !== iframe; });
  }

  // Auto-pause loading while a header <select> popup is open. Only selects
  // need this — buttons and number inputs have no popup that an iframe load
  // can clobber, and pausing on them caused stuck-paused states (e.g. the
  // reload button's pointerdown flipped pause=true but no focusout followed
  // because buttons don't retain focus on click).
  //
  // pointerdown is wired because Chrome may open the popup before focus
  // events fire, and we want the queue paused before any new load starts.
  // change resumes immediately (spec: popup is closed by the time change
  // fires), so the just-selected scenario renders without waiting for the
  // user to click outside the header.
  function autoPauseOnHeaderFocus() {
    var hdr = document.querySelector('header');
    if (!hdr) return;
    var selects = hdr.querySelectorAll('select');
    for (var i = 0; i < selects.length; i++) {
      var sel = selects[i];
      sel.addEventListener('pointerdown', function() { setLoadingPaused(true); });
      sel.addEventListener('focus', function() { setLoadingPaused(true); });
      sel.addEventListener('change', function() { setLoadingPaused(false); });
      sel.addEventListener('blur', function() { setLoadingPaused(false); });
    }
  }

  // --- Card factory ---
  function makeCard(opts) {
    // opts: { title, tag, frameClass, logical, url, loadNow }
    var card = document.createElement('div');
    card.className = 'card';

    var head = document.createElement('div');
    head.className = opts.slowMotion ? 'card-title with-speed' : 'card-title';
    var title = document.createElement('span');
    var titleText = document.createTextNode(opts.title);
    title.appendChild(titleText);
    // Appended even when opts.tag is falsy — _setLabel writes to this node
    // unconditionally when viewAs changes, so it has to exist from the start.
    // Empty span is a harmless no-op in layout (the .tag rule has no box
    // properties that would render with empty content).
    var tagEl = document.createElement('span');
    tagEl.className = 'tag';
    tagEl.textContent = opts.tag ? ' ' + opts.tag : '';
    title.appendChild(tagEl);
    head.appendChild(title);

    var actions = document.createElement('div'); actions.className = 'actions';
    // Replay button calls window.__TEST__.replay() inside the iframe so
    // animated scenarios (countdown, effects, entrance animations) can be
    // re-run without reloading the iframe. Scenarios that don't expose
    // __TEST__.replay silently no-op if the button is somehow clicked.
    function addReplayButton(label, description, speed) {
      var replayBtn = document.createElement('button');
      replayBtn.className = 'card-btn'; replayBtn.textContent = label;
      replayBtn.title = description;
      replayBtn.setAttribute('aria-label', description);
      replayBtn.addEventListener('click', function() {
        try {
          var win = iframe.contentWindow;
          var fn = win && win.__TEST__ && win.__TEST__.replay;
          if (typeof fn === 'function') fn(speed);
        } catch (_) { /* cross-origin or iframe not ready */ }
      });
      actions.appendChild(replayBtn);
    }
    if (opts.replayable) addReplayButton(opts.slowMotion ? '▶ Play' : '▶', opts.slowMotion ? 'Play animation' : 'Replay animation');
    if (opts.slowMotion) addReplayButton('▶ ¼×', 'Replay at quarter speed', 0.25);
    var link = document.createElement('a');
    link.className = 'open-link'; link.target = '_blank'; link.rel = 'noopener';
    link.textContent = 'open ↗'; link.href = opts.url;
    actions.appendChild(link);
    head.appendChild(actions);
    card.appendChild(head);

    var wrap = document.createElement('div');
    wrap.className = 'frame-wrap ' + opts.frameClass + ' pending';
    var chromeBar = document.createElement('div');
    chromeBar.className = 'chrome-bar';
    wrap.appendChild(chromeBar);
    var iframe = document.createElement('iframe');
    iframe.setAttribute('title', opts.title);
    wrap.appendChild(iframe);
    card.appendChild(wrap);

    // Mutable dim state — applyDims lets callers re-layout an existing card
    // (device swap, orientation flip) without rebuilding the iframe,
    // preserving its loaded content.
    var curW = opts.logical.w, curH = opts.logical.h, curChrome = opts.chromePx || 0;

    function applyDims(logical, chromePx) {
      curW = logical.w; curH = logical.h; curChrome = chromePx || 0;
      var totalH = curH + curChrome;
      wrap.style.aspectRatio = curW + ' / ' + totalH;
      if (curChrome > 0) {
        var pct = (curChrome / totalH * 100) + '%';
        chromeBar.style.display = 'block';
        chromeBar.style.height = pct;
        iframe.style.top = pct;
      } else {
        chromeBar.style.display = 'none';
        iframe.style.top = '0';
      }
      iframe.style.width = curW + 'px';
      iframe.style.height = curH + 'px';
      rescale();
    }
    function rescale() {
      var rect = wrap.getBoundingClientRect();
      if (!rect.width) return;
      iframe.style.transform = 'scale(' + (rect.width / curW) + ')';
    }
    applyDims(opts.logical, opts.chromePx || 0);
    requestAnimationFrame(rescale);
    new ResizeObserver(rescale).observe(wrap);

    // Generation counter — each loadUrl bumps it, and onDone early-exits if
    // it no longer matches. Needed because rapid _setUrl calls on an already-
    // loaded card queue multiple concurrent loadUrl calls whose `load` event
    // listeners all fire against the same iframe once the final src settles.
    // Without this guard, a superseded onDone would still run its
    // _pendingUrl chase + pending-class toggle logic against stale state.
    var _loadGen = 0;
    function loadUrl(url) {
      var gen = ++_loadGen;
      link.href = url;
      enqueueLoad(iframe, url, function() {
        if (gen !== _loadGen) return;
        wrap.classList.remove('pending');
        card._loaded = true;
        // Chase the latest URL if _setUrl stashed one while this load was
        // in flight (common during the IntersectionObserver → first-load
        // window). Always clear _pendingUrl afterwards — even when pending
        // === url — so a later _setUrl can't mistake a stale stash for a
        // fresh chase request and bounce back to the prior URL.
        var pending = card._pendingUrl;
        card._pendingUrl = null;
        if (pending && pending !== url) {
          wrap.classList.add('pending');
          loadUrl(pending);
        }
      });
    }

    card._initialUrl = opts.url;
    var mounted = false;
    card._mount = function() {
      if (mounted) return;
      mounted = true;
      loadUrl(card._initialUrl);
    };
    card._unmount = function() {
      if (!mounted) return;
      mounted = card._loaded = false;
      card._pendingUrl = null;
      _loadGen++;
      dequeue(iframe);
      wrap.classList.add('pending');
      iframe.contentWindow.location.replace('about:blank');
    };
    card._applyDims = applyDims;
    card._setLabel = function(newTitle, newTag) {
      titleText.nodeValue = newTitle;
      tagEl.textContent = newTag ? ' ' + newTag : '';
      iframe.setAttribute('title', newTitle);
    };
    // Retarget the card to a new URL. For already-mounted cards this swaps
    // the iframe src in place (no DOM rebuild); for cards still awaiting
    // lazy-mount it updates _initialUrl so lazyMount picks the new target,
    // and also stashes a _pendingUrl that the in-flight onDone (if any)
    // will chase after it settles.
    card._setUrl = function(url) {
      card._initialUrl = url;
      link.href = url;
      if (card._loaded) {
        wrap.classList.add('pending');
        loadUrl(url);
      } else {
        card._pendingUrl = url;
      }
    };
    return card;
  }

  // --- Intersection-based lazy mount ---
  // Observes cards and mounts them only when they approach viewport.
  // Avoids slamming the browser with 128 concurrent iframe loads on
  // initial render of the controller page.
  function lazyMount(cards) {
    if (!('IntersectionObserver' in window)) {
      // Graceful fallback: load all sequentially.
      for (var i = 0; i < cards.length; i++) cards[i]._mount();
      return;
    }
    var io = new IntersectionObserver(function(entries) {
      for (var i = 0; i < entries.length; i++) {
        if (entries[i].isIntersecting) {
          io.unobserve(entries[i].target);
          entries[i].target._mount();
        }
      }
    }, { rootMargin: '400px 0px' });
    for (var j = 0; j < cards.length; j++) io.observe(cards[j]);
  }

  // --- Display cards: live near the viewport, blank elsewhere ---
  // Each display owns a wasm instance and a WebGL context, and above its cap (16,
  // 8 on Android) a browser takes the oldest context away.
  var MAX_LIVE = 7;
  var LIVE_MARGIN = 400;
  var liveCards = [];
  function updateLive() {
    var height = window.innerHeight;
    // The cards of which most shows first, then those closest to the window. Among
    // equals the nearest to a line that moves down the window with the scroll
    // position: every card gets its turn, also when the window shows more than
    // MAX_LIVE.
    var line = height * window.scrollY / Math.max(1, document.documentElement.scrollHeight - height);
    var near = liveCards.map(function(card) {
      var r = card.getBoundingClientRect();
      // Below zero off screen: how far, in pixels.
      var shown = Math.min(r.bottom, height) - Math.max(r.top, 0);
      if (shown > 0) shown = Math.round(shown / r.height * 100) / 100;
      return { card: card, shown: shown, far: Math.abs((r.top + r.bottom) / 2 - line) };
    }).filter(function(c) { return c.shown >= -LIVE_MARGIN; })
      .sort(function(a, b) { return b.shown - a.shown || a.far - b.far; })
      .slice(0, MAX_LIVE).map(function(c) { return c.card; });
    liveCards.forEach(function(card) { if (near.indexOf(card) < 0) card._unmount(); });
    near.forEach(function(card) { card._mount(); });
  }
  var liveTimer = null;
  function scheduleLive() {
    clearTimeout(liveTimer);
    liveTimer = setTimeout(updateLive, 100);
  }
  // `strip` holds the cards; its size follows the window and the options.
  function keepNearLive(strip, cards) {
    if (!liveCards.length) window.addEventListener('scroll', scheduleLive, { passive: true });
    liveCards = cards;
    new ResizeObserver(scheduleLive).observe(strip);
  }

  // --- Mobile options toggle ---
  // Collapses the option groups behind a toggle on narrow screens. The button
  // is hidden at wider widths via CSS, so this handler is a no-op there.
  function initMobileOptionsToggle() {
    var toggle = document.getElementById('options-toggle');
    var hdr = document.querySelector('header');
    if (!toggle || !hdr) return;
    toggle.addEventListener('click', function() {
      var open = hdr.classList.toggle('options-open');
      toggle.setAttribute('aria-expanded', open ? 'true' : 'false');
      toggle.textContent = open ? '✕' : '⚙';
      toggle.setAttribute('aria-label', open ? 'Close options' : 'Options');
    });
  }

  // --- Shared control binders ---
  // state is mutated in place so all consumers observe the updated value
  // without an explicit get/set dance.
  function bindSelect(state, id, key, onChange, parse) {
    var el = document.getElementById(id);
    if (!el) return;
    if (state[key] !== undefined) el.value = String(state[key]);
    el.addEventListener('change', function(e) {
      state[key] = parse ? parse(e.target.value) : e.target.value;
      saveState(state); onChange();
    });
  }
  function bindCheckbox(state, id, key, onChange) {
    var el = document.getElementById(id);
    if (!el) return;
    el.checked = !!state[key];
    el.addEventListener('change', function(e) {
      state[key] = !!e.target.checked; saveState(state); onChange();
    });
  }

  return {
    PLAYER_COLOR_NAMES: PLAYER_COLOR_NAMES,
    DISPLAY_AR_DIMS: DISPLAY_AR_DIMS,
    CONTROLLER_DEVICES: CONTROLLER_DEVICES,
    BROWSER_CHROME: BROWSER_CHROME,
    computeControllerDims: computeControllerDims,
    loadState: loadState,
    saveState: saveState,
    displayURL: displayURL,
    controllerURL: controllerURL,
    makeCard: makeCard,
    lazyMount: lazyMount,
    keepNearLive: keepNearLive,
    resetQueue: resetQueue,
    setLoadingPaused: setLoadingPaused,
    autoPauseOnHeaderFocus: autoPauseOnHeaderFocus,
    initMobileOptionsToggle: initMobileOptionsToggle,
    bindSelect: bindSelect,
    bindCheckbox: bindCheckbox
  };
})();
