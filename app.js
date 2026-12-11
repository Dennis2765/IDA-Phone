/* IDA Phone, stage 1: pair with IDA, gather pictures and videos, send them as packages IDA imports.
   Dec 7 2026. Everything stays on this device (IndexedDB) until it is shared as an encrypted package. */
(function () {
  'use strict';
  var APP_VERSION = '1.0.28 (Dec 10 2026)';
  var MB = 1024 * 1024;
  /* On a phone the main button is Share (email, Drive, Files...); on a computer it is Save, which asks for a folder. */
  var IS_PHONE = /Android|iPhone|iPad|iPod/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
  var SIZES = [{ px: 0, name: 'Full size' }, { px: 2400, name: 'Large (2400 px)' }, { px: 1600, name: 'Medium (1600 px)' }, { px: 1024, name: 'Small (1024 px)' }];
  var DEFAULT_SETTINGS = {
    presets: [
      { id: 'email', name: 'Email', mb: 15, px: 1600, builtIn: true },
      { id: 'cloud', name: 'Cloud', mb: 250, px: 0, builtIn: true }
    ],
    defaultPreset: 'email', autoClearDays: 0
  };

  /* ================= storage ================= */
  var dbp = null;
  function db() {
    if (dbp) return dbp;
    dbp = new Promise(function (resolve, reject) {
      var r = indexedDB.open('ida-phone', 2);
      r.onupgradeneeded = function (e) {
        var d = r.result;
        if (e.oldVersion < 1) {
          d.createObjectStore('kv');
          d.createObjectStore('gatherings', { keyPath: 'id' });
          var it = d.createObjectStore('items', { keyPath: 'id' }); it.createIndex('g', 'gatheringId');
          var pk = d.createObjectStore('packages', { keyPath: 'id' }); pk.createIndex('g', 'gatheringId');
        }
        /* v2: fingerprints of every picture or video already sent. Kept when gatherings are cleared. */
        if (e.oldVersion < 2) d.createObjectStore('sent', { keyPath: 'sha' });
      };
      r.onsuccess = function () { resolve(r.result); };
      r.onerror = function () { reject(r.error || new Error('This browser will not let the app store anything.')); };
    });
    return dbp;
  }
  function req(r) { return new Promise(function (res, rej) { r.onsuccess = function () { res(r.result); }; r.onerror = function () { rej(r.error); }; }); }
  async function store(name, mode) { return (await db()).transaction(name, mode || 'readonly').objectStore(name); }
  async function kvGet(k) { return req((await store('kv')).get(k)); }
  async function kvSet(k, v) { return req((await store('kv', 'readwrite')).put(v, k)); }
  async function getAll(name) { return req((await store(name)).getAll()); }
  async function get(name, key) { return req((await store(name)).get(key)); }
  async function put(name, v) { return req((await store(name, 'readwrite')).put(v)); }
  async function del(name, key) { return req((await store(name, 'readwrite')).delete(key)); }
  /* An item's record (with its picture) is written once, when it is added, and never again:
     iPhone (WebKit) can lose a picture in a record that is read back and stored again.
     Everything added later (title, date, place, people, story...) is kept beside it in
     kv 'doc:<item id>' and laid over the item when it is read with getItem. */
  async function getItem(itemId) {
    var it = await get('items', itemId);
    if (!it) return it;
    var d = await kvGet('doc:' + itemId);
    if (d) Object.keys(d).forEach(function (k) { it[k] = d[k]; });
    return it;
  }
  async function saveDoc(itemId, change) {
    var d = (await kvGet('doc:' + itemId)) || {};
    change(d);
    await kvSet('doc:' + itemId, d);
  }
  async function delItem(itemId) {
    var d = await kvGet('doc:' + itemId);
    if (d && d.recordings) for (var i = 0; i < d.recordings.length; i++) await del('kv', 'rec:' + d.recordings[i].gid);
    await del('items', itemId); await del('kv', 'doc:' + itemId);
  }
  async function byGathering(name, gid) { return req((await store(name)).index('g').getAll(gid)); }

  async function identity() { return kvGet('identity'); }
  async function settings() {
    var s = await kvGet('settings');
    if (!s) { s = JSON.parse(JSON.stringify(DEFAULT_SETTINGS)); await kvSet('settings', s); }
    return s;
  }
  function presetOf(s, id) { return s.presets.filter(function (p) { return p.id === id; })[0] || s.presets[0]; }

  /* ================= small helpers ================= */
  function $(id) { return document.getElementById(id); }
  function h(tag, attrs, kids) {
    var e = document.createElement(tag);
    if (attrs) Object.keys(attrs).forEach(function (k) {
      var v = attrs[k];
      if (v === undefined || v === null || v === false) return;
      if (k === 'class') e.className = v;
      else if (k === 'text') e.textContent = v;
      else if (k.slice(0, 2) === 'on') e.addEventListener(k.slice(2), v);
      else e.setAttribute(k, v === true ? '' : v);
    });
    (Array.isArray(kids) ? kids : kids === undefined ? [] : [kids]).forEach(function (c) {
      if (c === null || c === undefined || c === false) return;
      e.appendChild(typeof c === 'string' || typeof c === 'number' ? document.createTextNode(String(c)) : c);
    });
    return e;
  }
  function mb(bytes) { return bytes >= 100 * MB ? Math.round(bytes / MB) + ' MB' : (bytes / MB).toFixed(1) + ' MB'; }
  function plural(n, one, many) { return n + ' ' + (n === 1 ? one : (many || one + 's')); }
  function niceDate(iso) { var d = new Date(iso); return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' }); }
  function stamp() { var d = new Date(), p = function (n) { return ('0' + n).slice(-2); }; return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + ' ' + p(d.getHours()) + p(d.getMinutes()); }
  function safeName(s) { return String(s).replace(/[\\\/:*?"<>|]+/g, '').trim() || 'Phone'; }
  function dur(s) { s = Math.round(s || 0); return Math.floor(s / 60) + ':' + ('0' + (s % 60)).slice(-2); }
  function errText(e) { return e && e.message ? e.message : String(e); }
  var urls = [];
  function blobUrl(b) { var u = URL.createObjectURL(b); urls.push(u); return u; }
  function freeUrls() { urls.forEach(function (u) { URL.revokeObjectURL(u); }); urls = []; }

  function toast(text, actionText, action, ms) {
    var t = h('div', { class: 'toast' }, [h('div', { class: 'grow', text: text })]);
    var gone = false, close = function () { if (!gone) { gone = true; t.remove(); } };
    if (actionText) t.appendChild(h('button', { text: actionText, onclick: function () { close(); action(); } }));
    $('toasts').appendChild(t);
    setTimeout(close, ms || 4500);
    return close;
  }
  function modal(build) {
    return new Promise(function (resolve) {
      var m = $('modal'); m.innerHTML = ''; m.hidden = false;
      var sheet = h('div', { class: 'sheet' });
      var done = function (v) { m.hidden = true; m.innerHTML = ''; resolve(v); };
      m.onclick = function (e) { if (e.target === m) done(null); };
      build(sheet, done);
      m.appendChild(sheet);
      var f = sheet.querySelector('input,textarea'); if (f) setTimeout(function () { f.focus(); }, 50);
    });
  }
  function ask(title, text, yes, danger) {
    return modal(function (s, done) {
      s.appendChild(h('h2', { text: title }));
      if (text) s.appendChild(h('p', { class: 'muted', text: text }));
      s.appendChild(h('div', { class: 'btns' }, [h('button', { class: 'btn', text: 'Cancel', onclick: function () { done(false); } }),
        h('button', { class: 'btn primary' + (danger ? ' danger' : ''), text: yes, onclick: function () { done(true); } })]));
    });
  }
  function askText(title, value, yes) {
    return modal(function (s, done) {
      var inp = h('input', { type: 'text', value: value || '', maxlength: 60 });
      inp.addEventListener('keydown', function (e) { if (e.key === 'Enter') done(inp.value.trim() || null); });
      s.appendChild(h('h2', { text: title })); s.appendChild(inp);
      s.appendChild(h('div', { class: 'btns' }, [h('button', { class: 'btn', text: 'Cancel', onclick: function () { done(null); } }),
        h('button', { class: 'btn primary', text: yes || 'OK', onclick: function () { done(inp.value.trim() || null); } })]));
    });
  }
  function menu(title, items) {
    return modal(function (s, done) {
      s.appendChild(h('h2', { text: title }));
      s.appendChild(h('div', { class: 'list' }, items.map(function (it) {
        return h('button', { class: it.danger ? 'danger' : '', text: it.text, onclick: function () { done(null); it.run(); } });
      })));
      s.appendChild(h('div', { class: 'btns' }, [h('button', { class: 'btn', text: 'Close', onclick: function () { done(null); } })]));
    });
  }

  /* ================= screens ================= */
  var cleanup = null;
  var HOME_TITLE = 'IDA Companion';
  function setTop(left, title, right, onTitle) {
    var t = $('top'); t.innerHTML = '';
    t.appendChild(h('div', { class: 'l' }, left));
    // The home screen shows the app's full name on two lines.
    if (title === HOME_TITLE) t.appendChild(h('h1', { class: 'two' }, [HOME_TITLE, h('small', { text: 'Phone app for IDA' })]));
    else t.appendChild(h('h1', { text: title, class: onTitle ? 'tap' : null, onclick: onTitle }));
    t.appendChild(h('div', { class: 'r' }, right));
    document.title = title === HOME_TITLE ? HOME_TITLE : title + ' - ' + HOME_TITLE;
  }
  function setBottom(kids) { var b = $('bottom'); b.innerHTML = ''; (kids || []).forEach(function (k) { if (k) b.appendChild(k); }); }
  function back(to, text) { return h('button', { class: 'link', text: '◀ ' + (text || 'Back'), onclick: function () { go(to); } }); }
  function go(hash) { if (location.hash === hash) route(); else location.hash = hash; }

  /* Redraw the same screen without jumping back to the top (after a change on the documenting pages). */
  var stayY = null;
  function stay() { stayY = window.scrollY; return route(); }
  async function route() {
    if (cleanup) { try { cleanup(); } catch (e) { /* ignore */ } cleanup = null; }
    freeUrls();
    var parts = (location.hash.replace(/^#\/?/, '') || '').split('/');
    var v = $('view'), keepY = stayY; stayY = null; v.innerHTML = ''; window.scrollTo(0, 0);
    try {
      if (parts[0] === 'g' && parts[1]) await screenGathering(parts[1]);
      else if (parts[0] === 'doc' && parts[2]) await screenDoc(parts[1], parts[2]);
      else if (parts[0] === 'ev' && parts[1]) await screenEvent(parts[1]);
      else if (parts[0] === 'frame' && parts[3]) await screenFrame(parts[1], parts[2], parts[3]);
      else if (parts[0] === 'send' && parts[1]) await screenSend(parts[1]);
      else if (parts[0] === 'settings') await screenSettings();
      else if (parts[0] === 'pair') await screenPair();
      else if (parts[0] === 'help') screenHelp();
      else await screenHome();
      if (keepY !== null) window.scrollTo(0, keepY);
    } catch (e) {
      v.appendChild(h('div', { class: 'card warn' }, [h('b', { text: 'Something went wrong. ' }), errText(e)]));
    }
  }

  /* ---------- 1. Home ---------- */
  async function screenHome() {
    var id = await identity(), gs = await getAll('gatherings');
    setTop(null, HOME_TITLE, h('button', { class: 'link', text: 'Help', onclick: function () { go('#/help'); } }));
    var v = $('view');
    if (!id || !id.home) {
      v.appendChild(h('div', { class: 'card soft' }, [h('h3', { text: 'Not paired yet' }),
        h('div', { class: 'muted', text: 'Pair this phone with your IDA first, so packages can be made for it.' }),
        h('p', {}, h('button', { class: 'small primary', text: 'Pair with an IDA', onclick: function () { go('#/pair'); } }))]));
    } else {
      var L = id.lists;
      v.appendChild(h('div', { class: 'card soft' }, [h('h3', { text: 'Primary IDA: ' + id.home.name }),
        h('div', { class: 'muted small-text', text: 'This phone is its Primary Phone, so it gets that IDA\'s lists.' }),
        h('div', { class: 'muted small-text', text: L ? 'Lists from ' + niceDate(L.version) + ' · ' + plural(L.names.length, 'name') + ' · ' + plural(L.places.length, 'place')
          : 'No lists file opened yet (needed later for people and places)' })]));
    }
    v.appendChild(h('div', { class: 'label', text: 'Gatherings' }));
    gs.sort(function (a, b) { return (a.sent ? 1 : 0) - (b.sent ? 1 : 0) || (b.updated || '').localeCompare(a.updated || ''); });
    if (!gs.length) v.appendChild(h('div', { class: 'empty', text: 'No gatherings yet. Tap New gathering to pick pictures and videos.' }));
    for (var i = 0; i < gs.length; i++) {
      var g = gs[i], first = g.items.length ? await get('items', g.items[0]) : null;
      var c = countKinds(g, null);
      var line = g.sent ? 'Sent ' + niceDate(g.sent.when) + ' to ' + g.sent.idaName + ' · ' + plural(g.sent.count, 'package')
        : [c.pictures ? plural(c.pictures, 'picture') : '', c.videos ? plural(c.videos, 'video') : ''].filter(Boolean).join(' · ') || 'Empty';
      v.appendChild(h('button', { class: 'gath' + (g.sent ? ' sent' : ''), onclick: (function (gid) { return function () { go('#/g/' + gid); }; })(g.id) }, [
        first && first.thumb ? h('img', { src: blobUrl(first.thumb), alt: '' }) : h('div', { class: 'ph' }),
        h('div', { class: 'grow' }, [h('b', { text: g.name }), h('span', { class: 'muted small-text', text: line })]),
        h('span', { class: 'chev', text: '›' })]));
    }
    setBottom([h('div', { class: 'grow' }, [
      h('button', { class: 'btn primary huge', style: 'width:100%', text: '+ New gathering', onclick: newGathering }),
      h('div', { class: 'row', style: 'margin-top:12px' }, [h('button', { class: 'btn', text: '📷 Take picture with GPS', onclick: function () { openCamera('NEW'); } }),
        h('button', { class: 'btn', text: 'Settings', onclick: function () { go('#/settings'); } })])])]);
  }
  function countKinds(g, itemsById) {
    var c = { pictures: 0, videos: 0 };
    (g.kinds || []).forEach(function (k) { if (k === 'video') c.videos++; else c.pictures++; });
    return c;
  }

  /* ---------- picking ---------- */
  var pickTarget = null;
  function openPicker(gatheringId) {
    pickTarget = gatheringId;
    var p = $('picker'); p.value = ''; p.click();
  }
  function newGathering() { openPicker('NEW'); }
  /* The app's own camera button: the app knows these were just taken, so they get
     today's date and where the phone is (if location is allowed) without asking. */
  var camTarget = null;
  function openCamera(gatheringId) {
    camTarget = gatheringId;
    var c = $('camera'); c.value = ''; c.click();
  }
  $('camera').addEventListener('change', function () {
    var files = Array.prototype.slice.call(this.files || []), target = camTarget;
    this.value = '';
    if (!files.length) return;
    addFiles(target, files, { taken: true });
  });
  /* Where the phone is now, or null (not allowed, no signal, or too slow). */
  function hereNow() {
    return new Promise(function (resolve) {
      if (!navigator.geolocation) { resolve(null); return; }
      var done = false, finish = function (v) { if (!done) { done = true; resolve(v); } };
      setTimeout(function () { finish(null); }, 12000);
      navigator.geolocation.getCurrentPosition(function (p) {
        finish({ lat: +p.coords.latitude.toFixed(6), lon: +p.coords.longitude.toFixed(6) });
      }, function () { finish(null); }, { enableHighAccuracy: true, timeout: 10000, maximumAge: 60000 });
    });
  }
  /* Pictures taken with "Take Photo" in the iPhone's menu arrive with no date or GPS.
     Ask once; Yes gives them today's date and where the phone is now. */
  function askJustTaken(n) {
    return modal(function (s, done) {
      s.appendChild(h('h2', { text: (n === 1 ? '1 item has' : n + ' items have') + ' no date' }));
      s.appendChild(h('p', { class: 'muted', text: 'Did you just take ' + (n === 1 ? 'it' : 'them') + '? Yes gives ' + (n === 1 ? 'it' : 'them') +
        ' today\'s date and where you are now (if location is allowed). No leaves ' + (n === 1 ? 'it' : 'them') +
        ' without a date; IDA then uses the import date and marks ' + (n === 1 ? 'it' : 'them') + ' Needs Date.' }));
      s.appendChild(h('div', { class: 'btns' }, [h('button', { class: 'btn', text: 'No', onclick: function () { done(false); } }),
        h('button', { class: 'btn primary', text: 'Yes, just taken', onclick: function () { done(true); } })]));
    });
  }
  $('picker').addEventListener('change', function () {
    var files = Array.prototype.slice.call(this.files || []), target = pickTarget;
    this.value = '';
    if (!files.length) return;
    addFiles(target, files);
  });

  async function addFiles(target, files, opts) {
    opts = opts || {};
    if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(function () {});
    var g;
    if (target === 'NEW') {
      var now = new Date();
      g = { id: IDAPhone.newGuid(), name: now.toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) + ', ' +
        now.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' }), created: now.toISOString(), updated: now.toISOString(), items: [], kinds: [], shas: [] };
      await put('gatherings', g);
      location.hash = '#/g/' + g.id;
    } else {
      g = await get('gatherings', target);
      if (!g) return;
    }
    var prog = showProgress('Adding ' + plural(files.length, 'item') + '...');
    var added = 0, dup = 0, bad = [], hevc = 0, undated = [], already = [];
    for (var i = 0; i < files.length; i++) {
      var f = files[i];
      prog.set(i / files.length, 'Adding ' + (i + 1) + ' of ' + files.length + '...');
      try {
        var cls = IDAMedia.classify(f);
        if (cls.error) { bad.push(f.name + ': ' + cls.error); continue; }
        var sha = await IDAMedia.sha256OfBlob(f);
        g = await get('gatherings', g.id);
        if (g.shas.indexOf(sha) >= 0) { dup++; continue; }
        if (!opts.force) { var was = await get('sent', sha); if (was) { already.push({ file: f, sent: was }); continue; } }
        var it = { id: IDAPhone.newGuid(), gatheringId: g.id, kind: cls.kind, ext: cls.ext, name: f.name || ('item.' + cls.ext), type: f.type,
          size: f.size, sha: sha, added: new Date().toISOString() };
        if (cls.kind === 'picture') {
          var ex = await IDAMedia.readExif(f);
          it.orientation = ex.orientation || 1; it.date = ex.date || null; it.gps = ex.gps || null;
          try { var pi = await IDAMedia.pictureInfo(f); it.width = pi.width; it.height = pi.height; it.thumb = pi.thumb; }
          catch (e) { bad.push(f.name + ': ' + errText(e)); continue; }
        } else {
          var vm = await IDAMedia.readVideoMeta(f);
          it.date = vm.date || null; it.gps = vm.gps || null; it.codec = vm.codec || '';
          if (it.codec === 'hevc') hevc++;
          var vi = await IDAMedia.videoInfo(f);
          it.duration = vi.duration; it.width = vi.width; it.height = vi.height; it.thumb = vi.thumb;
        }
        // Copy the bytes in: a Blob that only points at the picked file can stop working once
        // the iPhone clears its temporary copy (after the app or phone restarts). Very large videos stay as they are.
        it.blob = new Blob([f.size <= 200 * MB ? await f.arrayBuffer() : f], { type: f.type || (cls.kind === 'video' ? 'video/mp4' : 'image/jpeg') });
        await put('items', it);
        if (!it.date) undated.push(it.id);
        g = await get('gatherings', g.id);
        g.items.push(it.id); g.kinds.push(it.kind); g.shas.push(sha); g.updated = new Date().toISOString();
        await dropPackages(g);
        await put('gatherings', g);
        added++;
      } catch (e) { bad.push(f.name + ': ' + errText(e)); }
    }
    prog.close();
    var addAnyway = already.length ? await askAlreadySent(already) : false;
    if (undated.length && (opts.taken || await askJustTaken(undated.length))) {
      var now = new Date(), here = await hereNow();
      for (var k = 0; k < undated.length; k++) {
        var u = await getItem(undated[k]);
        if (!u) continue;
        await saveDoc(u.id, function (x) {
          x.date = { year: now.getFullYear(), month: now.getMonth() + 1, day: now.getDate() };
          if (!u.gps && here) x.gps = here;
          x.justTaken = true;
        });
      }
      if (!here) toast((opts.taken ? 'Picture added with today\'s date. ' : 'Today\'s date added. ') + 'No location: location is not allowed for this app, or the phone could not find it.', null, null, 7000);
    }
    if (!g.items.length && target === 'NEW') { await del('gatherings', g.id); location.hash = '#/'; }
    var msg = [];
    if (added) msg.push(plural(added, 'item') + ' added');
    if (dup) msg.push(dup + ' already in this gathering, skipped');
    if (bad.length) msg.push(plural(bad.length, 'item') + ' could not be added');
    if (hevc) setTimeout(function () { hevcNotice(hevc); }, 300);
    toast(msg.join(' · ') || 'Nothing added', bad.length ? 'Why' : null, function () {
      modal(function (s, done) {
        s.appendChild(h('h2', { text: 'Not added' }));
        bad.forEach(function (b) { s.appendChild(h('p', { text: b })); });
        s.appendChild(h('div', { class: 'btns' }, [h('button', { class: 'btn primary', text: 'OK', onclick: function () { done(); } })]));
      });
    }, bad.length ? 9000 : 4500);
    route();
    if (addAnyway) {
      var still = await get('gatherings', g.id);
      addFiles(still ? g.id : 'NEW', already.map(function (a) { return a.file; }), { force: true, taken: opts.taken });
    }
  }
  /* Pictures already sent to IDA (from the permanent sent list). True = add them anyway. */
  function askAlreadySent(list) {
    var n = list.length, w = list[0].sent;
    return modal(function (s, done) {
      s.appendChild(h('h2', { text: (n === 1 ? '1 item was' : n + ' items were') + ' already sent' }));
      s.appendChild(h('p', { class: 'muted', text: (n === 1 ? 'It went' : 'The first went') + ' to ' + (w.idaName || 'IDA') + ' on ' + niceDate(w.when) +
        '. Sending ' + (n === 1 ? 'it' : 'them') + ' again would make a second copy in IDA (IDA would mark it for duplicate review).' }));
      s.appendChild(h('div', { class: 'btns' }, [h('button', { class: 'btn', text: 'Add anyway', onclick: function () { done(true); } }),
        h('button', { class: 'btn primary', text: 'Skip ' + (n === 1 ? 'it' : 'them'), onclick: function () { done(false); } })]));
    });
  }
  var HEVC_HELP = 'IDA on Windows cannot play these (HEVC, the iPhone\'s "High Efficiency" format), and opening one can close IDA. ' +
    'For new videos, set the iPhone to Settings > Camera > Formats > Most Compatible. Remove this video from the gathering, or send it and keep it out of IDA\'s Documentation until IDA can play it.';
  function hevcNotice(n) {
    modal(function (s, done) {
      s.appendChild(h('h2', { text: plural(n, 'video') + ' in a format IDA cannot play' }));
      s.appendChild(h('p', { text: HEVC_HELP }));
      s.appendChild(h('div', { class: 'btns' }, [h('button', { class: 'btn primary', text: 'OK', onclick: function () { done(); } })]));
    });
  }
  function showProgress(text) {
    var bar = h('i'), label = h('div', { text: text });
    var t = h('div', { class: 'toast' }, [h('div', { class: 'grow' }, [label, h('div', { class: 'bar' }, bar)])]);
    $('toasts').appendChild(t);
    return { set: function (frac, txt) { bar.style.width = Math.round(frac * 100) + '%'; if (txt) label.textContent = txt; }, close: function () { t.remove(); } };
  }

  /* ---------- 2. Gathering ---------- */
  async function screenGathering(gid) {
    var g = await get('gatherings', gid);
    if (!g) { go('#/'); return; }
    var v = $('view');
    setTop(back('#/'), g.name, h('button', { class: 'link big', text: '⋯', 'aria-label': 'More', onclick: function () { gatheringMenu(g); } }),
      async function () { var n = await askText('Rename gathering', g.name, 'Rename'); if (n) { g = await get('gatherings', g.id); g.name = n; await put('gatherings', g); route(); } });
    var c = countKinds(g);
    if (g.sent) {
      v.appendChild(h('div', { class: 'card good' }, [h('h3', { text: 'Sent ' + niceDate(g.sent.when) }),
        h('div', { class: 'small-text', text: 'To ' + g.sent.idaName + ' · ' + plural(g.sent.count, 'package') + ' · ' + g.sent.presetName +
          '. It is kept here until you clear it, in case a package goes astray.' })]));
    }
    v.appendChild(h('div', { class: 'row', style: 'margin-bottom:12px' }, [h('div', { class: 'grow muted', text:
      [plural(c.pictures, 'picture'), plural(c.videos, 'video')].join(', ') })]));
    v.appendChild(h('button', { class: 'gath evcard', onclick: function () { go('#/ev/' + g.id); } }, [
      h('div', { class: 'grow' }, [h('b', { text: '📅 Event' }), h('span', { class: 'muted small-text', text: eventLine(g) })]), h('span', { class: 'chev', text: '›' })]));
    var grid = h('div', { class: 'grid' });
    for (var i = 0; i < g.items.length; i++) {
      var it = await getItem(g.items[i]);
      if (!it) continue;
      grid.appendChild(h('div', { class: 'tile', onclick: (function (itemId) { return function (e) {
        if (e.target.closest && e.target.closest('.x')) return; go('#/doc/' + g.id + '/' + itemId); }; })(it.id) }, [
        it.thumb ? h('img', { src: blobUrl(it.thumb), alt: it.name }) : h('div', { class: 'nothumb', text: it.name }),
        it.kind === 'video' ? h('span', { class: 'vid', text: '▶ ' + dur(it.duration) }) : null,
        it.codec === 'hevc' ? h('span', { class: 'hevc', text: 'IDA can\'t play' }) : (it.date ? null : h('span', { class: 'nodate', text: 'No date' })),
        documented(it) ? h('span', { class: 'docd', text: '✎' }) : null,
        g.sent ? null : h('button', { class: 'x', 'aria-label': 'Remove', text: '✕', onclick: (function (itemId) { return function () { removeItem(g.id, itemId); }; })(it.id) })]));
    }
    if (!g.sent) {
      grid.appendChild(h('button', { class: 'tile add', text: '+ Add more', onclick: function () { openPicker(g.id); } }));
      grid.appendChild(h('button', { class: 'tile add', text: '📷 Take picture with GPS', onclick: function () { openCamera(g.id); } }));
    }
    v.appendChild(grid);
    v.appendChild(h('p', { class: 'muted small-text', style: 'margin-top:16px', text: 'Tap a picture to document it: title, date, place, people and story. ✎ marks the ones documented. The ✕ removes an item from this gathering only, never from Photos.' }));
    var noDate = 0;
    for (var j = 0; j < g.items.length; j++) { var nd = await getItem(g.items[j]); if (nd && !nd.date) noDate++; }
    if (noDate) v.appendChild(h('p', { class: 'muted small-text', text: plural(noDate, 'item') + ' marked No date carry no date of their own. ' +
      'IDA will give them the import date and mark them Needs Date, so you can put in the real date there.' }));
    if (g.sent) setBottom([h('button', { class: 'btn', text: 'Clear gathering', onclick: function () { clearGathering(g); } }),
      h('button', { class: 'btn primary', text: 'Share again', onclick: function () { go('#/send/' + g.id); } })]);
    else setBottom([h('button', { class: 'btn', text: '+ Add', onclick: function () { openPicker(g.id); } }),
      h('button', { class: 'btn primary', text: 'Send ›', disabled: !g.items.length, onclick: function () { go('#/send/' + g.id); } })]);
  }
  /* ---------- 2b. Documenting (Dec 7 2026) ----------
     Each picture or video: title, date, place, category (Primary Phone only), people, story.
     A gathering can be an event: one from the lists, or a new one made here.
     People and places made on the phone are kept (kv 'mine') so they can be picked
     again, until a lists file from IDA carries them. */
  async function mine() { var m = (await kvGet('mine')) || { names: [], places: [] }; m.events = m.events || []; return m; }
  async function saveMine(m) { await kvSet('mine', m); }
  function U(gidText) { return String(gidText || '').toUpperCase(); }
  /* Multi-pairing: an unlock from the Primary IDA that has not run out. */
  function multiOk(id) { return !!(id && id.multipair && new Date(id.multipair.expires) > new Date()); }
  function multiText(id) {
    if (multiOk(id)) return 'Multi-pairing unlocked until ' + niceDate(id.multipair.expires) + '. This phone can pair with, and send to, other family members\' IDAs.';
    if (id && id.multipair) return 'The multi-pairing unlock ran out on ' + niceDate(id.multipair.expires) + '. Ask for new lists from your Primary IDA (Send lists) to renew it.';
    return 'Not unlocked: this phone pairs with one IDA, its Primary IDA. To send pictures to other family members\' IDAs too, the owner of your Primary IDA can give this phone a multi-pairing licence (Paired Phones, click Kind), then Send lists.';
  }
  var NEED_MULTI = 'This phone pairs with one IDA, its Primary IDA. Pairing with another IDA as well needs a multi-pairing licence: the owner of your Primary IDA gives it in Paired Phones (click Kind), then sends you new lists.';
  function personName(n) {
    return [n.first, n.middle, n.last].filter(Boolean).join(' ') + (n.maiden ? ' (' + n.maiden + ')' : '') + (n.suffix ? ' ' + n.suffix : '');
  }
  function personYears(n) { return n.born || n.died ? (n.born || '?') + ' to ' + (n.died || '') : ''; }
  async function allNames(id) {
    var L = id && id.lists ? id.lists.names : [], m = await mine(), seen = {};
    L.forEach(function (n) { seen[U(n.gid)] = 1; });
    return L.concat(m.names.filter(function (n) { return !seen[U(n.gid)]; }))
      .sort(function (a, b) { return ((a.last || '') + ' ' + (a.first || '')).localeCompare((b.last || '') + ' ' + (b.first || '')); });
  }
  async function allPlaces(id) {
    var L = id && id.lists ? id.lists.places : [], m = await mine(), seen = {};
    L.forEach(function (p) { seen[U(p.gid)] = 1; });
    return L.concat(m.places.filter(function (p) { return !seen[U(p.gid)]; }))
      .sort(function (a, b) { return (a.name || '').localeCompare(b.name || ''); });
  }
  function findGid(list, gid) { return (list || []).filter(function (x) { return U(x.gid) === U(gid); })[0] || null; }

  /* Search a list and pick from it. opts: memory (each list remembers its last search under this name),
     multi (tap several, then Add; returns an array), already (gids already chosen, shown ticked).
     Returns the entry (or array), {isNew, text, chosen} for the New line, or null. */
  async function pickOne(title, list, labelOf, subOf, newText, opts) {
    opts = opts || {};
    var last = opts.memory ? ((await kvGet('search:' + opts.memory)) || '') : '';
    var already = {}; (opts.already || []).forEach(function (g) { already[U(g)] = 1; });
    var picked = [], pickedIds = {};
    return modal(function (s, done) {
      s.appendChild(h('h2', { text: title }));
      var q = h('input', { type: 'text', placeholder: 'Type to search', autocomplete: 'off', value: last });
      var box = h('div', { class: 'list' });
      var addBtn = opts.multi ? h('button', { class: 'btn primary', text: 'Add', disabled: true }) : null;
      var finish = function (v) { if (opts.memory) kvSet('search:' + opts.memory, q.value.trim()); done(v); };
      var draw = function () {
        box.innerHTML = '';
        var t = q.value.trim().toLowerCase(), shown = 0;
        if (newText) box.appendChild(h('button', { text: '＋ ' + newText + (t ? ': ' + q.value.trim() : ''), onclick: function () {
          finish({ isNew: true, text: q.value.trim(), chosen: picked }); } }));
        for (var i = 0; i < list.length; i++) {
          var x = list[i], lab = labelOf(x), sub = subOf ? subOf(x) : '';
          if (t && (lab + ' ' + sub).toLowerCase().indexOf(t) < 0) continue;
          shown++;
          var on = already[U(x.gid)] || pickedIds[U(x.gid)];
          box.appendChild(h('button', { class: on ? 'on' : '', onclick: (function (y) { return function () {
            if (!opts.multi) { finish(y); return; }
            if (already[U(y.gid)]) return;
            if (pickedIds[U(y.gid)]) { delete pickedIds[U(y.gid)]; picked = picked.filter(function (z) { return U(z.gid) !== U(y.gid); }); }
            else { pickedIds[U(y.gid)] = 1; picked.push(y); }
            addBtn.disabled = !picked.length;
            addBtn.textContent = picked.length ? 'Add ' + picked.length : 'Add';
            draw();
          }; })(x) }, [on ? '✓ ' : '', lab, sub ? h('span', { class: 'muted small-text', text: '   ' + sub }) : null]));
        }
        if (!shown) box.appendChild(h('div', { class: 'empty', text: list.length ? 'Nothing matches.' : 'The list is empty. Open a lists file from IDA in Settings.' }));
      };
      q.addEventListener('input', draw);
      s.appendChild(q); s.appendChild(box); draw();
      if (last) setTimeout(function () { q.select(); }, 90);
      var cancel = h('button', { class: 'btn', text: 'Cancel', onclick: function () { finish(null); } });
      if (addBtn) addBtn.onclick = function () { finish(picked); };
      s.appendChild(h('div', { class: 'btns sticky' }, [cancel, addBtn]));
    });
  }
  /* A new person. IDA needs a first or last name, and Man, Woman or Not sure. */
  function askPerson(text) {
    var parts = String(text || '').split(/\s+/).filter(Boolean);
    return modal(function (s, done) {
      s.appendChild(h('h2', { text: 'New person' }));
      var f = function (label, value, type) {
        var inp = h('input', { type: type || 'text', value: value || '', autocomplete: 'off' });
        s.appendChild(h('div', { class: 'label', text: label })); s.appendChild(inp); return inp;
      };
      var first = f('First name', parts.length > 1 ? parts.slice(0, -1).join(' ') : parts[0]);
      var middle = f('Middle name');
      var last = f('Last name', parts.length > 1 ? parts[parts.length - 1] : '');
      var maiden = f('Maiden name (if any)');
      var born = f('Year born (if known)', '', 'number');
      var sex = '';
      s.appendChild(h('div', { class: 'label', text: 'Man or woman' }));
      var seg = h('div', { class: 'seg' });
      [['M', 'Man'], ['F', 'Woman'], ['U', 'Not sure']].forEach(function (o) {
        seg.appendChild(h('button', { text: o[1], onclick: function (e) {
          sex = o[0]; Array.prototype.forEach.call(seg.children, function (b) { b.className = ''; }); e.target.className = 'on'; } }));
      });
      s.appendChild(seg);
      s.appendChild(h('div', { class: 'btns' }, [h('button', { class: 'btn', text: 'Cancel', onclick: function () { done(null); } }),
        h('button', { class: 'btn primary', text: 'Add', onclick: function () {
          if (!first.value.trim() && !last.value.trim()) { toast('Type a first or last name.'); return; }
          if (!sex) { toast('Choose Man, Woman or Not sure.'); return; }
          done({ gid: IDAPhone.newGuid(), first: first.value.trim(), middle: middle.value.trim(), last: last.value.trim(),
            maiden: maiden.value.trim(), suffix: '', sex: sex, born: born.value.trim(), died: '' });
        } })]));
    });
  }
  async function choosePlace(id, title) {
    var places = await allPlaces(id);
    var p = await pickOne(title || 'Place', places, function (x) { return x.name; }, null, 'New place', { memory: 'places' });
    if (!p) return null;
    if (p.isNew) {
      var name = await askText('New place', p.text, 'Add');
      if (!name) return null;
      var m = await mine(); p = { gid: IDAPhone.newGuid(), name: name }; m.places.push(p); await saveMine(m);
    }
    return p;
  }
  async function choosePerson(id) {
    var names = await allNames(id);
    var n = await pickOne('Who is speaking?', names, personName, personYears, 'New person', { memory: 'people' });
    if (!n) return null;
    if (n.isNew) {
      n = await askPerson(n.text);
      if (!n) return null;
      var m = await mine(); m.names.push(n); await saveMine(m);
    }
    return n;
  }
  /* Add people to a picture: tap several, then Add. Returns the people chosen (new ones included). */
  async function choosePeople(id, already) {
    var names = await allNames(id);
    var r = await pickOne('Add people', names, personName, personYears, 'New person', { memory: 'people', multi: true, already: already });
    if (!r) return [];
    if (Array.isArray(r)) return r;
    var out = r.chosen || [], n = await askPerson(r.text);
    if (n) { var m = await mine(); m.names.push(n); await saveMine(m); out.push(n); }
    return out;
  }
  /* Events the phone can pick: from the lists, plus new events made here and already sent. */
  async function allEvents(id) {
    var listEvs = id && id.lists ? id.lists.events : [], myEvs = (await mine()).events.slice(), seenEv = {};
    (await getAll('gatherings')).forEach(function (og) {
      if (og.sent && og.event && og.event.mode === 'new' && og.event.newGid && !findGid(myEvs, og.event.newGid))
        myEvs.push({ gid: og.event.newGid, title: og.event.title || og.name });
    });
    listEvs.forEach(function (x) { seenEv[U(x.gid)] = 1; });
    return listEvs.concat(myEvs.filter(function (x) { return !seenEv[U(x.gid)]; }))
      .sort(function (a, b) { return (a.title || '').localeCompare(b.title || ''); });
  }
  function categoriesOf(it) { return it.categories || (it.categoryGid ? [it.categoryGid] : []); }
  function documented(it) { if (it.events && it.events.length) return true; return documented0(it); }
  function documented0(it) { return !!(it.title || it.story || it.placeGid || categoriesOf(it).length || (it.people && it.people.length) || (it.recordings && it.recordings.length)); }
  function dateInputs(d, readOnly, onSave) {
    var mk = function (ph, val, w) { return h('input', { type: 'number', inputmode: 'numeric', placeholder: ph, value: val || '', style: 'width:' + w, disabled: readOnly }); };
    var y = mk('Year', d && d.year, '40%'), m = mk('Month', d && d.month, '28%'), dd = mk('Day', d && d.day, '28%');
    var save = function () {
      var Y = parseInt(y.value, 10), M = parseInt(m.value, 10), D = parseInt(dd.value, 10);
      if (!Y) { onSave(null); return; }
      if (Y < 1800 || Y > 2200) { toast('That year does not look right.'); return; }
      if (M && (M < 1 || M > 12)) { toast('Month is 1 to 12.'); return; }
      if (D && (D < 1 || D > 31)) { toast('Day is 1 to 31.'); return; }
      onSave({ year: Y, month: M || undefined, day: M && D ? D : undefined });
    };
    [y, m, dd].forEach(function (i) { i.addEventListener('change', save); });
    return h('div', { class: 'row', style: 'gap:8px' }, [y, m, dd]);
  }
  function pickRow(label, value, onPick, onClear, readOnly) {
    return h('div', { class: 'row' }, [
      h('button', { class: 'small grow', style: 'text-align:left', text: value || label, disabled: readOnly, onclick: onPick }),
      value && !readOnly ? h('button', { class: 'small', text: '✕', 'aria-label': 'Clear', onclick: onClear }) : null]);
  }

  /* One picture or video. */
  async function screenDoc(gid, itemId) {
    var g = await get('gatherings', gid), it = await getItem(itemId), id = await identity();
    if (!g || !it) { go('#/g/' + gid); return; }
    var idx = g.items.indexOf(itemId), ro = !!g.sent, v = $('view');
    setTop(back('#/g/' + gid, 'Done'), (it.kind === 'video' ? 'Video ' : 'Picture ') + (idx + 1) + ' of ' + g.items.length, null);
    var save = async function (change) {
      await saveDoc(itemId, change); it = await getItem(itemId);
      var gg = await get('gatherings', gid);
      if (gg.made) await dropPackages(gg);
      gg.updated = new Date().toISOString(); await put('gatherings', gg);
    };
    // The thumbnail shows at once; the full picture replaces it when it has loaded.
    // Pictures show their face frames on top.
    var frameNames = await allNames(id), pic, picHolder;
    if (it.kind === 'picture') { picHolder = framedPicture(it.thumb ? blobUrl(it.thumb) : '', it.frames, frameNames, null); pic = picHolder.querySelector('img'); }
    else { pic = h('img', { class: 'docpic', alt: '' }); if (it.thumb) pic.src = blobUrl(it.thumb); picHolder = pic; }
    if (it.kind === 'picture' && it.blob) {
      var full = new Image();
      full.onload = function () { pic.src = full.src; };
      full.onerror = function () { if (!it.thumb) v.insertBefore(h('div', { class: 'card warn small-text', text: 'This picture can no longer be read on the phone. Remove it with ✕ and add it again from Photos.' }), picHolder.nextSibling); };
      full.src = blobUrl(it.blob);
    }
    v.appendChild(picHolder);
    if (ro) v.appendChild(h('div', { class: 'card good small-text', text: 'This gathering was sent, so its documenting can no longer be changed here.' }));

    v.appendChild(h('div', { class: 'label', text: 'Title' }));
    var title = h('input', { type: 'text', value: it.title || '', placeholder: it.name, disabled: ro });
    title.addEventListener('change', function () { save(function (x) { x.title = title.value.trim(); }); });
    v.appendChild(title);

    v.appendChild(h('div', { class: 'label', text: 'Date' }));
    v.appendChild(dateInputs(it.date, ro, function (d) { save(function (x) { x.date = d; }); }));
    if (!it.date && g.event && g.event.mode === 'new' && g.event.date) v.appendChild(h('div', { class: 'muted small-text', text: 'Left blank, the event\'s date is used.' }));

    var places = await allPlaces(id);
    v.appendChild(h('div', { class: 'label', text: 'Place' }));
    var placeName = it.placeGid ? (findGid(places, it.placeGid) || { name: '(place not in the lists)' }).name : '';
    v.appendChild(pickRow('Choose a place', placeName, async function () {
      var p = await choosePlace(id); if (p) { await save(function (x) { x.placeGid = p.gid; }); stay(); }
    }, async function () { await save(function (x) { delete x.placeGid; }); stay(); }, ro));

    var cats = id && id.lists ? id.lists.categories : [];
    if (cats.length) {
      v.appendChild(h('div', { class: 'label', text: 'Categories' }));
      var catChips = h('div', { class: 'chips' }), myCats = categoriesOf(it);
      var setCats = function (list) { return save(function (x) { x.categories = list; delete x.categoryGid; }); };
      myCats.forEach(function (cg) {
        var c = findGid(cats, cg);
        catChips.appendChild(h('span', { class: 'chip' }, [c ? c.name : '?',
          ro ? null : h('button', { text: '✕', 'aria-label': 'Remove', onclick: async function () {
            await setCats(myCats.filter(function (q) { return U(q) !== U(cg); })); stay(); } })]));
      });
      v.appendChild(catChips);
      if (!ro) v.appendChild(h('button', { class: 'small', text: '＋ Add categories', onclick: async function () {
        var chosen = await pickOne('Add categories', cats, function (x) { return x.name; }, null, null, { memory: 'categories', multi: true, already: myCats });
        if (chosen && chosen.length) { await setCats(myCats.concat(chosen.map(function (c) { return c.gid; }))); stay(); }
      } }));
    }

    var names = await allNames(id);
    v.appendChild(h('div', { class: 'label', text: 'People' }));
    var chips = h('div', { class: 'chips' });
    var isBelong = function (x, pg) { return (x.belongs || []).some(function (q) { return U(q) === U(pg); }); };
    (it.people || []).forEach(function (pg) {
      var n = findGid(names, pg), b = isBelong(it, pg), framed = !!(it.frames && it.frames[pg]);
      var setBelong = function (val) { return async function () {
        await save(function (x) { x.belongs = (x.belongs || []).filter(function (q) { return U(q) !== U(pg); }); if (val) x.belongs.push(pg); }); stay(); }; };
      chips.appendChild(h('span', { class: 'chip' + (b ? ' belongs' : '') }, [
        h('button', { class: 'chipname', disabled: ro, text: (n ? personName(n) : '(person not in the lists)') + (b ? ' · belongs to' : (framed ? ' ⬚' : '')), onclick: function () {
          var opts = [
            { text: (b ? '' : '✓ ') + 'In the picture', run: setBelong(false) },
            { text: (b ? '✓ ' : '') + 'Belongs to (owns or took it, not in the picture)', run: setBelong(true) }];
          if (it.kind === 'picture' && !b) opts.unshift({ text: framed ? 'Change face frame' : 'Mark face in the picture', run: function () { go('#/frame/' + gid + '/' + itemId + '/' + pg); } });
          menu(n ? personName(n) : 'Person', opts.concat([
            { text: 'Remove from this picture', danger: true, run: async function () {
              await save(function (x) { x.people = (x.people || []).filter(function (q) { return U(q) !== U(pg); });
                x.belongs = (x.belongs || []).filter(function (q) { return U(q) !== U(pg); }); if (x.frames) delete x.frames[pg]; }); stay(); } }]));
        } }),
        ro ? null : h('button', { text: '✕', 'aria-label': 'Remove', onclick: async function () {
          await save(function (x) { x.people = (x.people || []).filter(function (q) { return U(q) !== U(pg); });
            x.belongs = (x.belongs || []).filter(function (q) { return U(q) !== U(pg); }); if (x.frames) delete x.frames[pg]; }); stay(); } })]));
    });
    v.appendChild(chips);
    if ((it.people || []).length && !ro) v.appendChild(h('div', { class: 'muted small-text', style: 'margin-bottom:8px', text: it.kind === 'picture' ? 'Tap a name to mark that person\'s face (⬚ = face marked), or to say the picture belongs to them (owns or took it, but is not in it).' : 'Tap a name to say the video belongs to them (owns or took it, but is not in it).' }));
    if (!ro) v.appendChild(h('button', { class: 'small', text: '＋ Add people', onclick: async function () {
      var chosen = await choosePeople(id, it.people || []);
      if (chosen.length) {
        await save(function (x) { x.people = x.people || [];
          chosen.forEach(function (n) { if (!x.people.some(function (q) { return U(q) === U(n.gid); })) x.people.push(n.gid); }); });
        stay();
      }
    } }));

    // Events: the gathering's event, plus others just for this picture (e.g. Family Photos).
    v.appendChild(h('div', { class: 'label', text: 'Events' }));
    var evChips = h('div', { class: 'chips' }), evAll = await allEvents(id), myEvents = it.events || [];
    var ge = g.event, gEventGid = ge && ge.mode === 'existing' ? ge.existingGid : (ge && ge.mode === 'new' ? ge.newGid : null);
    if (gEventGid) evChips.appendChild(h('span', { class: 'chip fixed' }, [(ge.mode === 'new' ? (ge.title || 'New event') : ge.existingTitle) + ' · whole gathering']));
    myEvents.forEach(function (eg) {
      var e = findGid(evAll, eg);
      evChips.appendChild(h('span', { class: 'chip' }, [e ? e.title : '(event not in the lists)',
        ro ? null : h('button', { text: '✕', 'aria-label': 'Remove', onclick: async function () {
          await save(function (x) { x.events = (x.events || []).filter(function (q) { return U(q) !== U(eg); }); }); stay(); } })]));
    });
    v.appendChild(evChips);
    if (!gEventGid && !myEvents.length) v.appendChild(h('div', { class: 'muted small-text', text: 'None. Use Event on the gathering for all its pictures, or add events just for this picture.' }));
    if (!ro) v.appendChild(h('button', { class: 'small', text: '＋ Add to other events', onclick: async function () {
      var chosen = await pickOne('Add to events', evAll.filter(function (e) { return !gEventGid || U(e.gid) !== U(gEventGid); }),
        function (x) { return x.title; }, null, null, { memory: 'events', multi: true, already: myEvents });
      if (chosen && chosen.length) {
        await save(function (x) { x.events = x.events || [];
          chosen.forEach(function (e) { if (!x.events.some(function (q) { return U(q) === U(e.gid); })) x.events.push(e.gid); }); });
        stay();
      }
    } }));

    v.appendChild(h('div', { class: 'label', text: 'Story' }));
    var story = h('textarea', { class: 'story', placeholder: 'What is happening here? Who took it?', disabled: ro });
    story.value = it.story || '';
    story.addEventListener('change', function () { save(function (x) { x.story = story.value.trim(); }); });
    v.appendChild(story);
    if (!ro) v.appendChild(h('div', { class: 'muted small-text', text: 'To speak instead of typing, tap the microphone on the keyboard. To keep the voice itself, record it below.' }));
    await recordingsBlock(v, id, it.recordings || [], ro, function (fn) {
      return save(function (x) { x.recordings = x.recordings || []; fn(x.recordings); });
    }, 'Record the story of this picture');
    cleanup = function () { if (story.value.trim() !== (it.story || '')) save(function (x) { x.story = story.value.trim(); }); };

    var prev = g.items[idx - 1], next = g.items[idx + 1];
    setBottom([h('button', { class: 'btn', text: '◀ Previous', disabled: !prev, onclick: function () { go('#/doc/' + gid + '/' + prev); } }),
      h('button', { class: 'btn primary', text: next ? 'Next ▶' : 'Done', onclick: function () { go(next ? '#/doc/' + gid + '/' + next : '#/g/' + gid); } })]);
  }

  /* The gathering as an event. */
  async function screenEvent(gid) {
    var g = await get('gatherings', gid), id = await identity();
    if (!g) { go('#/'); return; }
    var ro = !!g.sent, v = $('view'), ev = g.event || { mode: 'none' };
    setTop(back('#/g/' + gid, 'Done'), 'Event', null);
    var saveEv = async function (change) {
      g = await get('gatherings', gid); g.event = g.event || { mode: 'none' }; change(g.event);
      if (g.made) await dropPackages(g);
      g.updated = new Date().toISOString(); await put('gatherings', g);
    };
    v.appendChild(h('p', { class: 'muted', text: 'An event groups pictures in IDA, for example a wedding or a trip. Every picture and video in this gathering is filed under the event you choose here. A new event\'s date and place fill in any picture where they were left blank; a picture with its own date or place keeps it.' }));
    var seg = h('div', { class: 'seg' });
    [['none', 'No event'], ['existing', 'From the lists'], ['new', 'New event']].forEach(function (o) {
      seg.appendChild(h('button', { class: ev.mode === o[0] ? 'on' : '', text: o[1], disabled: ro, onclick: async function () {
        await saveEv(function (e) { e.mode = o[0]; if (o[0] === 'new' && !e.newGid) e.newGid = IDAPhone.newGuid(); }); stay(); } }));
    });
    v.appendChild(seg);
    if (ev.mode === 'existing') {
      var evs = await allEvents(id);
      v.appendChild(h('div', { class: 'label', text: 'Event' }));
      v.appendChild(pickRow('Choose an event', ev.existingGid ? ev.existingTitle : '', async function () {
        var e = await pickOne('Event', evs, function (x) { return x.title; }, null, null, { memory: 'events' });
        if (e) { await saveEv(function (x) { x.existingGid = e.gid; x.existingTitle = e.title; }); stay(); }
      }, async function () { await saveEv(function (x) { delete x.existingGid; delete x.existingTitle; }); stay(); }, ro));
    }
    if (ev.mode === 'new') {
      v.appendChild(h('div', { class: 'label', text: 'Title' }));
      var t = h('input', { type: 'text', value: ev.title || '', placeholder: 'For example: Summer picnic', disabled: ro });
      t.addEventListener('change', function () { saveEv(function (x) { x.title = t.value.trim(); }); });
      v.appendChild(t);
      v.appendChild(h('div', { class: 'label', text: 'Date' }));
      v.appendChild(dateInputs(ev.date, ro, function (d) { saveEv(function (x) { x.date = d; }); }));
      var places = await allPlaces(id);
      v.appendChild(h('div', { class: 'label', text: 'Place' }));
      v.appendChild(pickRow('Choose a place', ev.placeGid ? (findGid(places, ev.placeGid) || { name: '?' }).name : '', async function () {
        var p = await choosePlace(id); if (p) { await saveEv(function (x) { x.placeGid = p.gid; }); stay(); }
      }, async function () { await saveEv(function (x) { delete x.placeGid; }); stay(); }, ro));
      v.appendChild(h('div', { class: 'label', text: 'Story' }));
      var st = h('textarea', { class: 'story', placeholder: 'What was the event?', disabled: ro });
      st.value = ev.story || '';
      st.addEventListener('change', function () { saveEv(function (x) { x.story = st.value.trim(); }); });
      v.appendChild(st);
      await recordingsBlock(v, id, ev.recordings || [], ro, function (fn) {
        return saveEv(function (x) { x.recordings = x.recordings || []; fn(x.recordings); });
      }, 'Record the story of the event');
      cleanup = function () { if (st.value.trim() !== (ev.story || '')) saveEv(function (x) { x.story = st.value.trim(); }); };
    }
    setBottom([h('button', { class: 'btn primary', text: 'Done', onclick: function () { go('#/g/' + gid); } })]);
  }
  function eventLine(g) {
    var e = g.event;
    if (!e || e.mode === 'none') return 'No event. Tap to make these pictures an event.';
    if (e.mode === 'existing') return e.existingGid ? e.existingTitle : 'From the lists: tap to choose it.';
    return 'New: ' + (e.title || '(no title yet)') + (e.date ? ', ' + e.date.year : '');
  }
  /* The send description: items with their documenting, plus the people, places and event they use. */
  async function buildSend(g, sendItems, itemsById, id) {
    var lists = id.lists || { names: [], places: [], events: [] }, my = await mine(), evAllForSend = await allEvents(id);
    var send = { items: sendItems, newNames: [], newPlaces: [], known: { names: [], places: [], events: [] }, events: [] };
    var usedN = {}, usedP = {};
    sendItems.forEach(function (si) {
      var it = itemsById[si.gid];
      (it.people || []).forEach(function (p) { usedN[U(p)] = 1; });
      if (it.placeGid) usedP[U(it.placeGid)] = 1;
    });
    var e = g.event, eventGid = null;
    if (e && e.mode === 'existing' && e.existingGid) { eventGid = e.existingGid; send.known.events.push({ gid: e.existingGid, title: e.existingTitle }); }
    if (e && e.mode === 'new' && e.newGid) {
      eventGid = e.newGid;
      if (e.placeGid) usedP[U(e.placeGid)] = 1;
      send.events.push({ gid: e.newGid, title: e.title || g.name, date: e.date || null, placeGid: e.placeGid, story: e.story });
    }
    Object.keys(usedN).forEach(function (k) {
      var n = findGid(lists.names, k); if (n) { send.known.names.push(n); return; }
      n = findGid(my.names, k); if (n) send.newNames.push(n);
    });
    Object.keys(usedP).forEach(function (k) {
      var p = findGid(lists.places, k); if (p) { send.known.places.push(p); return; }
      p = findGid(my.places, k); if (p) send.newPlaces.push(p);
    });
    sendItems.forEach(function (si) {
      var it = itemsById[si.gid];
      si.title = it.title; si.story = it.story; si.placeGid = it.placeGid; si.categories = categoriesOf(it);
      si.people = (it.people || []).map(function (pg) {
        if ((it.belongs || []).some(function (q) { return U(q) === U(pg); })) return { gid: pg, belongs: true };
        var fr = it.kind === 'picture' && it.frames ? it.frames[pg] : null;
        return fr ? { gid: pg, frame: fr } : pg; });
      // The gathering's event first (IDA takes date and place from it), then this picture's others.
      var evList = eventGid ? [eventGid] : [];
      (it.events || []).forEach(function (eg) {
        if (evList.some(function (q) { return U(q) === U(eg); })) return;
        evList.push(eg);
        if (!send.known.events.some(function (k) { return U(k.gid) === U(eg); }) && !send.events.some(function (k) { return U(k.gid) === U(eg); })) {
          var e = findGid(evAllForSend, eg); send.known.events.push({ gid: eg, title: e ? e.title : '' });
        }
      });
      si.events = evList;
    });
    return send;
  }
  /* ---------- 2c. Voice recordings (Dec 7 2026) ----------
     Someone tells the story aloud. The phone records it, turns it into a WAV file
     (mono, 22,050 per second: about 2.6 MB a minute, which IDA plays) and keeps it
     in kv 'rec:<recording id>', written once. Which recordings belong to a picture
     (and who is speaking) is kept in the picture's doc; an event's in g.event. */
  var REC_RATE = 22050, REC_MAX_SECONDS = 600;
  function wavFromSamples(samples, rate) {
    var buf = new ArrayBuffer(44 + samples.length * 2), dv = new DataView(buf), o = 0;
    var str = function (s) { for (var i = 0; i < s.length; i++) dv.setUint8(o++, s.charCodeAt(i)); };
    var u32 = function (v) { dv.setUint32(o, v, true); o += 4; }, u16 = function (v) { dv.setUint16(o, v, true); o += 2; };
    str('RIFF'); u32(36 + samples.length * 2); str('WAVE'); str('fmt '); u32(16); u16(1); u16(1); u32(rate); u32(rate * 2); u16(2); u16(16);
    str('data'); u32(samples.length * 2);
    for (var i = 0; i < samples.length; i++) { var x = Math.max(-1, Math.min(1, samples[i])); dv.setInt16(o, x < 0 ? x * 0x8000 : x * 0x7fff, true); o += 2; }
    return new Blob([buf], { type: 'audio/wav' });
  }
  /* Recorded sound (whatever the phone recorded in) -> mono WAV at REC_RATE. */
  async function toWav(recorded) {
    var AC = window.AudioContext || window.webkitAudioContext;
    var ctx = new AC();
    try {
      var decoded = await new Promise(function (res, rej) { ctx.decodeAudioData(recorded, res, rej); });
      var frames = Math.max(1, Math.ceil(decoded.duration * REC_RATE));
      var off = new (window.OfflineAudioContext || window.webkitOfflineAudioContext)(1, frames, REC_RATE);
      var src = off.createBufferSource(); src.buffer = decoded; src.connect(off.destination); src.start(0);
      var rendered = await off.startRendering();
      return { blob: wavFromSamples(rendered.getChannelData(0), REC_RATE), duration: decoded.duration };
    } finally { try { ctx.close(); } catch (e) { /* ignore */ } }
  }
  /* The recorder sheet. Returns {gid, duration} once saved, or null. */
  function recordSheet(title) {
    return modal(function (s, done) {
      s.appendChild(h('h2', { text: title || 'Record the story' }));
      var status = h('div', { class: 'rectime', text: '0:00' });
      var hint = h('p', { class: 'muted small-text', text: 'Tap Start and tell the story. Tap Stop when finished. Up to 10 minutes.' });
      var btn = h('button', { class: 'btn primary huge', text: '● Start' });
      var cancel = h('button', { class: 'btn', text: 'Cancel' });
      s.appendChild(status); s.appendChild(hint); s.appendChild(h('div', { class: 'btns' }, [cancel, btn]));
      var stream = null, rec = null, chunks = [], started = 0, timer = null, finished = false;
      var stopAll = function () {
        if (timer) clearInterval(timer);
        if (stream) stream.getTracks().forEach(function (t) { t.stop(); });
      };
      cancel.onclick = function () { finished = true; try { if (rec && rec.state !== 'inactive') rec.stop(); } catch (e) { /* ignore */ } stopAll(); done(null); };
      btn.onclick = async function () {
        if (!rec) {
          if (!window.MediaRecorder || !navigator.mediaDevices) { toast('This phone cannot record here. Update iOS, or type the story instead.', null, null, 8000); return; }
          try { stream = await navigator.mediaDevices.getUserMedia({ audio: true }); }
          catch (e) { toast('The microphone is not allowed. Settings > Safari (or Chrome) > Microphone: Allow.', null, null, 9000); return; }
          rec = new MediaRecorder(stream);
          rec.ondataavailable = function (e) { if (e.data && e.data.size) chunks.push(e.data); };
          rec.onstop = async function () {
            stopAll();
            if (finished) return;
            btn.disabled = true; cancel.disabled = true; hint.textContent = 'Saving...';
            try {
              var raw = await new Blob(chunks, { type: rec.mimeType || 'audio/mp4' }).arrayBuffer();
              var w = await toWav(raw);
              var gid = IDAPhone.newGuid();
              await kvSet('rec:' + gid, w.blob);
              done({ gid: gid, duration: w.duration, created: new Date().toISOString(), speakers: [] });
            } catch (e) { toast('The recording could not be saved: ' + errText(e), null, null, 9000); done(null); }
          };
          rec.start(1000); started = Date.now();
          btn.textContent = '■ Stop'; btn.classList.add('danger');
          hint.textContent = 'Recording. Tap Stop when finished.';
          timer = setInterval(function () {
            // Sheet closed by tapping outside it: stop and turn the microphone off.
            if (!document.body.contains(btn)) { finished = true; try { rec.stop(); } catch (e) { /* ignore */ } stopAll(); return; }
            var secs = (Date.now() - started) / 1000; status.textContent = dur(secs);
            if (secs >= REC_MAX_SECONDS) { try { rec.stop(); } catch (e) { /* ignore */ } }
          }, 250);
        } else if (rec.state !== 'inactive') {
          rec.stop();
        }
      };
    });
  }
  /* The list of recordings on a picture or event page, with Play, who is speaking and remove. */
  async function recordingsBlock(v, id, list, ro, saveList, title) {
    v.appendChild(h('div', { class: 'label', text: 'Recordings' }));
    var names = await allNames(id);
    if (!list.length) v.appendChild(h('div', { class: 'muted small-text', text: 'None yet.' }));
    for (var i = 0; i < list.length; i++) {
      (function (r, n) {
        var who = (r.speakers || []).map(function (sg) { var p = findGid(names, sg); return p ? personName(p) : '?'; }).join(', ');
        var row = h('div', { class: 'recrow' }, [
          h('button', { class: 'small', text: '▶ Play', onclick: async function () {
            var b = await kvGet('rec:' + r.gid);
            if (!b) { toast('This recording is missing.'); return; }
            var a = new Audio(blobUrl(b)); a.play().catch(function () { toast('It could not be played here.'); });
          } }),
          h('div', { class: 'grow' }, [h('b', { text: 'Recording ' + (n + 1) + ' · ' + dur(r.duration) }),
            h('div', { class: 'muted small-text', text: who ? 'Speaking: ' + who : 'Who is speaking? Tap Speakers.' })]),
          ro ? null : h('button', { class: 'small', text: 'Speakers', onclick: async function () {
            var p = await choosePerson(id);
            if (!p) return;
            await saveList(function (L) { L.forEach(function (x) { if (x.gid === r.gid) { x.speakers = x.speakers || []; if (!x.speakers.some(function (q) { return U(q) === U(p.gid); })) x.speakers.push(p.gid); } }); });
            stay();
          } }),
          ro ? null : h('button', { class: 'small', text: '✕', 'aria-label': 'Remove recording', onclick: async function () {
            if (!(await ask('Remove this recording?', 'It is deleted from the phone.', 'Remove', true))) return;
            await saveList(function (L) { for (var k = L.length - 1; k >= 0; k--) if (L[k].gid === r.gid) L.splice(k, 1); });
            await del('kv', 'rec:' + r.gid);
            stay();
          } })]);
        v.appendChild(row);
        if (!ro && (r.speakers || []).length) v.appendChild(h('div', { class: 'muted small-text', style: 'margin:-4px 0 8px' },
          [h('button', { class: 'link', style: 'font-size:15px;min-height:30px;padding:0', text: 'Clear speakers', onclick: async function () {
            await saveList(function (L) { L.forEach(function (x) { if (x.gid === r.gid) x.speakers = []; }); }); stay(); } })]));
      })(list[i], i);
    }
    if (!ro) v.appendChild(h('button', { class: 'small', style: 'margin-top:8px', text: '🎙 Record the story', onclick: async function () {
      var r = await recordSheet(title);
      if (r) { await saveList(function (L) { L.push(r); }); stay(); }
    } }));
  }
  /* Recording files for a send, and the recordings lines for items and events. */
  async function attachRecordings(send, itemsById, g, files) {
    var add = async function (r) {
      var b = await kvGet('rec:' + r.gid);
      if (!b) return null;
      var path = 'recordings/' + r.gid + '.wav';
      files.push({ path: path, size: b.size, blob: b,
        read: function (a, z) { return b.slice(a, z).arrayBuffer().then(function (x) { return new Uint8Array(x); }); } });
      return { gid: r.gid, file: path, speakers: r.speakers || [] };
    };
    for (var i = 0; i < send.items.length; i++) {
      var si = send.items[i], it = itemsById[si.gid], out = [];
      for (var k = 0; k < (it.recordings || []).length; k++) { var x = await add(it.recordings[k]); if (x) out.push(x); }
      if (out.length) si.recordings = out;
    }
    var e = g.event;
    if (e && e.mode === 'new' && send.events.length) {
      var evOut = [];
      for (var j = 0; j < (e.recordings || []).length; j++) { var y = await add(e.recordings[j]); if (y) evOut.push(y); }
      if (evOut.length) send.events[0].recordings = evOut;
    }
    // Speakers are people too: IDA needs their details like any other person.
    var lists = (await identity()).lists || { names: [] }, my = await mine(), have = {};
    send.known.names.concat(send.newNames).forEach(function (n) { have[U(n.gid)] = 1; });
    var speakerGids = [];
    send.items.forEach(function (si) { (si.recordings || []).forEach(function (r) { speakerGids = speakerGids.concat(r.speakers); }); });
    send.events.forEach(function (ev) { (ev.recordings || []).forEach(function (r) { speakerGids = speakerGids.concat(r.speakers); }); });
    speakerGids.forEach(function (sg) {
      if (have[U(sg)]) return; have[U(sg)] = 1;
      var n = findGid(lists.names, sg); if (n) { send.known.names.push(n); return; }
      n = findGid(my.names, sg); if (n) send.newNames.push(n);
    });
  }
  /* ---------- 2d. Face frames (Dec 8 2026) ----------
     Where each person is in a picture: a box kept as fractions (0-1) of the upright
     picture, in the picture's doc as frames[personGid] = {left, top, width, height}.
     IDA turns them into its own face frames. Only for people in the picture (not
     "belongs to"), and only on pictures (not videos). */
  function framedPicture(src, frames, names, highlightGid) {
    // A box that is exactly the picture's size, so frames can be placed in % of it.
    var img = h('img', { class: 'fpic', alt: '' }); img.src = src;
    var box = h('div', { class: 'fbox' }, [img]);
    Object.keys(frames || {}).forEach(function (pg) {
      var f = frames[pg], n = findGid(names, pg);
      box.appendChild(h('div', { class: 'fframe' + (highlightGid && U(pg) === U(highlightGid) ? ' hot' : ''),
        style: 'left:' + f.left * 100 + '%;top:' + f.top * 100 + '%;width:' + f.width * 100 + '%;height:' + f.height * 100 + '%' },
        h('span', { text: n ? (n.first || n.last || personName(n)) : '?' })));
    });
    return h('div', { class: 'fwrap' }, box);
  }

  /* Mark one person's face: tap the middle of the face, then Bigger / Smaller, or drag the box. */
  async function screenFrame(gid, itemId, personGid) {
    var it = await getItem(itemId), id = await identity(), g = await get('gatherings', gid);
    if (!it || !g) { go('#/g/' + gid); return; }
    var names = await allNames(id), person = findGid(names, personGid), v = $('view');
    var who = person ? personName(person) : 'this person';
    setTop(back('#/doc/' + gid + '/' + itemId, 'Cancel'), 'Face frame', null);
    v.appendChild(h('p', { class: 'muted', text: 'Tap the middle of ' + who + '\'s face. Then use Bigger or Smaller, or drag the box, until it fits the face.' }));
    var W = it.width || 1, H = it.height || 1;
    var others = {}; Object.keys(it.frames || {}).forEach(function (k) { if (U(k) !== U(personGid)) others[k] = it.frames[k]; });
    var wrap = framedPicture(blobUrl(it.blob), others, names, null), box = wrap.firstChild;
    wrap.className = 'fwrap big';
    var f = it.frames && it.frames[personGid] ? Object.assign({}, it.frames[personGid]) : null;
    var mine = h('div', { class: 'fframe hot' }, h('span', { text: person ? (person.first || person.last || who) : '?' }));
    var draw = function () {
      if (!f) { mine.style.display = 'none'; return; }
      mine.style.display = '';
      mine.style.left = f.left * 100 + '%'; mine.style.top = f.top * 100 + '%';
      mine.style.width = f.width * 100 + '%'; mine.style.height = f.height * 100 + '%';
    };
    var keepIn = function () {
      f.width = Math.min(f.width, 1); f.height = Math.min(f.height, 1);
      f.left = Math.max(0, Math.min(1 - f.width, f.left)); f.top = Math.max(0, Math.min(1 - f.height, f.top));
    };
    box.appendChild(mine); draw();
    var frac = function (e) { var r = box.getBoundingClientRect(); return { x: (e.clientX - r.left) / r.width, y: (e.clientY - r.top) / r.height }; };
    // Tap on the picture: centre a square box there (about a fifth of the picture's short side).
    box.addEventListener('click', function (e) {
      if (e.target === mine || mine.contains(e.target)) return;
      var p = frac(e), side = 0.2 * Math.min(W, H);
      var fw = f ? f.width : side / W, fh = f ? f.height : side / H;
      f = { left: p.x - fw / 2, top: p.y - fh / 2, width: fw, height: fh }; keepIn(); draw();
    });
    // Drag the box to move it.
    var drag = null;
    mine.addEventListener('pointerdown', function (e) { drag = { p: frac(e), l: f.left, t: f.top }; mine.setPointerCapture(e.pointerId); e.preventDefault(); });
    mine.addEventListener('pointermove', function (e) {
      if (!drag) return; var p = frac(e);
      f.left = drag.l + (p.x - drag.p.x); f.top = drag.t + (p.y - drag.p.y); keepIn(); draw();
    });
    var endDrag = function () { drag = null; };
    mine.addEventListener('pointerup', endDrag); mine.addEventListener('pointercancel', endDrag);
    v.appendChild(wrap);
    var resize = function (k) {
      if (!f) { toast('Tap the face first.'); return; }
      var cx = f.left + f.width / 2, cy = f.top + f.height / 2;
      f.width = Math.max(0.03, f.width * k); f.height = Math.max(0.03, f.height * k);
      f.left = cx - f.width / 2; f.top = cy - f.height / 2; keepIn(); draw();
    };
    v.appendChild(h('div', { class: 'row', style: 'margin-top:12px' }, [
      h('button', { class: 'btn', text: '− Smaller', onclick: function () { resize(1 / 1.2); } }),
      h('button', { class: 'btn', text: '+ Bigger', onclick: function () { resize(1.2); } })]));
    var back2 = function () { go('#/doc/' + gid + '/' + itemId); };
    setBottom([
      h('button', { class: 'btn danger', text: 'No frame', onclick: async function () {
        await saveDoc(itemId, function (x) { if (x.frames) delete x.frames[personGid]; }); back2(); } }),
      h('button', { class: 'btn primary', text: 'Save', onclick: async function () {
        if (!f) { toast('Tap the middle of the face first.'); return; }
        var r4 = function (n) { return Math.round(n * 10000) / 10000; };
        var keep = { left: r4(f.left), top: r4(f.top), width: r4(f.width), height: r4(f.height) };
        await saveDoc(itemId, function (x) { x.frames = x.frames || {}; x.frames[personGid] = keep; });
        var gg = await get('gatherings', gid); if (gg.made) { await dropPackages(gg); await put('gatherings', gg); }
        back2(); } })]);
  }
  function gatheringMenu(g) {
    var items = [{ text: 'Rename', run: async function () {
      var n = await askText('Rename gathering', g.name, 'Rename');
      if (n) { g = await get('gatherings', g.id); g.name = n; await put('gatherings', g); route(); }
    } }];
    if (!g.sent && g.items.length) items.push({ text: 'Send', run: function () { go('#/send/' + g.id); } });
    items.push({ text: 'Clear gathering', danger: true, run: function () { clearGathering(g); } });
    menu(g.name, items);
  }
  async function clearGathering(g) {
    var ok = await ask('Clear ' + g.name + '?', g.sent ? 'It was sent ' + niceDate(g.sent.when) + '. The pictures stay in Photos.'
      : 'It has not been sent. Its items leave this app; the pictures stay in Photos.', 'Clear', true);
    if (!ok) return;
    await deleteGathering(g.id);
    go('#/');
  }
  async function deleteGathering(gid) {
    var its = await byGathering('items', gid);
    for (var i = 0; i < its.length; i++) await delItem(its[i].id);
    var g = await get('gatherings', gid);
    if (g) await dropPackages(g);
    await del('gatherings', gid);
  }
  async function dropPackages(g) {
    var pks = await byGathering('packages', g.id);
    for (var i = 0; i < pks.length; i++) await del('packages', pks[i].id);
    g.made = null;
  }
  var pendingRemovals = {};
  async function removeItem(gid, itemId) {
    var g = await get('gatherings', gid), at = g.items.indexOf(itemId);
    if (at < 0) return;
    var removed = { id: g.items[at], kind: g.kinds[at], sha: g.shas[at], at: at };
    g.items.splice(at, 1); g.kinds.splice(at, 1); g.shas.splice(at, 1); g.updated = new Date().toISOString();
    await dropPackages(g);
    await put('gatherings', g);
    var timer = setTimeout(function () { delete pendingRemovals[itemId]; delItem(itemId); }, 7000);
    pendingRemovals[itemId] = timer;
    route();
    toast((removed.kind === 'video' ? 'Video' : 'Picture') + ' removed', 'Undo', async function () {
      clearTimeout(timer); delete pendingRemovals[itemId];
      var g2 = await get('gatherings', gid);
      var pos = Math.min(removed.at, g2.items.length);
      g2.items.splice(pos, 0, removed.id); g2.kinds.splice(pos, 0, removed.kind); g2.shas.splice(pos, 0, removed.sha);
      await dropPackages(g2);
      await put('gatherings', g2); route();
    }, 6500);
  }

  /* ---------- 10. Send ---------- */
  var EST = { 2400: 1.1 * MB, 1600: 0.55 * MB, 1024: 0.25 * MB };
  function estimateSizes(items, px) {
    return items.map(function (it) {
      if (it.kind === 'video') return it.size;
      if (!px) return it.ext === 'jpg' ? it.size : Math.round(it.size * 1.4);
      var big = Math.max(it.width || 0, it.height || 0);
      if (big && big <= px && it.ext === 'jpg') return it.size;
      return Math.min(it.ext === 'jpg' ? it.size : Infinity, EST[px] || it.size);
    });
  }
  var shareFiles = {};
  async function screenSend(gid) {
    var g = await get('gatherings', gid), id = await identity(), s = await settings();
    if (!g) { go('#/'); return; }
    setTop(back('#/g/' + gid), 'Send', null);
    var v = $('view');
    if (!id || !id.idas || !id.idas.length) {
      v.appendChild(h('div', { class: 'card warn' }, [h('b', { text: 'Pair with an IDA first. ' }), 'Packages are locked so only that IDA can open them.']));
      setBottom([h('button', { class: 'btn primary', text: 'Pair with an IDA', onclick: function () { go('#/pair'); } })]);
      return;
    }
    var items = [];
    for (var i = 0; i < g.items.length; i++) { var it = await getItem(g.items[i]); if (it) items.push(it); }
    var made = g.made;   // {idaId, presetId, count, names, sizes, shared[]}
    var state = { idaId: made ? made.idaId : (g.lastIdaId || id.home.appSourceId), presetId: made ? made.presetId : (g.lastPresetId || s.defaultPreset) };

    // destination
    v.appendChild(h('div', { class: 'label', text: 'Send to' }));
    var sel = h('select', { disabled: !!made }, id.idas.map(function (d) {
      var o = h('option', { value: d.appSourceId, text: d.name + (d.appSourceId === id.home.appSourceId ? ' (Primary IDA)' : '') });
      if (d.appSourceId === state.idaId) o.selected = true;
      return o;
    }));
    sel.onchange = function () { state.idaId = sel.value; draw(); };
    v.appendChild(sel);
    // size presets
    v.appendChild(h('div', { class: 'label', text: 'Package size' }));
    var seg = h('div', { class: 'seg' });
    v.appendChild(seg);
    var summary = h('div', { class: 'card soft', style: 'margin-top:14px' });
    var warn = h('div');
    var pkBox = h('div');
    v.appendChild(summary); v.appendChild(warn); v.appendChild(pkBox);

    function draw() {
      var p = presetOf(s, state.presetId);
      seg.innerHTML = '';
      s.presets.forEach(function (q) {
        seg.appendChild(h('button', { class: q.id === p.id ? 'on' : '', text: q.name + ' ' + q.mb + 'MB', disabled: !!made,
          onclick: function () { state.presetId = q.id; draw(); } }));
      });
      var c = countKinds(g), sizes = estimateSizes(items, p.px), total = sizes.reduce(function (a, b) { return a + b; }, 0);
      var count = made ? made.count : IDAPhone.planSet(sizes, Math.max(MB, p.mb * MB - 64 * 1024 - items.length * 1200)).length;
      var pxName = (SIZES.filter(function (z) { return z.px === p.px; })[0] || SIZES[0]).name;
      summary.innerHTML = '';
      summary.appendChild(h('h3', { text: [c.pictures ? plural(c.pictures, 'picture') : '', c.videos ? plural(c.videos, 'video') : ''].filter(Boolean).join(', ') }));
      summary.appendChild(h('div', { class: 'muted small-text', text: 'Pictures sent at ' + pxName + ' · ' + (made ? '' : 'about ') +
        mb(made ? made.sizes.reduce(function (a, b) { return a + b; }, 0) : total) + ' · ' + (made ? 'made ' : 'makes ') + plural(count, 'package') }));
      warn.innerHTML = '';
      if (state.idaId !== id.home.appSourceId && !multiOk(id)) warn.appendChild(h('div', { class: 'card warn small-text' }, [h('b', { text: 'Not unlocked for this IDA. ' }), NEED_MULTI]));
      if (state.idaId !== id.home.appSourceId) warn.appendChild(h('div', { class: 'card warn small-text', text: 'This is not your Primary IDA, so there this phone is a Secondary Phone: categories are not used (pictures get 1 Undocumented), and that IDA will match people and places in its own import review.' }));
      var big = items.filter(function (x) { return x.kind === 'video'; }).reduce(function (a, b) { return a + b.size; }, 0);
      var hv = items.filter(function (x) { return x.codec === 'hevc'; }).length;
      if (hv) warn.appendChild(h('div', { class: 'card warn small-text' }, [h('b', { text: plural(hv, 'video') + ' in a format IDA cannot play. ' }), HEVC_HELP]));
      if (!made && count > 1) {
        var cloud = s.presets.filter(function (q) { return q.mb > p.mb; }).sort(function (a, b) { return b.mb - a.mb; })[0];
        var why = items.filter(function (x) { return x.kind === 'video'; }).length ? 'Videos are sent at full size, so they fill packages fast. ' : '';
        if (cloud) {
          var n2 = IDAPhone.planSet(estimateSizes(items, cloud.px), Math.max(MB, cloud.mb * MB - 64 * 1024 - items.length * 1200)).length;
          if (n2 < count) warn.appendChild(h('div', { class: 'card warn small-text' }, [why + p.name + ' makes ' + count + ' packages; ' + cloud.name + ' would make ' + plural(n2, 'package') + '. ',
            h('button', { class: 'link small-text', style: 'min-height:0;padding:0', text: 'Use ' + cloud.name, onclick: function () { state.presetId = cloud.id; draw(); } })]));
        }
      }
      if (big > 600 * MB) warn.appendChild(h('div', { class: 'card warn small-text', text: 'The videos add up to ' + mb(big) + '. Making packages may be slow, and a phone can run short of memory with very large videos.' }));
      drawPackages();
    }
    function drawPackages() {
      pkBox.innerHTML = '';
      if (!made) {
        setBottom([h('button', { class: 'btn primary', text: 'Make packages', disabled: !items.length, onclick: makeNow })]);
        return;
      }
      pkBox.appendChild(h('div', { class: 'label', text: 'Packages' }));
      var cloudFolder = s.cloudFolder === undefined ? 'My Drive › IDA Exchange › Incoming' : s.cloudFolder;
      if (cloudFolder) pkBox.appendChild(h('div', { class: 'card soft small-text' }, [
        h('b', { text: 'Sending by the cloud? ' }), 'Tap Share, choose ', h('b', { text: 'Save to Files' }), ', then ', h('b', { text: 'Drive' }),
        ' and the folder ', h('b', { text: cloudFolder }), ', and tap Save. (Sharing to the Drive icon puts it at the top of My Drive instead, unless you change its Folder line.)']));
      var shareOk = IS_PHONE && !!(navigator.share && navigator.canShare);
      var allFiles = made.names.map(function (n, i) { return shareFiles[gid + ':' + (i + 1)]; }).filter(Boolean);
      if (shareOk && made.count > 1 && allFiles.length === made.count && (function () { try { return navigator.canShare({ files: allFiles }); } catch (e) { return false; } })()) {
        pkBox.appendChild(h('button', { class: 'btn primary', style: 'width:100%;margin-bottom:8px', text: 'Share all ' + made.count + ' packages at once',
          onclick: async function () {
            try { await navigator.share({ files: allFiles, title: g.name }); } catch (e) { if (e && e.name === 'AbortError') return; toast('Sharing all at once did not work here. Share them one by one.'); return; }
            g = await get('gatherings', gid); made = g.made; made.shared = made.shared.map(function () { return true; }); await put('gatherings', g);
            if (!g.sent) await markSent(false);
            drawPackages();
          } }));
      }
      made.names.forEach(function (name, i) {
        var f = shareFiles[gid + ':' + (i + 1)];
        var canShareThis = shareOk && f && safeCanShare(f);
        var btn = h('button', { class: 'small' + (made.shared[i] ? ' done' : ''), text: made.shared[i] ? '✓ ' + (canShareThis ? 'Shared' : 'Saved') : (canShareThis ? 'Share' : 'Save'),
          onclick: function () { sharePackage(i, canShareThis); } });
        pkBox.appendChild(h('div', { class: 'pk' }, [h('div', { class: 'grow', text: 'Package ' + (i + 1) + ' of ' + made.count + ' · ' + mb(made.sizes[i]) }), btn]));
        if (canShareThis) pkBox.appendChild(h('div', { style: 'text-align:right' }, h('button', { class: 'link small-text', text: 'Save to this device instead', onclick: function () { sharePackage(i, false); } })));
      });
      pkBox.appendChild(h('p', { class: 'muted small-text', text: shareOk
        ? 'Share each package to email, Drive, Messages or Files. On the computer, put the packages in IDA\'s Exchange\\Incoming folder and open them in IDA.'
        : 'Save asks where to put each package (on a phone it goes to Downloads). Put them in IDA\'s Exchange\\Incoming folder and open them in IDA.' }));
      setBottom([h('button', { class: 'btn', text: 'Remake', onclick: remake }),
        h('button', { class: 'btn primary', text: 'Finished', onclick: finish })]);
    }
    async function sharePackage(i, viaShare) {
      var f = shareFiles[gid + ':' + (i + 1)];
      if (!f) { toast('Package not ready. Open Send again.'); return; }
      if (viaShare) {
        try { await navigator.share({ files: [f], title: f.name }); }
        catch (e) {
          if (e && e.name === 'AbortError') return;
          toast('Sharing did not work here (' + errText(e) + '). Saving to this device instead.');
          if (!(await download(f))) return;
        }
      } else if (!(await download(f))) return;
      g = await get('gatherings', gid); made = g.made; made.shared[i] = true; await put('gatherings', g);
      if (made.shared.every(Boolean) && !g.sent) await markSent(false);
      drawPackages();
    }
    async function markSent(goHome) {
      g = await get('gatherings', gid);
      if (!g.sent) {
        var d = id.idas.filter(function (x) { return x.appSourceId === g.made.idaId; })[0];
        g.sent = { when: new Date().toISOString(), idaId: g.made.idaId, idaName: d ? d.name : 'IDA', count: g.made.count, presetName: presetOf(s, g.made.presetId).name };
        await put('gatherings', g);
        for (var k = 0; k < g.shas.length; k++) await put('sent', { sha: g.shas[k], when: g.sent.when, idaId: g.sent.idaId, idaName: g.sent.idaName });
        // A new event made here can be picked again in later gatherings, until a lists file from IDA carries it.
        if (g.event && g.event.mode === 'new' && g.event.newGid) {
          var me = await mine();
          if (!findGid(me.events, g.event.newGid)) { me.events.push({ gid: g.event.newGid, title: g.event.title || g.name }); await saveMine(me); }
        }
      }
      if (goHome) go('#/');
    }
    async function finish() {
      g = await get('gatherings', gid);
      var left = g.made.shared.filter(function (x) { return !x; }).length;
      if (left && !(await ask('Mark as sent?', plural(left, 'package') + ' not shared or saved yet. IDA waits until it has every package of the set.', 'Mark as sent'))) return;
      await markSent(true);
    }
    async function remake() {
      if (!(await ask('Make the packages again?', 'Any packages already sent from this gathering should be thrown away; IDA would see the new set as a different send.', 'Remake'))) return;
      g = await get('gatherings', gid);
      await dropPackages(g); g.sent = null; await put('gatherings', g);
      made = null; draw();
    }
    async function makeNow() {
      var ida = id.idas.filter(function (x) { return x.appSourceId === state.idaId; })[0];
      if (state.idaId !== id.home.appSourceId && !multiOk(id)) { toast(NEED_MULTI, null, null, 9000); return; }
      var p = presetOf(s, state.presetId);
      var prog = showProgress('Preparing pictures...');
      setBottom([h('button', { class: 'btn primary', text: 'Making packages...', disabled: true })]);
      try {
        g = await get('gatherings', gid);
        await dropPackages(g);
        var files = [], sendItems = [];
        for (var i = 0; i < items.length; i++) {
          var it = items[i], out;
          prog.set(i / items.length * 0.4, 'Preparing ' + (i + 1) + ' of ' + items.length + '...');
          if (it.kind === 'picture') out = await IDAMedia.pictureForSend(it, p.px);
          else out = { blob: it.blob, width: it.width, height: it.height, ext: it.ext };
          var path = 'media/' + it.id + '.' + out.ext;
          files.push({ path: path, size: out.blob.size, blob: out.blob,
            read: (function (b) { return function (a, z) { return b.slice(a, z).arrayBuffer().then(function (x) { return new Uint8Array(x); }); }; })(out.blob) });
          sendItems.push({ gid: it.id, kind: it.kind, file: path, originalName: it.name, width: out.width || undefined, height: out.height || undefined,
            date: it.date || null, gps: it.gps || null, sha: it.sha });
        }
        var byId = {}; items.forEach(function (x) { byId[x.id] = x; });
        var sendDesc = await buildSend(g, sendItems, byId, id);
        await attachRecordings(sendDesc, byId, g, files);
        var bodyXml = IDAPhone.sendBody(sendDesc);
        var who = Object.assign({}, id, { home: id.home });
        var names = [], sizes = [], when = stamp();
        // Room for package.xml (the description is repeated in every package), the phone card and zip headers, so no package passes the size.
        var overhead = 64 * 1024 + new TextEncoder().encode(bodyXml).length + files.length * 400;
        await IDAPhone.buildSetLazy(who, ida, { bodyXml: bodyXml, files: files, maxBytes: Math.max(MB, p.mb * MB - overhead),
          onPackage: async function (pk, part, of) {
            prog.set(0.4 + part / of * 0.6, 'Locking package ' + part + ' of ' + of + '...');
            var name = safeName(id.phoneName) + ' ' + when + ' (' + part + ' of ' + of + ').idaphone';
            var blob = new Blob([pk.bytes], { type: 'application/octet-stream' });
            await put('packages', { id: gid + ':' + part, gatheringId: gid, part: part, name: name, blob: blob });
            names.push(name); sizes.push(blob.size);
          } });
        g = await get('gatherings', gid);
        g.made = { idaId: ida.appSourceId, presetId: p.id, count: names.length, names: names, sizes: sizes, shared: names.map(function () { return false; }), when: new Date().toISOString() };
        g.lastIdaId = ida.appSourceId; g.lastPresetId = p.id;
        await put('gatherings', g);
        made = g.made;
        await loadShareFiles();
        prog.close();
        draw();
      } catch (e) {
        prog.close();
        toast('Packages could not be made: ' + errText(e), null, null, 9000);
        draw();
      }
    }
    async function loadShareFiles() {
      shareFiles = {};
      var pks = await byGathering('packages', gid);
      pks.forEach(function (pk) { shareFiles[pk.id] = new File([pk.blob], pk.name, { type: 'application/octet-stream' }); });
    }
    if (made) await loadShareFiles();
    draw();
  }
  function safeCanShare(f) { try { return navigator.canShare({ files: [f] }); } catch (e) { return false; } }
  /* On a computer, Chrome and Edge can ask where to save, so the package can go straight into IDA's
     Exchange\Incoming folder (the browser remembers the folder next time). Elsewhere it is an ordinary download.
     Resolves false if the person cancelled. */
  async function download(f) {
    if (window.showSaveFilePicker && !/Android|iPhone|iPad/.test(navigator.userAgent)) {
      try {
        var hnd = await window.showSaveFilePicker({ suggestedName: f.name, id: 'ida-incoming',
          types: [{ description: 'IDA phone package', accept: { 'application/octet-stream': ['.idaphone'] } }] });
        var w = await hnd.createWritable(); await w.write(f); await w.close();
        toast('Saved ' + hnd.name + '.');
        return true;
      } catch (e) {
        if (e && e.name === 'AbortError') return false;
        /* fall through to an ordinary download */
      }
    }
    var url = URL.createObjectURL(f), a = h('a', { href: url, download: f.name });
    document.body.appendChild(a); a.click();
    setTimeout(function () { URL.revokeObjectURL(url); a.remove(); }, 4000);
    toast('Saved to Downloads. If you do not see it, press Ctrl+J and choose Keep.', null, null, 8000);
    return true;
  }

  /* ---------- 12. Pair with an IDA ---------- */
  async function screenPair() {
    var id = await identity();
    setTop(back(id && id.home ? '#/settings' : '#/', 'Cancel'), 'Pair with an IDA', null);
    var v = $('view'), found = null, stopCam = null, pairFile = null;
    v.appendChild(h('p', { class: 'muted', text: 'On the computer, open IDA, choose Paired Phones, then Pair a Phone. Point this camera at the QR code.' }));
    var cam = h('div', { class: 'cam' }, h('div', { text: 'Starting the camera...' }));
    v.appendChild(cam);
    var foundBox = h('div', { style: 'margin-top:14px' });
    v.appendChild(foundBox);
    var nameLabel = h('div', { class: 'label', text: 'Name this phone' });
    var nameInp = h('input', { type: 'text', maxlength: 40, value: id ? id.phoneName : guessPhoneName() });
    var homeChk = h('input', { type: 'checkbox', id: 'mkhome', style: 'width:26px;height:26px' });
    var homeRow = h('label', { class: 'row', for: 'mkhome', style: 'margin-top:12px' }, [homeChk, h('span', { text: 'Make this my Primary IDA (the phone gets its lists from it instead)' })]);
    var nameBox = h('div', {}, [nameLabel, nameInp]);
    nameBox.hidden = true;
    v.appendChild(nameBox);
    var resultBox = h('div', { style: 'margin-top:14px' });
    v.appendChild(resultBox);
    var qrFile = h('input', { type: 'file', accept: 'image/*', hidden: true });
    qrFile.onchange = async function () {
      var f = qrFile.files[0]; qrFile.value = ''; if (!f) return;
      try { var t = await decodeQrImage(f); if (!t) throw new Error('No QR code found in that picture.'); await gotText(t); }
      catch (e) { toast(errText(e)); }
    };
    v.appendChild(qrFile);

    async function gotText(text) {
      try {
        var ida = await IDAPhone.readPairing(text);
        if (ida.expires && new Date(ida.expires) < new Date()) throw new Error('This pairing code has expired. Choose Pair a Phone in IDA again.');
        found = ida;
        if (stopCam) { stopCam(); stopCam = null; }
        cam.hidden = true;
        var already = id && id.idas && id.idas.some(function (d) { return d.appSourceId === ida.appSourceId; });
        var isHome = !id || !id.home || id.home.appSourceId === ida.appSourceId;
        var needMulti = !isHome && !already && !multiOk(id);
        foundBox.innerHTML = '';
        foundBox.appendChild(h('div', { class: 'card good' }, [h('h3', { text: 'Found: ' + ida.name }),
          h('div', { class: 'muted small-text', text: (ida.code ? 'Pairing code ' + ida.code + ' · ' : '') +
            (isHome ? 'this will be your Primary IDA (this phone becomes its Primary Phone and gets its lists)' : 'another family member\'s IDA; this phone will be a Secondary Phone there (your Primary IDA is ' + id.home.name + ')') + (already ? ' · paired before; pairing again refreshes it' : '') })]));
        nameBox.hidden = false;
        if (!isHome) { homeChk.checked = false; nameBox.appendChild(homeRow); }
        if (needMulti) foundBox.appendChild(h('div', { class: 'card warn small-text', text: NEED_MULTI + ' Or tick Make this my Primary IDA: this phone then moves to ' + ida.name + ' and stops sending to ' + id.home.name + '.' }));
        setBottom([h('button', { class: 'btn', text: 'Paste code', onclick: pasteCode }), h('button', { class: 'btn primary', text: 'Pair', onclick: pairNow })]);
      } catch (e) { toast(errText(e)); }
    }
    function pasteCode() {
      modal(function (s, done) {
        var ta = h('textarea', { placeholder: '{"t":"IDA-PAIR-1", ...}' });
        s.appendChild(h('h2', { text: 'Paste the pairing code' }));
        s.appendChild(h('p', { class: 'muted small-text', text: 'On the QR page in IDA, choose Copy pairing text, then paste it here.' }));
        s.appendChild(ta);
        s.appendChild(h('div', { class: 'btns' }, [h('button', { class: 'btn', text: 'Cancel', onclick: function () { done(); } }),
          h('button', { class: 'btn primary', text: 'Use it', onclick: function () { done(); gotText(ta.value); } })]));
      });
    }
    async function pairNow() {
      if (!found) return;
      var name = nameInp.value.trim();
      if (!name) { toast('Give this phone a name, so IDA can tell your phones apart.'); return; }
      setBottom([h('button', { class: 'btn primary', text: 'Pairing...', disabled: true })]);
      try {
        id = await identity();
        if (!id) {
          resultBox.innerHTML = ''; resultBox.appendChild(h('div', { class: 'card soft', text: 'Making this phone\'s keys (a few seconds)...' }));
          id = await IDAPhone.newIdentity(name, true);
          id.idas = [];
        }
        id.phoneName = name;
        var isNew = !(id.idas || []).some(function (d) { return d.appSourceId === found.appSourceId; });
        var moving = id.home && id.home.appSourceId !== found.appSourceId && homeChk.checked;
        if (id.home && id.home.appSourceId !== found.appSourceId && isNew && !moving && !multiOk(id)) {
          resultBox.innerHTML = ''; resultBox.appendChild(h('div', { class: 'card warn', text: NEED_MULTI }));
          setBottom([h('button', { class: 'btn', text: 'Paste code', onclick: pasteCode }), h('button', { class: 'btn primary', text: 'Pair', onclick: pairNow })]);
          return;
        }
        // Without an unlock, moving the Primary IDA ends the pairing with the old one(s).
        if (moving && !multiOk(id)) {
          if (!(await ask('Move to ' + found.name + '?', 'Without a multi-pairing licence this phone pairs with one IDA. ' + found.name +
              ' becomes its Primary IDA, and it stops sending to ' + id.home.name + '.', 'Move', true))) {
            setBottom([h('button', { class: 'btn', text: 'Paste code', onclick: pasteCode }), h('button', { class: 'btn primary', text: 'Pair', onclick: pairNow })]);
            return;
          }
          id.idas = [];
        }
        var entry = { appSourceId: found.appSourceId, name: found.name, jwk: found.jwk, xml: found.xml, fingerprint: found.fingerprint, code: found.code, paired: new Date().toISOString() };
        id.idas = (id.idas || []).filter(function (d) { return d.appSourceId !== entry.appSourceId; });
        id.idas.push(entry);
        if (!id.home || id.home.appSourceId === entry.appSourceId || homeChk.checked) {
          if (id.home && id.home.appSourceId !== entry.appSourceId) { id.lists = null; delete id.listsVersion; delete id.multipair; }
          id.home = entry;
        }
        var pk = await IDAPhone.pairingPackage(id, found);
        await kvSet('identity', id);
        pairFile = new File([pk.bytes], safeName(name) + ' ' + stamp() + ' pairing.idaphone', { type: 'application/octet-stream' });
        resultBox.innerHTML = '';
        var canShare = IS_PHONE && !!(navigator.share && navigator.canShare) && safeCanShare(pairFile);
        var sendBtn = h('button', { class: 'small primary', text: canShare ? 'Share pairing package' : 'Save pairing package', onclick: async function () {
          if (canShare) { try { await navigator.share({ files: [pairFile], title: pairFile.name }); } catch (e) { if (e.name !== 'AbortError') { if (!(await download(pairFile))) return; } else return; } }
          else if (!(await download(pairFile))) return;
          sendBtn.className = 'small done'; sendBtn.textContent = '✓ ' + (canShare ? 'Shared' : 'Saved');
        } });
        resultBox.appendChild(h('div', { class: 'card good' }, [h('h3', { text: 'Paired with ' + found.name }),
          h('p', { class: 'small-text', text: 'One more step: this small package tells IDA this phone\'s key. Send it to the computer, put it in IDA\'s Exchange\\Incoming folder and open it in IDA. It also tests the whole path.' }),
          sendBtn,
          canShare ? h('div', {}, h('button', { class: 'link small-text', text: 'Save to this device instead', onclick: function () { download(pairFile); } })) : null]));
        setBottom([h('button', { class: 'btn primary', text: 'Done', onclick: function () { go('#/'); } })]);
        resultBox.scrollIntoView({ behavior: 'smooth', block: 'center' });
      } catch (e) {
        resultBox.innerHTML = ''; resultBox.appendChild(h('div', { class: 'card warn', text: 'Pairing failed: ' + errText(e) }));
        setBottom([h('button', { class: 'btn', text: 'Paste code', onclick: pasteCode }), h('button', { class: 'btn primary', text: 'Pair', onclick: pairNow })]);
      }
    }
    setBottom([h('button', { class: 'btn', text: 'Paste code', onclick: pasteCode }),
      h('button', { class: 'btn', text: 'Picture of code', onclick: function () { qrFile.click(); } })]);
    stopCam = await startScanner(cam, gotText);
    cleanup = function () { if (stopCam) stopCam(); };
  }
  function guessPhoneName() {
    var ua = navigator.userAgent;
    if (/iPhone/.test(ua)) return 'iPhone'; if (/iPad/.test(ua)) return 'iPad'; if (/Android/.test(ua)) return 'Android phone';
    return 'Computer test phone';
  }
  async function startScanner(box, onText) {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      box.innerHTML = ''; box.appendChild(h('div', { style: 'padding:20px', text: 'No camera here. Use Paste code, or Picture of code with a photo or screenshot of the QR code.' }));
      return null;
    }
    var stream, stopped = false, timer = null;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment', width: { ideal: 1920 }, height: { ideal: 1080 } }, audio: false });
    } catch (e) {
      box.innerHTML = ''; box.appendChild(h('div', { style: 'padding:20px', text: 'The camera could not start (' + (e.name || errText(e)) + '). Use Paste code, or Picture of code.' }));
      return null;
    }
    var video = h('video', { playsinline: true, muted: true, autoplay: true });
    video.srcObject = stream; video.muted = true;
    box.innerHTML = ''; box.appendChild(video); box.appendChild(h('div', { class: 'aim' }));
    try { await video.play(); } catch (e) { /* autoplay may need a tap; frames still arrive on most phones */ }
    var detector = null;
    if ('BarcodeDetector' in window) { try { detector = new window.BarcodeDetector({ formats: ['qr_code'] }); } catch (e) { detector = null; } }
    var canvas = document.createElement('canvas'), ctx = canvas.getContext('2d', { willReadFrequently: true });
    async function tick() {
      if (stopped) return;
      try {
        if (video.readyState >= 2 && video.videoWidth) {
          var text = null;
          if (detector) { var r = await detector.detect(video); if (r && r.length) text = r[0].rawValue; }
          else {
            var s = Math.min(1, 1280 / Math.max(video.videoWidth, video.videoHeight));
            canvas.width = Math.round(video.videoWidth * s); canvas.height = Math.round(video.videoHeight * s);
            ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
            var img = ctx.getImageData(0, 0, canvas.width, canvas.height);
            var q = jsQR(img.data, img.width, img.height, { inversionAttempts: 'dontInvert' });
            if (q) text = q.data;
          }
          if (text && /IDA-PAIR-1/.test(text)) { stop(); onText(text); return; }
        }
      } catch (e) { /* keep trying */ }
      timer = setTimeout(tick, 200);
    }
    function stop() { stopped = true; clearTimeout(timer); stream.getTracks().forEach(function (t) { t.stop(); }); }
    tick();
    return stop;
  }
  async function decodeQrImage(file) {
    var url = URL.createObjectURL(file);
    try {
      var img = new Image();
      await new Promise(function (res, rej) { img.onload = res; img.onerror = function () { rej(new Error('That picture cannot be read.')); }; img.src = url; });
      var tries = [1600, 1000, 2400];
      for (var i = 0; i < tries.length; i++) {
        var s = Math.min(1, tries[i] / Math.max(img.naturalWidth, img.naturalHeight));
        var c = document.createElement('canvas'); c.width = Math.round(img.naturalWidth * s); c.height = Math.round(img.naturalHeight * s);
        var ctx = c.getContext('2d'); ctx.drawImage(img, 0, 0, c.width, c.height);
        var d = ctx.getImageData(0, 0, c.width, c.height), q = jsQR(d.data, d.width, d.height);
        if (q) return q.data;
      }
      return null;
    } finally { URL.revokeObjectURL(url); }
  }

  /* ---------- 11. Settings ---------- */
  async function screenSettings() {
    var id = await identity(), s = await settings();
    setTop(back('#/'), 'Settings', null);
    var v = $('view');
    // phone
    v.appendChild(h('div', { class: 'label', text: 'This phone' }));
    if (id) {
      v.appendChild(h('div', { class: 'card' }, [h('div', { class: 'row' }, [h('div', { class: 'grow' }, [h('b', { text: id.phoneName }),
        h('div', { class: 'muted small-text', text: 'Phone ID ' + id.phoneId.slice(0, 8) + '…' })]),
        h('button', { class: 'small', text: 'Rename', onclick: async function () {
          var n = await askText('Name this phone', id.phoneName, 'Save');
          if (n) { id.phoneName = n; await kvSet('identity', id); toast('Renamed. IDA learns the new name with the next package.'); route(); }
        } })])]));
    } else v.appendChild(h('div', { class: 'card muted', text: 'Not paired yet.' }));
    // IDAs
    v.appendChild(h('div', { class: 'label', text: 'Paired IDAs' }));
    var idas = (id && id.idas) || [];
    if (!idas.length) v.appendChild(h('div', { class: 'muted', text: 'None yet.' }));
    idas.forEach(function (d) {
      var home = id.home && id.home.appSourceId === d.appSourceId;
      v.appendChild(h('div', { class: 'card' + (home ? ' soft' : '') }, [h('div', { class: 'row' }, [h('div', { class: 'grow' }, [
        h('b', { text: d.name + (home ? ' (Primary IDA)' : ' (Secondary)') }), h('div', { class: 'muted small-text', text: 'Paired ' + niceDate(d.paired) })]),
        h('button', { class: 'small', text: 'Pairing package', onclick: async function () {
          try {
            var pk = await IDAPhone.pairingPackage(id, d);
            await download(new File([pk.bytes], safeName(id.phoneName) + ' ' + stamp() + ' pairing.idaphone', { type: 'application/octet-stream' }));
          } catch (e) { toast('Could not make it: ' + errText(e)); }
        } }),
        home ? null : h('button', { class: 'small', text: 'Remove', onclick: async function () {
          if (!(await ask('Remove ' + d.name + '?', 'This phone will no longer make packages for it. You can pair again later.', 'Remove', true))) return;
          id.idas = id.idas.filter(function (x) { return x.appSourceId !== d.appSourceId; }); await kvSet('identity', id); route();
        } })])]));
    });
    v.appendChild(h('div', { class: 'row', style: 'gap:10px;flex-wrap:wrap' }, [
      h('button', { class: 'small primary', text: 'Pair with an IDA', onclick: function () { go('#/pair'); } }),
      id && id.home ? h('button', { class: 'small', text: 'Open lists file', onclick: function () { listsInput.click(); } }) : null]));
    var listsInput = h('input', { type: 'file', hidden: true });
    listsInput.onchange = function () { var f = listsInput.files[0]; listsInput.value = ''; if (f) openListsFile(f); };
    v.appendChild(listsInput);
    if (id && id.lists) v.appendChild(h('p', { class: 'muted small-text', text: 'Lists from ' + niceDate(id.lists.version) + ': ' + plural(id.lists.names.length, 'name') + ', ' +
      plural(id.lists.places.length, 'place') + ', ' + plural(id.lists.events.length, 'event') + ', ' + plural(id.lists.categories.length, 'category', 'categories') + '.' }));
    if (id && id.home) {
      v.appendChild(h('div', { class: 'label', text: 'Multi-pairing' }));
      v.appendChild(h('div', { class: 'card' + (multiOk(id) ? ' good' : ' soft') + ' small-text', text: multiText(id) }));
    }

    // presets
    v.appendChild(h('div', { class: 'label', text: 'Package sizes' }));
    s.presets.forEach(function (p) {
      v.appendChild(h('div', { class: 'preset' }, [
        h('input', { type: 'radio', name: 'defp', checked: s.defaultPreset === p.id, style: 'width:24px;height:24px', 'aria-label': 'Default',
          onchange: async function () { s.defaultPreset = p.id; await kvSet('settings', s); toast(p.name + ' is now the default.'); } }),
        h('div', { class: 'grow' }, [h('b', { text: p.name }), h('div', { class: 'muted small-text', text: 'Up to ' + p.mb + ' MB a package · pictures ' +
          (SIZES.filter(function (z) { return z.px === p.px; })[0] || SIZES[0]).name })]),
        h('button', { class: 'small', text: 'Edit', onclick: function () { editPreset(s, p); } })]));
    });
    v.appendChild(h('p', { class: 'muted small-text', text: 'The round button marks the default. Videos are always sent as they are.' }));
    v.appendChild(h('button', { class: 'small', text: '+ Add a size', onclick: function () { editPreset(s, null); } }));

    // where cloud packages go (a reminder: the iPhone lets you choose the folder, the app cannot)
    v.appendChild(h('div', { class: 'label', text: 'Cloud folder for packages' }));
    var cf = h('input', { type: 'text', value: s.cloudFolder === undefined ? 'My Drive › IDA Exchange › Incoming' : s.cloudFolder,
      placeholder: 'For example: My Drive › IDA Exchange › Incoming' });
    cf.addEventListener('change', async function () { s.cloudFolder = cf.value.trim(); await kvSet('settings', s); });
    v.appendChild(cf);
    v.appendChild(h('p', { class: 'muted small-text', text: 'The folder IDA watches in Google Drive (its Exchange Incoming folder). The Send screen shows it as a reminder; the iPhone asks you to pick it when you choose Save to Files. Leave it blank to hide the reminder.' }));

    // auto clear
    v.appendChild(h('div', { class: 'label', text: 'Clear sent gatherings' }));
    var ac = h('select', {}, [[0, 'Only when I clear them'], [7, '7 days after sending'], [30, '30 days after sending'], [90, '90 days after sending']].map(function (o) {
      var e = h('option', { value: o[0], text: o[1] }); if (s.autoClearDays === o[0]) e.selected = true; return e;
    }));
    ac.onchange = async function () { s.autoClearDays = parseInt(ac.value, 10); await kvSet('settings', s); };
    v.appendChild(ac);

    // storage
    v.appendChild(h('div', { class: 'label', text: 'Storage' }));
    var st = h('div', { class: 'muted small-text', text: '...' });
    v.appendChild(st);
    if (navigator.storage && navigator.storage.estimate) {
      Promise.all([navigator.storage.estimate(), navigator.storage.persisted ? navigator.storage.persisted() : Promise.resolve(false)]).then(function (r) {
        st.textContent = 'This app is using ' + mb(r[0].usage || 0) + '. ' + (r[1] ? 'Kept safe by the browser.' :
          'The browser may clear it if the phone runs short of space' + (/iPhone|iPad/.test(navigator.userAgent) ? ', unless the app is on the Home Screen.' : '.'));
      });
    } else st.textContent = 'Not shown on this browser.';

    v.appendChild(h('div', { class: 'label', text: 'About' }));
    v.appendChild(h('div', { class: 'muted small-text', text: 'IDA Companion (phone app for IDA) ' + APP_VERSION }));
    if (id) v.appendChild(h('p', {}, h('button', { class: 'small', style: 'border-color:var(--red);color:var(--red)', text: 'Forget this phone', onclick: forgetPhone })));
    setBottom([h('button', { class: 'btn', text: 'Help', onclick: function () { go('#/help'); } })]);
  }
  async function editPreset(s, p) {
    var res = await modal(function (sh, done) {
      var name = h('input', { type: 'text', maxlength: 14, value: p ? p.name : '' });
      var size = h('input', { type: 'number', min: 5, max: 250, step: 1, value: p ? p.mb : 25 });
      var px = h('select', {}, SIZES.map(function (z) { var o = h('option', { value: z.px, text: z.name }); if (p && p.px === z.px) o.selected = true; else if (!p && z.px === 1600) o.selected = true; return o; }));
      sh.appendChild(h('h2', { text: p ? 'Edit ' + p.name : 'New package size' }));
      sh.appendChild(h('div', { class: 'label', text: 'Name' })); sh.appendChild(name);
      sh.appendChild(h('div', { class: 'label', text: 'Largest package (5 to 250 MB)' })); sh.appendChild(size);
      sh.appendChild(h('div', { class: 'label', text: 'Picture size' })); sh.appendChild(px);
      var btns = [h('button', { class: 'btn', text: 'Cancel', onclick: function () { done(null); } })];
      if (p && !p.builtIn) btns.push(h('button', { class: 'btn danger', text: 'Delete', onclick: function () { done('DELETE'); } }));
      btns.push(h('button', { class: 'btn primary', text: 'Save', onclick: function () {
        var n = name.value.trim(), m = parseFloat(size.value);
        if (!n) { toast('Give it a name.'); return; }
        if (!(m >= 5 && m <= 250)) { toast('The size must be from 5 to 250 MB.'); return; }
        done({ name: n, mb: Math.round(m), px: parseInt(px.value, 10) });
      } }));
      sh.appendChild(h('div', { class: 'btns' }, btns));
    });
    if (!res) return;
    if (res === 'DELETE') {
      s.presets = s.presets.filter(function (x) { return x.id !== p.id; });
      if (s.defaultPreset === p.id) s.defaultPreset = s.presets[0].id;
    } else if (p) { p.name = res.name; p.mb = res.mb; p.px = res.px; }
    else s.presets.push({ id: 'p' + Date.now(), name: res.name, mb: res.mb, px: res.px });
    await kvSet('settings', s); route();
  }
  async function openListsFile(f) {
    try {
      var id = await identity();
      var r = await IDAPhone.openLists(new Uint8Array(await f.arrayBuffer()), id);
      var doc = new DOMParser().parseFromString(r.xml, 'application/xml'), root = doc.documentElement;
      var all = function (tag, fn) { return Array.prototype.map.call(doc.getElementsByTagName(tag), fn); };
      var at = function (n, k) { return n.getAttribute(k) || ''; };
      id.lists = {
        version: at(root, 'created') || new Date().toISOString(),
        names: all('N', function (n) { return { gid: at(n, 'gid'), first: at(n, 'first'), middle: at(n, 'middle'), last: at(n, 'last'), maiden: at(n, 'maiden'),
          suffix: at(n, 'suffix'), sex: at(n, 'sex'), born: at(n, 'born'), died: at(n, 'died') }; }),
        places: all('P', function (n) { return { gid: at(n, 'gid'), name: at(n, 'name') }; }),
        categories: all('C', function (n) { return { gid: at(n, 'gid'), name: at(n, 'name') }; }),
        events: all('E', function (n) { return { gid: at(n, 'gid'), title: at(n, 'title') }; })
      };
      id.listsVersion = id.lists.version;
      var hadMulti = !!id.multipair;
      if (r.multipair) id.multipair = r.multipair; else delete id.multipair;
      await kvSet('identity', id);
      // People and places made on the phone that IDA now has come from the lists from now on.
      var m = await mine(), inN = {}, inP = {};
      id.lists.names.forEach(function (n) { inN[U(n.gid)] = 1; }); id.lists.places.forEach(function (p) { inP[U(p.gid)] = 1; });
      m.names = m.names.filter(function (n) { return !inN[U(n.gid)]; }); m.places = m.places.filter(function (p) { return !inP[U(p.gid)]; });
      var inE = {}; id.lists.events.forEach(function (e) { inE[U(e.gid)] = 1; }); m.events = m.events.filter(function (e) { return !inE[U(e.gid)]; });
      await saveMine(m);
      toast('Lists opened: ' + plural(id.lists.names.length, 'name') + ', ' + plural(id.lists.places.length, 'place') + '.' +
        (r.multipair ? ' Multi-pairing unlocked until ' + niceDate(r.multipair.expires) + '.' : (hadMulti ? ' Multi-pairing is no longer unlocked on this phone.' : '')), null, null, r.multipair || hadMulti ? 9000 : undefined);
      route();
    } catch (e) { toast('That lists file could not be opened: ' + errText(e), null, null, 9000); }
  }
  async function forgetPhone() {
    if (!(await ask('Forget this phone?', 'Its keys and pairings are deleted, and every IDA must pair it again. Gatherings are kept.', 'Forget', true))) return;
    await kvSet('identity', null);
    go('#/');
  }

  /* ---------- Help ---------- */
  function screenHelp() {
    setTop(back('#/'), 'Help', null);
    var v = $('view'); v.className = 'help';
    v.appendChild(h('p', { text: 'IDA Companion is the phone app for IDA. You gather pictures and videos on the phone, document them (who, where, when, the story), and send them to your IDA, which files them for you. Tap a topic to open it.' }));
    /* Each topic: [title, what it is, [steps], tip]. */
    var topics = [
      ['Getting started: put the app on the Home Screen',
        'The app lives at a web address. Adding it to the Home Screen makes it work like an ordinary app and keeps everything you gather safe on the phone.',
        ['Open toolchestsoftware.github.io/IDA-Phone in Safari (or Chrome).',
         'Tap Share (the square with the arrow), then Add to Home Screen, then Add.',
         'From now on, always open the app from its Home Screen icon.'],
        'Do not delete the Home Screen icon: on an iPhone that also deletes the app\'s pairing and gatherings.'],
      ['Pair the phone with your IDA (once)',
        'Pairing lets the phone lock packages so only your IDA can open them.',
        ['On the computer, in IDA: Exchange Center, Paired Phones, Pair a Phone. A QR code appears.',
         'On the phone: Settings, Pair with an IDA. Point the camera at the QR code (or use Paste code). Allow the camera the first time.',
         'Name the phone (for example "Dennis iPhone") and tap Pair.',
         'Share the small pairing package to the computer (Drive or email). In IDA: Import, From my phone; when it says no send is waiting, choose Yes to look elsewhere and pick the pairing package. IDA says Phone paired.'],
        'The QR code works for 15 minutes; if it runs out, choose Pair a Phone again.'],
      ['Pair from far away (an invitation)',
        'A relative far away can pair their phone with your IDA without bringing it to your computer.',
        ['In IDA: Exchange Center, Paired Phones, Pair a Phone, and answer No to "Is the phone here with you?". IDA opens an email with the invitation; add their address and send it.',
         'On their phone, in that email: press and hold on the pairing text (from { to }), select all of it, and Copy.',
         'In the app: Settings, Pair with an IDA, Paste code, Use it. Name the phone and tap Pair.',
         'They email the small pairing file back. In IDA: Import, From my phone, Yes to look elsewhere, and pick it. IDA says Phone paired.'],
        'An invitation works for 7 days. A phone pairs with one IDA, its Primary IDA. Pairing with other IDAs as well needs a multi-pairing licence (see Multi-pairing: sending to other family members\' IDAs).'],
      ['Primary IDA, Primary Phone and Secondary Phones',
        'The first IDA this phone pairs with is its Primary IDA, and the phone is that IDA\'s Primary Phone. In any other IDA it pairs with, the phone is a Secondary Phone.',
        ['Lists: IDA sends its lists file (names, places, events and categories) ONLY to its Primary Phone. A Secondary Phone never gets lists from that IDA, so this phone only ever has the lists of its Primary IDA.',
         'Categories: only a Primary Phone\'s categories are used. Pictures a Secondary Phone sends get category 1, Undocumented.',
         'Pictures: a Secondary Phone can still send pictures and videos; that IDA matches the people and places in its own import review.',
         'Settings, Paired IDAs, shows which IDA is your Primary IDA. When you pair with another IDA you can tick Make this my Primary IDA; the lists from the old one are then dropped.',
         'A phone can only be a Secondary Phone somewhere if it holds a multi-pairing licence from its Primary IDA (see Multi-pairing).'],
        'Example: on your own phone your IDA is the Primary IDA. With a multi-pairing licence your phone pairs with a relative\'s IDA too; there it is a Secondary Phone, so it sends pictures but gets no lists from them.'],
      ['Multi-pairing: sending to other family members\' IDAs',
        'Without a licence this phone pairs with one IDA, its Primary IDA. A multi-pairing licence lets it also pair with, and send pictures to, other family members\' IDAs. The licence belongs to your Primary IDA, which gives it to its own phones.',
        ['Your Primary IDA buys licences: Main Menu, Register, Save registration request, sent to IDA support with the order. The activation file that comes back says how many phones it may unlock.',
         'In your Primary IDA: Exchange Center, Paired Phones, click Kind on this phone\'s row and answer Yes. Kind reads Primary - Multi.',
         'Still in Paired Phones: Send lists. The lists file carries this phone\'s unlock. Open it here (Settings, Open lists file); the app says Multi-pairing unlocked until a date a year away.',
         'Now pair with the relative\'s IDA (Settings, Pair with an IDA). There this phone is a Secondary Phone.'],
        'The unlock lasts a year and is renewed every time you open new lists from your Primary IDA. If the licence is taken back, the next lists file removes the unlock, and other IDAs stop accepting packages from this phone (they say Phone License Mismatch). Settings, Multi-pairing, shows where this phone stands.'],
      ['Moving your Primary IDA to another IDA',
        'For example: this phone was paired with a relative\'s IDA as its Primary Phone, and now you have your own IDA.',
        ['In your new IDA: Exchange Center, Paired Phones, Pair a Phone. In the app: Settings, Pair with an IDA, scan the code.',
         'Tick Make this my Primary IDA and tap Pair. Without a multi-pairing licence the app asks first: the phone then moves to the new IDA and stops sending to the old one.',
         'Import the pairing package in the new IDA. Then Send lists from the new IDA and open them here. The old IDA\'s lists (and any unlock it gave) are removed from the phone.'],
        'The old IDA learns the change from the next package the phone sends it, and from then on treats it as a Secondary Phone (which needs a multi-pairing licence from the new IDA).'],
      ['Get your names, places, events and categories (lists file)',
        'The lists let you pick people, places, events and categories from IDA instead of typing them. ONLY a Primary Phone can receive lists. A phone that is already the Primary Phone of another IDA can still pair with this IDA, but only as a Secondary Phone, and this IDA will not send it lists. So the lists always come from this phone\'s Primary IDA.',
        ['In your Primary IDA: Exchange Center, Paired Phones, choose the phone (Kind: Primary Phone), Send lists. IDA makes a lists file. For a Secondary Phone, IDA says it sends no lists.',
         'Get the file to the phone (Drive or email) and save it in Files.',
         'On the phone: Settings, Open lists file, and pick it. The app says how many names and places it read.'],
        'When IDA says "Lists out of date" (on Paired Phones or the Import screen), send lists again. People, places and events you add on the phone can be used straight away; the next lists file carries them too.'],
      ['Gather pictures and videos',
        'A gathering is a group of pictures and videos you send together, for example one birthday.',
        ['On the home screen tap + New gathering. Your Photos open.',
         'Tick as many pictures and videos as you like, then Add.',
         'Add more later with + Add. A picture already in the gathering is skipped.',
         'Tap the gathering\'s name at the top to rename it.'],
        'The ✕ on a picture removes it from the gathering only, never from Photos. Only MP4 and MOV videos can go to IDA; set the iPhone camera to Most Compatible (Settings, Camera, Formats).'],
      ['Take a picture with GPS',
        'Pictures taken inside the app keep the date and the place they were taken.',
        ['Tap 📷 Take picture with GPS (on the home screen, or inside a gathering).',
         'Take the picture and tap Use Photo.',
         'The first time, allow the app to use your location.'],
        'The camera choice inside + Add loses the date and place (iPhone removes them); the app then asks whether you just took it.'],
      ['Document a picture',
        'Each picture can have a title, date, place, categories, people, events, a written story and recordings.',
        ['Open the gathering and tap the picture.',
         'Type a Title. Fill in the Date (year, month, day; any part can be left blank).',
         'Place: Choose a place, search, and tap it (or New place).',
         'Categories: + Add categories, tick each one that fits, then Add.',
         'People: + Add people, search (for example Smith), tick everyone in the picture, then Add. New person adds someone not in the lists.',
         'Story: type it, or tap the microphone on the keyboard and speak.',
         'Tap Next ▶ for the next picture, or Done.'],
        'A green ✎ on a picture in the gathering means it has been documented. Every list remembers your last search.'],
      ['Belongs to, and face frames',
        'For each person on a picture you can say they own it (but are not in it), or mark where their face is.',
        ['On the picture\'s page, tap the person\'s name.',
         'Belongs to: choose Belongs to (owns or took it, not in the picture). The name turns yellow.',
         'Face: choose Mark face in the picture. Tap the middle of their face, use + Bigger or − Smaller (or drag the box) until it fits, then Save.',
         'To change or remove a face, tap the name again: Change face frame, then Save or No frame.'],
        '⬚ after a name means the face is marked. Videos and "belongs to" people have no face frames.'],
      ['Make a gathering an event',
        'An event (a wedding, a trip, a birthday) groups pictures in IDA. Every picture and video in the gathering is filed under the event you choose.',
        ['In the gathering, tap 📅 Event at the top.',
         'Choose From the lists and pick the event, or New event.',
         'For a new event, give it a Title, Date, Place and Story (and a recording if you like).',
         'Tap Done.'],
        'A new event\'s date and place fill in any picture left blank; a picture with its own date or place keeps it. A new event made here can be picked in later gatherings once this one is sent.'],
      ['Put one picture in another event too',
        'A picture can belong to more than one event, for example the best photo of a birthday also goes in Family Photos.',
        ['Open the picture\'s page and find Events. The gathering\'s event shows in green.',
         'Tap + Add to other events, tick the events, then Add.',
         'Remove one with its ✕.'],
        'Only the gathering\'s event fills in dates and places.'],
      ['Record the story aloud',
        'Keep someone\'s own voice telling the story of a picture or a new event.',
        ['On the picture\'s page (or a new event\'s page), under Recordings, tap 🎙 Record the story.',
         'Tap Start, tell the story, then tap Stop (up to 10 minutes). Allow the microphone the first time.',
         'Tap Speakers to choose who is talking (more than one is fine).',
         'Tap ▶ Play to listen; ✕ deletes it.'],
        'A minute of talking is about 2.6 MB.'],
      ['Send to IDA',
        'Sending makes locked packages only your IDA can open. Email suits small sends; Cloud (Google Drive) suits big ones.',
        ['In the gathering tap Send ›.',
         'Choose the IDA and the size: Email (smaller pictures, 15 MB packages) or Cloud (full size, 250 MB packages). Tap Make packages.',
         'Google Drive: tap Share (or Share all packages at once), then the Drive icon, then Upload. The packages go to My Drive.',
         'Email: tap Share, then Mail, and send it to yourself. On the computer, save the attachment.',
         'When every package is shared, the gathering shows Sent.'],
        'The first time IDA looks for Drive packages, open one from G:\\My Drive (Import, From my phone, Yes to look elsewhere); after that IDA looks there by itself.'],
      ['Import on the computer (IDA)',
        'IDA brings in the whole send at once.',
        ['In IDA: main menu, Import, From my phone. The top line says what is waiting.',
         'IDA finds the packages in Downloads, Exchange Incoming or the folder it last used (for example G:\\My Drive), and offers each complete send.',
         'If asked, review names and places: the candidate you click turns yellow; Use selected takes it.',
         'IDA finishes with a summary. The package files are moved to Exchange Incoming.'],
        'Open any one package of a send and IDA opens the rest of the set from the same folder.'],
      ['Dates, duplicates and other checks',
        'The app and IDA catch the usual slips.',
        ['No date: a picture with no date of its own shows No date. If you just took it, answer Yes when asked; otherwise IDA gives it the import date, marks it Needs Date and notes it in the story (find these in Date Sequencing).',
         'Already sent: picking a picture that went to IDA before asks Skip or Add anyway.',
         'Duplicate in IDA: a picture IDA already has is imported but marked Needs Duplicate Review (Date Sequencing, Review: Possible duplicates).',
         'HEVC videos: a video marked "IDA can\'t play" is in the iPhone\'s High Efficiency format; set the camera to Most Compatible for new ones.'],
        ''],
      ['Updating the app, and if something looks wrong',
        'New versions arrive by themselves when the app is reopened.',
        ['Close the app fully (swipe up and pause, then swipe it away) and open it again. Sometimes it takes two tries.',
         'Settings shows the version at the bottom.',
         'A picture that shows a question mark can no longer be read: remove it with ✕ and add it again from Photos.',
         'Camera, microphone or location refused? iPhone Settings, Safari (or Chrome), and allow them.'],
        'Everything you gather stays in the app on this phone until you clear it. Sent gatherings can be cleared by hand, or automatically (Settings, Clear sent gatherings).']
    ];
    topics.forEach(function (t) {
      var d = h('details', { class: 'topic' }, [h('summary', { text: t[0] }), h('p', { text: t[1] })]);
      if (t[2] && t[2].length) d.appendChild(h('ol', {}, t[2].map(function (st) { return h('li', { text: st }); })));
      if (t[3]) d.appendChild(h('p', { class: 'tip', text: t[3] }));
      v.appendChild(d);
    });
    setBottom([]);
    cleanup = function () { v.className = ''; };
  }

  /* ================= start ================= */
  async function housekeeping() {
    /* Once: gatherings sent before the sent list existed go into it. */
    if (!(await kvGet('sentListFilled'))) {
      var old = await getAll('gatherings');
      for (var i = 0; i < old.length; i++) {
        var og = old[i];
        if (!og.sent) continue;
        for (var j = 0; j < (og.shas || []).length; j++) await put('sent', { sha: og.shas[j], when: og.sent.when, idaId: og.sent.idaId, idaName: og.sent.idaName });
      }
      await kvSet('sentListFilled', true);
    }
    var s = await settings(), gs = await getAll('gatherings'), now = Date.now();
    for (var i = 0; i < gs.length; i++) {
      var g = gs[i];
      if (s.autoClearDays && g.sent && now - new Date(g.sent.when).getTime() > s.autoClearDays * 86400000) { await deleteGathering(g.id); continue; }
    }
    // items left behind by a removal that was not undone before the app closed
    var keep = {};
    (await getAll('gatherings')).forEach(function (g) { g.items.forEach(function (x) { keep[x] = 1; }); });
    var its = await req((await store('items')).getAllKeys());
    for (i = 0; i < its.length; i++) if (!keep[its[i]] && !pendingRemovals[its[i]]) await delItem(its[i]);
  }

  window.addEventListener('hashchange', route);
  if (!(window.crypto && crypto.subtle)) {
    $('view').appendChild(h('div', { class: 'card warn', text: 'This browser cannot do the encryption IDA needs here. Open the app from its https address, in Safari, Chrome or Edge.' }));
  } else if (!window.indexedDB) {
    $('view').appendChild(h('div', { class: 'card warn', text: 'This browser will not let the app keep anything. Turn off private browsing and open it again.' }));
  } else {
    housekeeping().catch(function () {}).then(route);
  }
  if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
    navigator.serviceWorker.register('sw.js').catch(function () {});
  }
})();
