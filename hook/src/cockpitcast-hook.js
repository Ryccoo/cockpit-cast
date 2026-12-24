// ===== CockpitCast hook (appended to the stock BaseInstrument.js by hook/build-hook.mjs) =====
// On every instrument page:
//   - tells the CockpitCast host on this PC which instruments the page holds (element tag, url, size).
//     The host learns the big ones as glass displays and answers with its display table
//     (instrument key -> display id + two marker colours), so new displays need no rebuild of this file;
//   - for instruments in that table: paints the two marker pixels at the display's top-left corner, so
//     capture.dll can tell which DirectX texture is which display, keeps static displays redrawn with a
//     1 px heartbeat, and reports where the display sits in the page so capture.dll can crop it;
//   - passes cockpit controls pressed on CockpitCast screens to the cockpit: H-events to its instruments,
//     sim key events (K:) to the sim;
//   - passes a finger on a CockpitCast screen to the displays that take the mouse in the cockpit too (touch
//     controllers such as the G3000's GTC, and the sim's tablet), and two fingers there as the mouse wheel;
//   - on the page of the sim's tablet (EFB): pops it out when the host asks.
// Pages without instruments do nothing. Without the host the hook paints only the built-in table.
//
// Instrument key: the element tag, plus "#<n>" when the instrument's url has Index=<n> (cockpits with two
// of the same instrument). The table may hold either form; the exact key wins.
(function () {
  if (window.__cockpitCastHook) return;
  window.__cockpitCastHook = 1;

  // Built-in table, filled in by build-hook.mjs from config/displays.json. Replaced by the host's table.
  var DISPLAYS = /*__DISPLAYS__*/ {};
  var HOST_URL = 'ws://127.0.0.1:' + /*__PORT__*/ 8800 + '/hook';
  var VERSION = /*__VERSION__*/ 'dev';
  var INST_URL = '/pages/vcockpit/instruments/';
  var MARK_CLASS = '__cockpitcast_marker';

  // The sim's own tablet (EFB) is not a cockpit instrument: its page draws straight into <body>
  // (efb_ui.html, efb_panel.html), or an element's url names efb_cockpit.html. One key for each kind of
  // page ("efb-tablet:ui"), since the toolbar's window and the tablet in the cockpit may both be open.
  var EFB = /\/efb_ui\/efb_os\/efb_([a-z0-9]{1,20})\.html/i;
  function efbKind(el) {
    var m = EFB.exec(el === document.body ? String(location.href) : el.getAttribute('url') || '');
    return m ? m[1].toLowerCase() : '';
  }

  function keyOf(el) {
    var efb = efbKind(el);
    if (efb) return 'efb-tablet:' + efb;
    var tag = el.tagName.toLowerCase();
    var url = el.getAttribute('url') || '';
    // WASM gauges all share one element tag; the gauge name in the url tells them apart
    // (e.g. wasm-instrument:pfd).
    var g = /[?&]wasm_gauge=([A-Za-z0-9_.-]{1,40})/i.exec(url);
    if (g) tag += ':' + g[1].toLowerCase();
    var m = /[?&]index=(\d{1,2})\b/i.exec(url);
    return m ? tag + '#' + m[1] : tag;
  }
  // The cockpit panel this page draws ("vcockpit10", from the aircraft's panel.cfg via VCockpit.js), or ''.
  function panelName() {
    try {
      var n = typeof globalPanelData !== 'undefined' && globalPanelData ? String(globalPanelData.sName).toLowerCase() : '';
      return /^[a-z0-9_-]{1,36}$/.test(n) ? n : '';
    } catch (e) { return ''; }
  }
  // Where an instrument sits in the cockpit, for telling copies of one instrument apart (the A330's two
  // MCDUs): its panel ("vcockpit10"), and when the panel holds the same instrument more than once, its
  // place among them, left to right then top to bottom ("vcockpit05-2"). Both come from the aircraft's
  // panel.cfg, so they are the same every flight. The host keys such copies' displays "<key>@<place>".
  function placeOf(el) {
    var panel = panelName();
    if (!panel) return '';
    try {
      var list = globalPanelData.daInstruments || [], guid = el.getAttribute('guid'), me = null, same = [], i;
      for (i = 0; i < list.length; i++) if (String(list[i].iGUId) === guid) me = list[i];
      if (!me || !me.vPosAndSize) return panel;
      for (i = 0; i < list.length; i++) if (list[i].sUrl === me.sUrl && list[i].vPosAndSize) same.push(list[i]);
      if (same.length < 2) return panel;
      same.sort(function (a, b) { return (a.vPosAndSize.x - b.vPosAndSize.x) || (a.vPosAndSize.y - b.vPosAndSize.y); });
      return panel + '-' + (same.indexOf(me) + 1);
    } catch (e) { return panel; }
  }
  // The table entry for an instrument and the key it was found under: the copy at its place, then the
  // key, then the bare tag.
  function lookup(key, el) {
    var panel = placeOf(el);
    var keys = panel ? [key + '@' + panel, key, key.split('#')[0]] : [key, key.split('#')[0]];
    for (var i = 0; i < keys.length; i++) if (DISPLAYS[keys[i]]) return { def: DISPLAYS[keys[i]], key: keys[i] };
    return null;
  }
  function isInstrument(el) {
    try { return typeof BaseInstrument !== 'undefined' && el instanceof BaseInstrument; } catch (e) { return false; }
  }

  // Does the display take the mouse in the cockpit? The sim asks each instrument the same (isInteractive).
  function takesTouch(el) {
    if (efbKind(el)) return true;
    try { return el.isInteractive === true; } catch (e) { return false; }
  }

  // All instrument elements on the page: elements whose url points at an instrument, and instrument
  // objects among the first two levels under <vcockpit-panel>.
  function findInstruments() {
    var out = [];
    function add(el) {
      if (!el || out.indexOf(el) >= 0) return;
      var url = (el.getAttribute('url') || '').toLowerCase();
      if (url.indexOf(INST_URL) >= 0 || efbKind(el) || isInstrument(el)) out.push(el);
    }
    if (document.body && efbKind(document.body)) add(document.body);
    var els = document.querySelectorAll('[url]');
    for (var i = 0; i < els.length; i++) add(els[i]);
    var panels = document.querySelectorAll('vcockpit-panel');
    for (var p = 0; p < panels.length; p++) {
      var kids = panels[p].children;
      for (var k = 0; k < kids.length; k++) {
        add(kids[k]);
        for (var g = 0; g < kids[k].children.length; g++) add(kids[k].children[g]);
      }
    }
    return out;
  }

  // An element's place on the page; the EFB's page is the display, whatever size its <body> says.
  function rectOf(el) {
    if (el !== document.body) return el.getBoundingClientRect();
    return { left: 0, top: 0, right: window.innerWidth, bottom: window.innerHeight, width: window.innerWidth, height: window.innerHeight };
  }

  function describe(el) {
    var r = rectOf(el), dpr = window.devicePixelRatio || 1;
    var templateID = null, identifier = null;
    try { if (typeof el.templateID === 'string') templateID = el.templateID; } catch (e) {}
    try { if (typeof el.instrumentIdentifier === 'string') identifier = el.instrumentIdentifier; } catch (e) {}
    return {
      key: keyOf(el), tag: el.tagName.toLowerCase(), url: (el.getAttribute('url') || (el === document.body ? String(location.href) : '')).slice(0, 300),
      templateID: templateID, identifier: identifier, panel: placeOf(el) || null, detail: detailOf(el),
      w: Math.round(r.width * dpr), h: Math.round(r.height * dpr)
    };
  }

  // For the host's log when two pages report the same key: what tells the copies apart (the page's
  // address, the instrument's index and attributes, its panel's name, size and place in the panel).
  function attrs(el) {
    var out = [];
    if (!el || !el.attributes) return out;
    for (var i = 0; i < el.attributes.length && i < 12; i++) {
      var a = el.attributes[i];
      if (a.name !== 'url' && a.name !== 'style') out.push(a.name + '=' + String(a.value).slice(0, 60));
    }
    return out;
  }
  function detailOf(el) {
    var d = { href: String(location.href).slice(0, 200) };
    try { if (el.instrumentIndex !== undefined) d.index = String(el.instrumentIndex); } catch (e) {}
    d.attrs = attrs(el);
    try {
      var pd = typeof globalPanelData !== 'undefined' ? globalPanelData : null;
      if (pd) {
        d.panel = String(pd.sName);
        if (pd.vDisplaySize) d.panelSize = pd.vDisplaySize.x + 'x' + pd.vDisplaySize.y;
        var list = pd.daInstruments || [];
        for (var n = 0; n < list.length; n++) {
          if (String(list[n].iGUId) !== el.getAttribute('guid')) continue;
          d.place = n + ' of ' + list.length;
          var v = list[n].vPosAndSize;
          if (v) d.pos = v.x + ',' + v.y + ' ' + v.z + 'x' + v.w;
        }
      }
    } catch (e) {}
    try { return JSON.stringify(d).slice(0, 900); } catch (e) { return null; }
  }

  // Visible part of an element in page (CSS) pixels, clipped to the viewport.
  function visibleRect(el) {
    var r = rectOf(el);
    var vw = window.innerWidth, vh = window.innerHeight;
    var left = Math.max(0, Math.round(r.left)), top = Math.max(0, Math.round(r.top));
    var right = Math.min(vw, Math.round(r.right)), bottom = Math.min(vh, Math.round(r.bottom));
    return { x: left, y: top, w: Math.max(0, right - left), h: Math.max(0, bottom - top), vw: vw, vh: vh };
  }

  function pixel(left, rgb) {
    var p = document.createElement('div');
    p.style.cssText = 'position:absolute;left:' + left + 'px;top:0;width:1px;height:1px;' +
      'background-color:rgb(' + rgb[0] + ',' + rgb[1] + ',' + rgb[2] + ') !important;';
    return p;
  }

  // The marker is a fixed-position element at the display's visible top-left corner, so its texture
  // position is exactly the read point we report.
  function ensureMarker(item, rect) {
    var key = item.def.id + '@' + rect.x + ',' + rect.y + ':' + item.def.px.join(',');
    var m = item.marker;
    if (m && m.isConnected && m.getAttribute('data-want') === key) return;
    if (m && m.isConnected) m.parentNode.removeChild(m);
    m = document.createElement('div');
    m.className = MARK_CLASS;
    m.appendChild(pixel(0, item.def.px[0]));
    m.appendChild(pixel(1, item.def.px[1]));
    (document.body || document.documentElement).appendChild(m);
    item.marker = m;
    m.setAttribute('data-want', key);
    m.style.cssText = 'position:fixed;left:' + rect.x + 'px;top:' + rect.y + 'px;width:2px;height:1px;' +
      'z-index:2147483647;pointer-events:none;';
  }
  function removeMarkers(keep) {
    var all = document.querySelectorAll('.' + MARK_CLASS);
    for (var i = 0; i < all.length; i++) if (keep.indexOf(all[i]) < 0) all[i].parentNode.removeChild(all[i]);
  }

  var heartbeat = null, beatOn = false;
  function ensureHeartbeat() {
    if (heartbeat && heartbeat.parentNode) return;
    heartbeat = document.createElement('div');
    heartbeat.style.cssText = 'position:fixed;right:0;bottom:0;width:1px;height:1px;pointer-events:none;' +
      'z-index:2147483647;background-color:rgb(0,0,0);';
    (document.body || document.documentElement).appendChild(heartbeat);
  }

  // ---- link to the host (best effort, retried slowly) ----
  var ws = null, wsOpen = false, retryMs = 5000, nextTry = 0;
  var lastLayout = '', invSent = '', lastBright = '';
  function connect(names) {
    var now = Date.now();
    if (ws || now < nextTry) return;
    nextTry = now + retryMs;
    retryMs = Math.min(retryMs * 2, 60000);
    try {
      var s = new WebSocket(HOST_URL);
      ws = s;
      s.onopen = function () {
        wsOpen = true;
        retryMs = 5000;
        lastLayout = '';
        invSent = '';
        lastBright = '';
        efbSent = '';
        sendText(JSON.stringify({ type: 'hello', page: names + ' ' + location.pathname, version: VERSION }));
      };
      s.onmessage = function (ev) {
        var msg;
        try { msg = JSON.parse(ev.data); } catch (e) { return; }
        if (msg && msg.type === 'displays' && msg.table && typeof msg.table === 'object') {
          DISPLAYS = msg.table;
          items = null; // match the instruments against the new table on the next tick
        } else if (msg && msg.type === 'hEvent') {
          press(msg.name);
        } else if (msg && msg.type === 'kEvent') {
          keyEvent(msg.name, msg.value);
        } else if (msg && msg.type === 'pointer') {
          pointer(msg);
        } else if (msg && msg.type === 'zoom') {
          zoom(msg);
        } else if (msg && msg.type === 'efb') {
          wantPopOut = msg.popOut === true;
          if (onEfbPage()) changedByHost();
        }
      };
      s.onclose = s.onerror = function () {
        wsOpen = false;
        if (ws !== s) return;
        ws = null;
        for (var id in fingers) letGo(id); // nobody is left to lift them
        for (id in lists) letGo(id);
      };
    } catch (e) { ws = null; }
  }
  function changedByHost() { updateEfb(); try { tick(); } catch (e) {} }
  function sendText(text) {
    try { ws.send(text); } catch (e) {}
  }

  // A cockpit control pressed on a CockpitCast screen (the host checked who and what). Delivered the way the
  // sim's VCockpit.js delivers a click in the cockpit: every instrument under #panel gets
  // onInteractionEvent([name]), unless its url says noEvent. Each call is guarded, so one failing
  // instrument never breaks another.
  var EVENT_NAME = /^[A-Za-z0-9_:.#-]{1,80}$/;
  function press(name) {
    if (typeof name !== 'string' || !EVENT_NAME.test(name)) return;
    var panel = document.getElementById('panel');
    var kids = panel ? panel.children : [];
    for (var i = 0; i < kids.length; i++) {
      var inst = kids[i];
      if (!inst || typeof inst.onInteractionEvent !== 'function') continue;
      try { if (inst.urlConfig && inst.urlConfig.noEvent) continue; } catch (e) {}
      try { inst.onInteractionEvent([name]); } catch (e) {}
    }
  }
  // A sim key event (autopilot keys, heading bug, altitude select), the way instrument code fires them.
  var KEY_NAME = /^[A-Z0-9_]{1,60}$/;
  function keyEvent(name, value) {
    if (typeof name !== 'string' || !KEY_NAME.test(name) || typeof SimVar === 'undefined') return;
    var v = typeof value === 'number' && isFinite(value) ? Math.round(value) : 0;
    try { SimVar.SetSimVarValue('K:' + name, 'number', v); } catch (e) {}
  }

  // A finger on a CockpitCast screen (the host checked who): the mouse events a click at that point makes.
  // x and y are 0-1 within the display. Only displays that take the mouse in the cockpit get them.
  // One finger for each display, so two displays on one page do not mix: { over, on }, the element under it
  // and the one it went down on (null: not pressed).
  var fingers = {};
  function fire(f, el, type, x, y, bubbles, related) {
    var o = { bubbles: bubbles, cancelable: bubbles, view: window, detail: 1, clientX: x, clientY: y, screenX: x, screenY: y,
      button: 0, buttons: f.on && type !== 'click' ? 1 : 0, relatedTarget: related || null };
    var e;
    try { e = new MouseEvent(type, o); } catch (err) {
      e = document.createEvent('MouseEvents');
      e.initMouseEvent(type, o.bubbles, o.cancelable, window, 1, x, y, x, y, false, false, false, false, 0, o.relatedTarget);
    }
    el.dispatchEvent(e);
  }
  function hover(f, el, x, y) {
    if (el === f.over) return;
    var old = f.over, n;
    f.over = el;
    if (old && old.isConnected) {
      fire(f, old, 'mouseout', x, y, true, el);
      for (n = old; n && n.nodeType === 1 && !(el && n.contains(el)); n = n.parentNode) fire(f, n, 'mouseleave', x, y, false, el);
    }
    if (!el) return;
    fire(f, el, 'mouseover', x, y, true, old);
    var chain = [];
    for (n = el; n && n.nodeType === 1 && !(old && old.isConnected && n.contains(old)); n = n.parentNode) chain.unshift(n);
    for (var i = 0; i < chain.length; i++) fire(f, chain[i], 'mouseenter', x, y, false, old);
  }
  // The finger is gone without a click: whatever it held ends. The pointer leaves the element first and the
  // button comes up outside it, so nothing is pressed and drags end. A WASM gauge hears only its own canvas, and a
  // map or chart that was moved only itself (it would go on moving with the next finger).
  function letGo(display) {
    if (lists[display]) {
      clearTimeout(lists[display].timer);
      delete lists[display];
    }
    var f = fingers[display];
    if (!f) return;
    delete fingers[display];
    var held = f.on;
    f.on = null;
    try { hover(f, null, -1, -1); } catch (e) {}
    if (!held) return;
    try { fire(f, (held.isConnected && held.closest && held.closest('wasm-sim-canvas')) || (f.own && f.own.isConnected && f.own) || document.body, 'mouseup', -1, -1, true); } catch (e) {}
  }
  function pointer(msg) {
    if (msg.kind === 'cancel') { letGo(msg.display); return; }
    var at = place(msg);
    if (at) try { touch(msg.display, document.elementFromPoint(at.x, at.y), msg.kind, at.x, at.y); } catch (e) {}
    else if (msg.kind === 'up') letGo(msg.display);
  }
  // A place on a display (0-1) in the page's pixels; null when it is not here or takes no touches.
  function place(msg) {
    if (!items) try { rescan(); } catch (e) {} // a new table came meanwhile
    var it = null;
    for (var i = 0; items && i < items.length; i++) if (items[i].def.id === msg.display && takesTouch(items[i].el)) it = items[i];
    if (!it || !(msg.x >= 0 && msg.x <= 1 && msg.y >= 0 && msg.y <= 1)) return null;
    var r = visibleRect(it.el);
    return { x: Math.min(r.x + msg.x * r.w, r.x + r.w - 1), y: Math.min(r.y + msg.y * r.h, r.y + r.h - 1) };
  }
  // Two fingers moved apart (steps > 0) or together: maps and charts zoom with the mouse wheel here, a
  // notch at a time.
  function zoom(msg) {
    var n = Math.round(Math.abs(msg.steps)), at = place(msg);
    var el = at && n >= 1 && n <= 10 ? document.elementFromPoint(at.x, at.y) : null;
    if (el && onEfbPage() && !(fingers[msg.display] && fingers[msg.display].on)) {
      try { mouse(msg.display, el, 'move', at.x, at.y); } catch (e) {} // maps zoom around the mouse
    }
    for (var i = 0; el && i < n; i++) {
      try {
        el.dispatchEvent(new WheelEvent('wheel', { bubbles: true, cancelable: true, view: window, clientX: at.x, clientY: at.y,
          screenX: at.x, screenY: at.y, deltaY: msg.steps > 0 ? -100 : 100, deltaMode: 0 }));
      } catch (e) {}
    }
  }
  // A finger on an EFB page, or on a list that scrolls. Two things a mouse does not do:
  // - Lists: a finger that moves along one scrolls it and presses nothing (a mouse needs its wheel for that).
  // - Its press waits until it is sure what the finger does: it lifts, stays HOLD_MS or moves. Some EFB buttons
  //   act on "mousedown", so the first of two fingers, or a scroll, would press them. A map waits for longer: it
  //   needs a press only to be moved.
  // { x, y: where it went down or began to scroll, h, v: the lists that scroll sideways and up and down,
  // own: what drags by itself there, timer: the waiting press, waits: it has not come yet,
  // along: the list it scrolls, by: scrollTop or scrollLeft, from: its value then }
  var lists = {}, HOLD_MS = 150;
  function dragsItself(n) {
    return n.onmousemove || n.onwheel || n.type === 'range' || n.tagName === 'CANVAS' || (n.classList && n.classList.contains('slider'));
  }
  function fingerOn(el, x, y) {
    var l = { x: x, y: y, h: null, v: null, own: null, timer: 0, waits: true, along: null, by: '', from: 0 };
    for (var n = el; n && n.nodeType === 1 && n !== document.body; n = n.parentNode) {
      var s = getComputedStyle(n), more = /auto|scroll/;
      if (!l.v && more.test(s.overflowY) && n.scrollHeight > n.clientHeight + 1) l.v = n;
      if (!l.h && more.test(s.overflowX) && n.scrollWidth > n.clientWidth + 1) l.h = n;
      if (dragsItself(n)) { // theirs, unless a list lies on top of them
        if (!l.v && !l.h) l.own = n;
        break;
      }
    }
    if (l.v || l.h) return l;
    if (!l.own && el.tagName === 'IMG') { // a chart, not an icon
      var r = el.getBoundingClientRect();
      if (r.width > innerWidth * 0.3 || r.height > innerHeight * 0.3) l.own = el;
    }
    return onEfbPage() ? l : null;
  }
  function touch(display, el, kind, x, y) {
    if (kind === 'down') {
      if (lists[display]) letGo(display); // its "up" got lost
      var on = el && fingerOn(el, x, y);
      if (on) {
        letGo(display);
        lists[display] = on;
        if (!on.own) on.timer = setTimeout(function () { pressLate(display, on); }, HOLD_MS);
        return;
      }
    }
    var l = lists[display];
    if (!l) { mouse(display, el, kind, x, y); return; }
    var dx = x - l.x, dy = y - l.y, waited = l.waits;
    if (!l.along && Math.max(Math.abs(dx), Math.abs(dy)) > Math.max(6, innerWidth * 0.02)) {
      var down = Math.abs(dy) >= Math.abs(dx);
      l.along = down ? l.v : l.h;
      l.by = down ? 'scrollTop' : 'scrollLeft';
      if (l.along) {
        letGo(display); // without a click
        lists[display] = l;
        l.x = x;
        l.y = y;
        l.from = l.along[l.by];
      } else { // no list, or across it: a drag, as with the mouse
        pressLate(display, l);
        delete lists[display];
      }
    } else if (l.along) l.along[l.by] = l.from - (l.by === 'scrollTop' ? dy : dx);
    if (kind === 'up') {
      if (!l.along) pressLate(display, l);
      delete lists[display];
    }
    if (l.along || l.waits) return;
    // The press may have changed the page: what lies under the finger now?
    mouse(display, waited ? document.elementFromPoint(x, y) : el, kind, x, y);
  }
  // The press that waited, where the finger went down.
  function pressLate(display, l) {
    if (!l.waits) return;
    clearTimeout(l.timer);
    l.waits = false;
    try { mouse(display, document.elementFromPoint(l.x, l.y), 'down', l.x, l.y); } catch (e) {}
    if (fingers[display]) fingers[display].own = l.own;
  }
  function mouse(display, el, kind, x, y) {
    if (kind === 'down' && fingers[display] && fingers[display].on) letGo(display); // its "up" got lost
    if (!el) { if (kind === 'up') letGo(display); return; }
    var f = fingers[display] || (fingers[display] = { over: null, on: null });
    hover(f, el, x, y);
    fire(f, el, 'mousemove', x, y, true);
    if (kind === 'down') {
      f.on = el;
      fire(f, el, 'mousedown', x, y, true);
    } else if (kind === 'up') {
      var from = f.on;
      f.on = null;
      fire(f, el, 'mouseup', x, y, true);
      // Like a browser: the click goes to the closest element that holds both ends of the press.
      while (from && !from.contains(el)) from = from.parentNode;
      if (from && from.nodeType === 1) fire(f, from, 'click', x, y, true);
    }
  }

  // ---- the EFB's pop-out window (host/src/efb.mjs says when) ----
  var wantPopOut = false;
  var efbShown = false, efbExternal = false; // in the sim's EFB window on the main screen; popped out
  var popped = false, popTried = 0; // popped out by us; when we asked for it (0: not since the host wants it)
  // When we asked for a pop-out that has not opened yet. One that opens within OPEN_MS is ours, also when nobody
  // wants it any more (the host closes it then); a later one is the person's. We do not ask again meanwhile.
  var asked = 0, OPEN_MS = 15000;
  var efbSent = '';
  function onEfbPage() { return !!document.body && !!efbKind(document.body); }
  function updateEfb() {
    if (!onEfbPage()) return;
    // Pop out once each time the host starts wanting it: a window the person closed stays closed.
    if (!wantPopOut) popTried = 0;
    else if (!popTried && !efbExternal && !efbShown && Date.now() - asked > OPEN_MS) {
      popTried = asked = Date.now();
      popped = true;
      try { Coherent.trigger('EXTERNALIZE'); } catch (e) { popped = false; }
    }
    if (popped && !efbExternal && Date.now() - popTried > 3000) popped = false; // did not open, or closed again
    var state = JSON.stringify({ type: 'efb', external: efbExternal, popped: popped && efbExternal, w: window.innerWidth, h: window.innerHeight });
    if (wsOpen && state !== efbSent) { efbSent = state; sendText(state); }
  }
  if (EFB.test(String(location.href))) {
    try {
      var changed = function () { updateEfb(); try { tick(); } catch (e) {} };
      var external = function (on) {
        if (on && !efbExternal && asked) popped = Date.now() - asked < OPEN_MS;
        if (on) asked = 0;
        else if (efbExternal) popped = false;
        efbExternal = on;
      };
      Coherent.on('RENDER_ON_SCREEN', function (v) { efbShown = !!v; changed(); });
      Coherent.on('EXTERNALIZED', function (v) { external(!!v); changed(); });
      Coherent.on('REFRESH_DATA', function (d) { if (d) { efbShown = !!d.is_rendered_on_screen; external(!!d.is_externalized); changed(); } });
      window.addEventListener('resize', changed);
    } catch (e) {}
  }

  // ---- once a second ----
  var instruments = [], items = null, inventory = '', scans = 0;
  function rescan() {
    instruments = findInstruments();
    items = [];
    for (var i = 0; i < instruments.length; i++) {
      var found = lookup(keyOf(instruments[i]), instruments[i]);
      if (found) items.push({ el: instruments[i], def: found.def, key: found.key, tag: instruments[i].tagName.toLowerCase() });
    }
    var list = instruments.map(describe);
    var dpr = window.devicePixelRatio || 1;
    inventory = JSON.stringify({
      type: 'instruments', page: location.pathname,
      texture: { w: Math.round(window.innerWidth * dpr), h: Math.round(window.innerHeight * dpr) },
      instruments: list
    });
  }

  function tick() {
    // Rescan every 10 s (instruments can appear late, sizes settle), or when the table changed.
    if (!items || scans++ % 10 === 0) rescan();
    if (!instruments.length) return; // not an instrument page
    connect(instruments.map(keyOf).join(','));
    if (wsOpen && inventory !== invSent) { sendText(inventory); invSent = inventory; }

    updateEfb();
    var markers = [], rects = [];
    for (var i = 0; i < items.length; i++) {
      if (!items[i].el.isConnected) { items = null; return; }
      rects.push(visibleRect(items[i].el));
      ensureMarker(items[i], rects[i]);
      markers.push(items[i].marker);
    }
    removeMarkers(markers);
    if (!items.length) return;
    ensureHeartbeat();
    beatOn = !beatOn;
    heartbeat.style.backgroundColor = beatOn ? 'rgb(2,2,2)' : 'rgb(0,0,0)';

    if (!wsOpen) return;
    var dpr = window.devicePixelRatio || 1;
    var layout = JSON.stringify({ type: 'layout', displays: items.map(function (it, n) {
      var r = rects[n];
      return {
        touch: takesTouch(it.el) || undefined,
        id: it.def.id, tag: it.key,
        read: { x: Math.round(r.x * dpr), y: Math.round(r.y * dpr) },
        crop: { w: Math.round(r.w * dpr), h: Math.round(r.h * dpr) },
        texture: { w: Math.round(r.vw * dpr), h: Math.round(r.vh * dpr) }
      };
    }) });
    if (layout !== lastLayout) { lastLayout = layout; sendText(layout); }

    // How bright the cockpit shows each display: the sim dims the 3D screen by a variable (b in the
    // table), not the picture we capture, so screens follow this value. Read-only.
    var levels = {}, any = false;
    for (var j = 0; j < items.length; j++) {
      var b = items[j].def.b;
      if (typeof b !== 'string' || typeof SimVar === 'undefined') continue;
      try {
        var v = SimVar.GetSimVarValue(b, 'number');
        if (typeof v === 'number' && isFinite(v)) { levels[items[j].def.id] = Math.round(v * 1000) / 1000; any = true; }
      } catch (e) {}
    }
    var bright = any ? JSON.stringify({ type: 'brightness', displays: levels }) : '';
    if (bright && bright !== lastBright) { lastBright = bright; sendText(bright); }
  }

  function start() { setInterval(function () { try { tick(); } catch (e) {} }, 1000); }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();
})();
