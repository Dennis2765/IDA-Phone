/* IDA phone core (test phone and future phone app).
   Builds phone packages in IDA's IDAENC01 layout and opens IDA lists files.
   Uses only Web Crypto plus JSZip (global JSZip). Dec 6 2026.
   Dec 7: phone app additions (non-extractable keys, buildSetLazy). Package format unchanged.
   Dec 10: multi-pairing. A lists file may carry this phone's unlock (multipair.* files, signed by
   its Primary IDA). Every package says licence="multi" or "single" and, when multi, carries the
   unlock files so the receiving IDA can check them. */
var IDAPhone = (function () {
  'use strict';
  var subtle = (typeof crypto !== 'undefined' && crypto.subtle) ? crypto.subtle : null;
  var enc = new TextEncoder();
  var dec = new TextDecoder('utf-8');

  function need() { if (!subtle) throw new Error('This browser has no Web Crypto here. Open the page in Edge or Chrome.'); }
  function bytesToB64(bytes) {
    var s = '', chunk = 0x8000;
    for (var i = 0; i < bytes.length; i += chunk) s += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
    return btoa(s);
  }
  function b64ToBytes(b64) {
    var s = atob(b64.replace(/\s+/g, '')), out = new Uint8Array(s.length);
    for (var i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
    return out;
  }
  function b64urlToB64(u) { var s = u.replace(/-/g, '+').replace(/_/g, '/'); while (s.length % 4) s += '='; return s; }
  function b64ToB64url(b) { return b.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); }
  function hex(bytes) { var h = ''; for (var i = 0; i < bytes.length; i++) h += (bytes[i] < 16 ? '0' : '') + bytes[i].toString(16); return h.toUpperCase(); }
  async function sha256Hex(bytes) { need(); return hex(new Uint8Array(await subtle.digest('SHA-256', bytes))); }
  function randomBytes(n) { var b = new Uint8Array(n); crypto.getRandomValues(b); return b; }
  function newGuid() {
    if (crypto.randomUUID) return crypto.randomUUID().toUpperCase();
    var b = randomBytes(16); b[6] = (b[6] & 0x0f) | 0x40; b[8] = (b[8] & 0x3f) | 0x80;
    var h = hex(b); return h.substr(0, 8) + '-' + h.substr(8, 4) + '-' + h.substr(12, 4) + '-' + h.substr(16, 4) + '-' + h.substr(20);
  }
  function concat(parts) {
    var len = 0, i; for (i = 0; i < parts.length; i++) len += parts[i].length;
    var out = new Uint8Array(len), off = 0;
    for (i = 0; i < parts.length; i++) { out.set(parts[i], off); off += parts[i].length; }
    return out;
  }
  function xmlEsc(s) {
    return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }
  function utcNow() { return new Date().toISOString().replace(/\.\d{3}Z$/, 'Z'); }

  /* .NET RSAKeyValue XML, exactly as IDA writes it, and its fingerprint. */
  function rsaXmlFromJwk(jwk) {
    return '<RSAKeyValue><Modulus>' + b64urlToB64(jwk.n) + '</Modulus><Exponent>' + b64urlToB64(jwk.e) + '</Exponent></RSAKeyValue>';
  }
  async function fingerprintOfXml(xml) { return sha256Hex(enc.encode(xml)); }

  /* The pairing QR text IDA shows: {"t":"IDA-PAIR-1","id","n","m","e","c","x"} */
  async function readPairing(text) {
    var p;
    /* The text may come from an emailed invitation: take what is between the first { and the last },
       and drop line breaks the email may have added. */
    var t = String(text), a = t.indexOf('{'), z = t.lastIndexOf('}');
    if (a >= 0 && z > a) t = t.slice(a, z + 1);
    t = t.replace(/[\r\n]+/g, '').replace(/[\u201c\u201d]/g, '"');
    try { p = JSON.parse(t.trim()); } catch (e) { throw new Error('That is not IDA pairing text. Copy everything from { to }.'); }
    if (!p || p.t !== 'IDA-PAIR-1' || !p.id || !p.m || !p.e) throw new Error('That is not IDA pairing text.');
    var jwk = { kty: 'RSA', n: b64ToB64url(p.m), e: b64ToB64url(p.e), ext: true };
    var xml = '<RSAKeyValue><Modulus>' + p.m + '</Modulus><Exponent>' + p.e + '</Exponent></RSAKeyValue>';
    return {
      appSourceId: String(p.id).toUpperCase(), name: p.n || 'IDA', code: (p.c || '').toUpperCase(),
      expires: p.x || '', jwk: jwk, xml: xml, fingerprint: await fingerprintOfXml(xml)
    };
  }

  /* A phone identity: a phone ID plus a receiving key (RSA-OAEP) and a signing key (RSA-PSS).
     The test page keeps them as JWK; the real app keeps them non-extractable. */
  async function newIdentity(phoneName, secure) {
    need();
    var algo = { modulusLength: 3072, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' };
    if (secure) {
      /* Phone app: private keys can never be read out of the browser; they are kept as CryptoKey objects. */
      var r = await subtle.generateKey(Object.assign({ name: 'RSA-OAEP' }, algo), false, ['encrypt', 'decrypt']);
      var g = await subtle.generateKey(Object.assign({ name: 'RSA-PSS' }, algo), false, ['sign', 'verify']);
      return {
        phoneId: newGuid(), phoneName: phoneName || 'Phone', created: utcNow(),
        recvKey: r.privateKey, recvPublic: await subtle.exportKey('jwk', r.publicKey),
        signKey: g.privateKey, signPublic: await subtle.exportKey('jwk', g.publicKey),
        home: null
      };
    }
    var recv = await subtle.generateKey(Object.assign({ name: 'RSA-OAEP' }, algo), true, ['encrypt', 'decrypt']);
    var sign = await subtle.generateKey(Object.assign({ name: 'RSA-PSS' }, algo), true, ['sign', 'verify']);
    return {
      phoneId: newGuid(), phoneName: phoneName || 'Test phone', created: utcNow(),
      recvPrivate: await subtle.exportKey('jwk', recv.privateKey), recvPublic: await subtle.exportKey('jwk', recv.publicKey),
      signPrivate: await subtle.exportKey('jwk', sign.privateKey), signPublic: await subtle.exportKey('jwk', sign.publicKey),
      home: null
    };
  }

  async function phoneCard(identity) {
    var recvXml = rsaXmlFromJwk(identity.recvPublic), signXml = rsaXmlFromJwk(identity.signPublic);
    var card = {
      Schema: 'IDA-RECIPIENT-CARD-1',
      AppSourceID: identity.phoneId,
      DisplayName: identity.phoneName,
      KeyAlgorithm: 'RSA-3072-OAEP-SHA256',
      PublicKey: bytesToB64(enc.encode(recvXml)),
      KeyFingerprint: await fingerprintOfXml(recvXml),
      CreatedUtc: identity.created,
      SigningAlgorithm: 'RSA-3072-PSS-SHA256',
      SigningPublicKey: bytesToB64(enc.encode(signXml)),
      SigningKeyFingerprint: await fingerprintOfXml(signXml),
      HomeAppSourceID: identity.home ? identity.home.appSourceId : ''
    };
    return JSON.stringify(card, null, 2);
  }

  /* IDAENC01: magic, Int32 LE header length, JSON header, AES-256-CBC(zip), HMAC-SHA256 tag. */
  async function encryptForIda(zipBytes, ida, exporterId, bundleId) {
    need();
    var keyMaterial = randomBytes(64), iv = randomBytes(16);
    var aesKey = await subtle.importKey('raw', keyMaterial.slice(0, 32), { name: 'AES-CBC' }, false, ['encrypt']);
    var hmacKey = await subtle.importKey('raw', keyMaterial.slice(32), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
    var oaep = await subtle.importKey('jwk', ida.jwk, { name: 'RSA-OAEP', hash: 'SHA-256' }, false, ['encrypt']);
    var cipher = new Uint8Array(await subtle.encrypt({ name: 'AES-CBC', iv: iv }, aesKey, zipBytes));
    var wrapped = new Uint8Array(await subtle.encrypt({ name: 'RSA-OAEP' }, oaep, keyMaterial));
    var header = {
      Schema: 'IDA-ENCRYPTED-PACKAGE-1',
      RecipientAppSourceID: ida.appSourceId,
      RecipientKeyFingerprint: ida.fingerprint,
      ExporterAppSourceID: exporterId,
      BundleID: bundleId,
      CreatedUtc: new Date().toISOString(),
      KeyAlgorithm: 'RSA-3072-OAEP-SHA256',
      ContentAlgorithm: 'AES-256-CBC',
      AuthenticationAlgorithm: 'HMAC-SHA256',
      WrappedKeyMaterial: bytesToB64(wrapped),
      IV: bytesToB64(iv),
      PlainZipSHA256: await sha256Hex(zipBytes),
      CipherLength: cipher.length
    };
    var headerBytes = enc.encode(JSON.stringify(header));
    var len = new Uint8Array(4); new DataView(len.buffer).setInt32(0, headerBytes.length, true);
    var body = concat([enc.encode('IDAENC01'), len, headerBytes, cipher]);
    var tag = new Uint8Array(await subtle.sign('HMAC', hmacKey, body));
    keyMaterial.fill(0);
    return concat([body, tag]);
  }

  async function decryptFromIda(fileBytes, identity) {
    need();
    var magic = dec.decode(fileBytes.subarray(0, 8));
    if (magic !== 'IDAENC01') throw new Error('This is not an IDA encrypted file.');
    var headerLen = new DataView(fileBytes.buffer, fileBytes.byteOffset + 8, 4).getInt32(0, true);
    if (headerLen <= 0 || headerLen > 1048576) throw new Error('The file header is damaged.');
    var header = JSON.parse(dec.decode(fileBytes.subarray(12, 12 + headerLen)));
    if (header.Schema !== 'IDA-ENCRYPTED-PACKAGE-1') throw new Error('Unknown file format.');
    if (String(header.RecipientAppSourceID).toUpperCase() !== identity.phoneId) throw new Error('This file was made for a different phone.');
    var bodyLen = fileBytes.length - 32;
    var recvKey = identity.recvKey || await subtle.importKey('jwk', identity.recvPrivate, { name: 'RSA-OAEP', hash: 'SHA-256' }, false, ['decrypt']);
    var keyMaterial;
    try { keyMaterial = new Uint8Array(await subtle.decrypt({ name: 'RSA-OAEP' }, recvKey, b64ToBytes(header.WrappedKeyMaterial))); }
    catch (e) { throw new Error('This phone\'s key cannot open the file. It was made for another phone or older keys.'); }
    if (keyMaterial.length !== 64) throw new Error('The file key is damaged.');
    var hmacKey = await subtle.importKey('raw', keyMaterial.slice(32), { name: 'HMAC', hash: 'SHA-256' }, false, ['verify']);
    var ok = await subtle.verify('HMAC', hmacKey, fileBytes.subarray(bodyLen), fileBytes.subarray(0, bodyLen));
    if (!ok) throw new Error('The file is damaged or was changed.');
    var aesKey = await subtle.importKey('raw', keyMaterial.slice(0, 32), { name: 'AES-CBC' }, false, ['decrypt']);
    var zip = new Uint8Array(await subtle.decrypt({ name: 'AES-CBC', iv: b64ToBytes(header.IV) }, aesKey, fileBytes.subarray(12 + headerLen, bodyLen)));
    keyMaterial.fill(0);
    if ((await sha256Hex(zip)) !== String(header.PlainZipSHA256).toUpperCase()) throw new Error('The file contents do not match their fingerprint.');
    return { header: header, zip: zip };
  }

  /* package.xml for a package. opts: kind ('pairing'|'content'), pairingCode, setId, part, of, bodyXml, files [{path, bytes}] */
  async function packageXml(identity, ida, packageId, opts, fileList) {
    var p = '<Package id="' + packageId + '" kind="' + opts.kind + '" created="' + utcNow() + '"' +
      '\n           recipient="' + ida.appSourceId + '"' +
      '\n           phone="' + identity.phoneId + '" phoneName="' + xmlEsc(identity.phoneName) + '"' +
      '\n           home="' + (identity.home ? identity.home.appSourceId : '') + '"' +
      ' licence="' + (identity.multipair ? 'multi' : 'single') + '"' +
      (identity.listsVersion ? ' listsVersion="' + xmlEsc(identity.listsVersion) + '"' : '') +
      '\n           set="' + opts.setId + '" part="' + opts.part + '" of="' + opts.of + '"' +
      (opts.pairingCode ? ' pairingCode="' + xmlEsc(opts.pairingCode) + '"' : '') + '/>';
    var files = '';
    for (var i = 0; i < fileList.length; i++) {
      var fl = fileList[i];
      files += '\n    <File path="' + xmlEsc(fl.path) + '" bytes="' + fl.bytes.length + '" sha256="' + (await sha256Hex(fl.bytes)) + '"' +
        (fl.file ? ' piece="' + fl.piece + '" pieces="' + fl.pieces + '" file="' + xmlEsc(fl.file) + '" fileBytes="' + fl.fileBytes + '" fileSha256="' + fl.fileSha256 + '"' : '') + '/>';
    }
    return '<?xml version="1.0" encoding="UTF-8"?>\n<IDAPhonePackage version="1">\n  ' + p + '\n' +
      (opts.bodyXml || '') + '\n  <Files>' + files + '\n  </Files>\n</IDAPhonePackage>\n';
  }

  async function buildPackage(identity, ida, opts) {
    need();
    var packageId = newGuid();
    var fileList = (opts.files || []).concat(multipairFiles(identity));
    var xmlBytes = enc.encode(await packageXml(identity, ida, packageId, opts, fileList));
    var signKey = identity.signKey || await subtle.importKey('jwk', identity.signPrivate, { name: 'RSA-PSS', hash: 'SHA-256' }, false, ['sign']);
    var sig = new Uint8Array(await subtle.sign({ name: 'RSA-PSS', saltLength: 32 }, signKey, xmlBytes));
    var zip = new JSZip();
    zip.file('package.xml', xmlBytes);
    zip.file('package.sig', bytesToB64(sig));
    zip.file('phone.card', await phoneCard(identity));
    for (var i = 0; i < fileList.length; i++) zip.file(fileList[i].path, fileList[i].bytes);
    var zipBytes = await zip.generateAsync({ type: 'uint8array', compression: 'STORE' });
    return { packageId: packageId, bytes: await encryptForIda(zipBytes, ida, identity.phoneId, packageId) };
  }

  /* One send as a numbered set ("1 of x"). opts: bodyXml (full description, carried by every package),
     files [{path, bytes}], maxBytes (default 250 MB). A file that would cross the limit is cut there and
     continues in the next package as path.part1, path.part2 ... with the whole file's size and SHA-256. */
  async function buildSet(identity, ida, opts) {
    var maxBytes = opts.maxBytes || 250 * 1024 * 1024;
    var files = opts.files || [];
    var groups = [[]], room = maxBytes, i, f, off, take, pieceList, n;
    for (i = 0; i < files.length; i++) {
      f = files[i];
      if (f.bytes.length <= room) { groups[groups.length - 1].push({ path: f.path, bytes: f.bytes }); room -= f.bytes.length; continue; }
      pieceList = []; off = 0;
      while (off < f.bytes.length) {
        if (room <= 0) { groups.push([]); room = maxBytes; }
        take = Math.min(room, f.bytes.length - off);
        pieceList.push({ bytes: f.bytes.subarray(off, off + take), group: groups.length - 1 });
        off += take; room -= take;
      }
      if (pieceList.length === 1) { groups[pieceList[0].group].push({ path: f.path, bytes: f.bytes }); continue; }
      var wholeSha = await sha256Hex(f.bytes);
      for (n = 0; n < pieceList.length; n++) {
        groups[pieceList[n].group].push({ path: f.path + '.part' + (n + 1), bytes: pieceList[n].bytes,
          piece: n + 1, pieces: pieceList.length, file: f.path, fileBytes: f.bytes.length, fileSha256: wholeSha });
      }
    }
    if (groups.length > 1 && groups[groups.length - 1].length === 0) groups.pop();
    var setId = newGuid(), out = [];
    for (i = 0; i < groups.length; i++) {
      out.push(await buildPackage(identity, ida, { kind: 'content', setId: setId, part: i + 1, of: groups.length,
        files: groups[i], bodyXml: opts.bodyXml }));
    }
    return { setId: setId, packages: out };
  }

  /* The description of a send (goes in every package of the set). send = {
       newNames [{gid, first, middle, last, maiden, suffix, born, died}], newPlaces [{gid, name}],
       newCategories [{gid, name}]  (Primary Phone only; IDA ignores them from Secondary Phones),
       known {names [same fields as newNames], places [{gid, name}], events [{gid, title}]}  (entries from the lists, with
             their details, so IDA can still match them if the global ID is unknown there),
       events [{gid, title, date {year, month, day}, placeGid, story, recordings [{gid, file, speaker}]}]  (new events),
       items [{gid, kind 'picture'|'video', file 'media/...', originalName, width, height (pixels as sent, upright), title, story,
               date {year, month, day}, placeGid, gps {lat, lon}, categories [gid] (or the older single categoryGid), events [gid] (or the older single eventGid; the first one's date and place fill blanks),
               people [gid, or {gid, belongs, frame {left, top, width, height} as fractions 0-1}],
               recordings [{gid, file 'recordings/...wav', speakers [gid] (or the older single speaker)}]}] }
     Names carry sex "M", "F" or "U" (required on new names). Dec 7: sex, width/height, belongs, Frame, Speaker added; sha = SHA-256 of the original
     file on the phone (same however the picture is resized), so IDA can spot a picture sent twice. */
  function sendBody(send) {
    var a = function (n, v) { return v === undefined || v === null || v === '' ? '' : ' ' + n + '="' + xmlEsc(v) + '"'; };
    var nameLine = function (n) { return '<Name' + a('gid', n.gid) + a('first', n.first) + a('middle', n.middle) + a('last', n.last) +
      a('maiden', n.maiden) + a('suffix', n.suffix) + a('sex', n.sex) + a('born', n.born) + a('died', n.died) + '/>'; };
    var fr = function (v) { return Math.max(0, Math.min(1, Number(v) || 0)).toFixed(4).replace(/\.?0+$/, '') || '0'; };
    var personLine = function (p, ind) {
      if (typeof p === 'string') p = { gid: p };
      var head = ind + '<Person' + a('gid', p.gid) + (p.belongs ? ' belongs="1"' : '');
      if (p.frame && !p.belongs) return head + '>\n' + ind + '  <Frame left="' + fr(p.frame.left) + '" top="' + fr(p.frame.top) +
        '" width="' + fr(p.frame.width) + '" height="' + fr(p.frame.height) + '"/>\n' + ind + '</Person>';
      return head + '/>';
    };
    var dateLine = function (d) { return d && d.year ? '<Date' + a('year', d.year) + a('month', d.month) + a('day', d.day) + '/>' : ''; };
    var recLines = function (list, ind) { return (list || []).map(function (r) {
      var sp = r.speakers || [];
      if (!sp.length) return ind + '<Recording' + a('gid', r.gid) + a('file', r.file) + a('speaker', r.speaker) + '/>';
      return ind + '<Recording' + a('gid', r.gid) + a('file', r.file) + '>\n' +
        sp.map(function (g) { return ind + '  <Speaker' + a('gid', g) + '/>'; }).join('\n') + '\n' + ind + '</Recording>';
    }).join('\n'); };
    var out = [], k = send.known || {};
    var nw = [].concat((send.newNames || []).map(nameLine), (send.newPlaces || []).map(function (p) { return '<Place' + a('gid', p.gid) + a('name', p.name) + '/>'; }),
      (send.newCategories || []).map(function (c) { return '<Category' + a('gid', c.gid) + a('name', c.name) + '/>'; }));
    if (nw.length) out.push('  <New>\n    ' + nw.join('\n    ') + '\n  </New>');
    var kn = [].concat((k.names || []).map(nameLine), (k.places || []).map(function (p) { return '<Place' + a('gid', p.gid) + a('name', p.name) + '/>'; }),
      (k.events || []).map(function (e) { return '<Event' + a('gid', e.gid) + a('title', e.title) + '/>'; }));
    if (kn.length) out.push('  <Known>\n    ' + kn.join('\n    ') + '\n  </Known>');
    (send.events || []).forEach(function (e) {
      out.push(['  <Event' + a('gid', e.gid) + a('title', e.title) + '>', dateLine(e.date) && '    ' + dateLine(e.date),
        e.placeGid && '    <Place' + a('gid', e.placeGid) + '/>', e.story && '    <Story>' + xmlEsc(e.story) + '</Story>',
        recLines(e.recordings, '    '), '  </Event>'].filter(Boolean).join('\n'));
    });
    (send.items || []).forEach(function (it) {
      out.push(['  <Item' + a('gid', it.gid) + a('kind', it.kind || 'picture') + a('file', it.file) + a('originalName', it.originalName) +
        a('width', it.width) + a('height', it.height) + a('sha', it.sha) + '>',
        it.title && '    <Title>' + xmlEsc(it.title) + '</Title>', it.story && '    <Story>' + xmlEsc(it.story) + '</Story>',
        dateLine(it.date) && '    ' + dateLine(it.date), it.placeGid && '    <Place' + a('gid', it.placeGid) + '/>',
        it.gps && '    <GPS' + a('lat', it.gps.lat) + a('lon', it.gps.lon) + '/>',
        (it.categories || (it.categoryGid ? [it.categoryGid] : [])).map(function (c) { return '    <Category' + a('gid', c) + '/>'; }).join('\n'), (it.events || (it.eventGid ? [it.eventGid] : [])).map(function (e) { return '    <Event' + a('gid', e) + '/>'; }).join('\n'),
        (it.people || []).map(function (p) { return personLine(p, '    '); }).join('\n'),
        recLines(it.recordings, '    '), '  </Item>'].filter(Boolean).join('\n'));
    });
    return out.join('\n');
  }

  /* Same set layout as buildSet, but files are read only when their package is made, so a big send
     never has to sit in memory at once. opts: bodyXml, maxBytes, files [{path, size, read(start, end) -> Promise<Uint8Array>}],
     onPackage(pkg, partNumber, of) -> Promise (store or hand on the package before the next is made). */
  function planSet(sizes, maxBytes) {
    var groups = [[]], room = maxBytes, i, off, take, pieces;
    for (i = 0; i < sizes.length; i++) {
      if (sizes[i] <= room) { groups[groups.length - 1].push({ file: i, start: 0, end: sizes[i] }); room -= sizes[i]; continue; }
      pieces = []; off = 0;
      while (off < sizes[i]) {
        if (room <= 0) { groups.push([]); room = maxBytes; }
        take = Math.min(room, sizes[i] - off);
        pieces.push({ file: i, start: off, end: off + take, group: groups.length - 1 });
        off += take; room -= take;
      }
      if (pieces.length === 1) { groups[pieces[0].group].push({ file: i, start: 0, end: sizes[i] }); continue; }
      for (var n = 0; n < pieces.length; n++) {
        groups[pieces[n].group].push({ file: i, start: pieces[n].start, end: pieces[n].end, piece: n + 1, pieces: pieces.length });
      }
    }
    if (groups.length > 1 && groups[groups.length - 1].length === 0) groups.pop();
    return groups;
  }
  async function buildSetLazy(identity, ida, opts) {
    var maxBytes = opts.maxBytes || 250 * 1024 * 1024, files = opts.files || [];
    var groups = planSet(files.map(function (f) { return f.size; }), maxBytes);
    var setId = newGuid(), wholeSha = {}, g, e, f, list, bytes;
    for (g = 0; g < groups.length; g++) {
      list = [];
      for (e = 0; e < groups[g].length; e++) {
        var en = groups[g][e]; f = files[en.file];
        bytes = await f.read(en.start, en.end);
        if (!en.piece) { list.push({ path: f.path, bytes: bytes }); continue; }
        if (!wholeSha[en.file]) wholeSha[en.file] = f.sha256 || await sha256Hex(await f.read(0, f.size));
        list.push({ path: f.path + '.part' + en.piece, bytes: bytes, piece: en.piece, pieces: en.pieces,
          file: f.path, fileBytes: f.size, fileSha256: wholeSha[en.file] });
      }
      var pk = await buildPackage(identity, ida, { kind: 'content', setId: setId, part: g + 1, of: groups.length, files: list, bodyXml: opts.bodyXml });
      list = null;
      if (opts.onPackage) await opts.onPackage(pk, g + 1, groups.length);
    }
    return { setId: setId, count: groups.length };
  }

  /* The multi-pairing unlock, exactly as the Primary IDA made it (empty when this phone has none).
     [key, name in the lists file, path in a phone package] */
  var MULTIPAIR_FILES = [['grant', 'multipair.grant.json', 'multipair/grant.json'], ['sig', 'multipair.grant.sig', 'multipair/grant.sig'],
                         ['card', 'multipair.ida.card', 'multipair/ida.card'], ['licence', 'multipair.licence', 'multipair/licence']];
  function multipairFiles(identity) {
    var m = identity && identity.multipair;
    if (!m) return [];
    return MULTIPAIR_FILES.map(function (f) { return { path: f[2], bytes: enc.encode(m[f[0]]) }; });
  }

  async function pairingPackage(identity, ida) {
    var setId = newGuid();
    return buildPackage(identity, ida, { kind: 'pairing', pairingCode: ida.code, setId: setId, part: 1, of: 1 });
  }

  /* Opens an IDA lists file: decrypt, check IDA's signature with the key from the QR code. */
  async function openLists(fileBytes, identity) {
    if (!identity.home) throw new Error('This phone has no Primary IDA yet. Scan the pairing code first.');
    var opened = await decryptFromIda(fileBytes, identity);
    if (String(opened.header.ExporterAppSourceID).toUpperCase() !== identity.home.appSourceId) throw new Error('This lists file was not made by this phone\'s Primary IDA. An IDA sends lists only to its Primary Phone.');
    var zip = await JSZip.loadAsync(opened.zip);
    if (!zip.file('lists.xml') || !zip.file('lists.sig')) throw new Error('The lists file is incomplete.');
    var xmlBytes = await zip.file('lists.xml').async('uint8array');
    var sig = b64ToBytes(await zip.file('lists.sig').async('string'));
    var pss = await subtle.importKey('jwk', identity.home.jwk, { name: 'RSA-PSS', hash: 'SHA-256' }, false, ['verify']);
    var ok = await subtle.verify({ name: 'RSA-PSS', saltLength: 32 }, pss, sig, xmlBytes);
    if (!ok) throw new Error('The lists file signature is wrong. It was not made by your IDA, or it was changed.');
    return { xml: dec.decode(xmlBytes), header: opened.header, multipair: await readUnlock(zip, identity, pss) };
  }

  /* The multi-pairing unlock in a lists file: null when there is none (the phone then drops any it has). */
  async function readUnlock(zip, identity, pss) {
    var m = {}, i, f, missing = 0;
    for (i = 0; i < MULTIPAIR_FILES.length; i++) {
      f = zip.file(MULTIPAIR_FILES[i][1]);
      if (!f) { missing++; continue; }
      m[MULTIPAIR_FILES[i][0]] = await f.async('string');
    }
    if (missing === MULTIPAIR_FILES.length) return null;
    if (missing) throw new Error('The multi-pairing unlock in this lists file is incomplete.');
    var grantBytes = enc.encode(m.grant);
    var ok = await subtle.verify({ name: 'RSA-PSS', saltLength: 32 }, pss, b64ToBytes(m.sig), grantBytes);
    if (!ok) throw new Error('The multi-pairing unlock is not signed by your Primary IDA.');
    var g = JSON.parse(m.grant);
    if (String(g.PhoneID).toUpperCase() !== String(identity.phoneId).toUpperCase()) throw new Error('This multi-pairing unlock was made for another phone.');
    if (String(g.IDA).toUpperCase() !== identity.home.appSourceId) throw new Error('This multi-pairing unlock was not made by this phone\'s Primary IDA.');
    m.expires = g.ExpiresUtc;
    return m;
  }

  return {
    readPairing: readPairing, newIdentity: newIdentity, phoneCard: phoneCard, buildPackage: buildPackage,
    pairingPackage: pairingPackage, buildSet: buildSet, buildSetLazy: buildSetLazy, planSet: planSet, sendBody: sendBody, xmlEsc: xmlEsc, openLists: openLists, newGuid: newGuid, sha256Hex: sha256Hex,
    bytesToB64: bytesToB64, b64ToBytes: b64ToBytes, rsaXmlFromJwk: rsaXmlFromJwk, utcNow: utcNow
  };
})();
if (typeof module !== 'undefined') module.exports = IDAPhone;
