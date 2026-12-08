/* IDA Phone media helpers: file kinds, EXIF date/GPS/orientation, video date/GPS/length,
   thumbnails and upright, resized JPEG copies. Dec 7 2026. */
var IDAMedia = (function () {
  'use strict';

  var PICTURE_EXT = /^(jpg|jpeg|jpe|jfif|png|gif|bmp|tif|tiff|heic|heif|webp|avif)$/;
  var VIDEO_OK = /^(mp4|mov)$/;            // the only videos IDA's Extensions table shows
  var VIDEO_EXT = /^(mp4|mov|m4v|3gp|3g2|webm|mkv|avi|wmv|mpg|mpeg)$/;

  function extOf(file) {
    var m = /\.([A-Za-z0-9]+)$/.exec(file.name || '');
    var e = m ? m[1].toLowerCase() : '';
    if (!e && file.type) {
      e = ({ 'image/jpeg': 'jpg', 'image/png': 'png', 'image/heic': 'heic', 'image/heif': 'heif', 'image/webp': 'webp',
        'image/gif': 'gif', 'video/mp4': 'mp4', 'video/quicktime': 'mov', 'video/webm': 'webm', 'video/3gpp': '3gp' })[file.type] || '';
    }
    if (e === 'jpeg' || e === 'jpe' || e === 'jfif') e = 'jpg';
    if (e === 'qt') e = 'mov';
    return e;
  }

  /* 'picture', 'video', or an error text for files IDA cannot take. */
  function classify(file) {
    var e = extOf(file), t = file.type || '';
    if (VIDEO_OK.test(e)) return { kind: 'video', ext: e };
    if (VIDEO_EXT.test(e) || /^video\//.test(t)) return { error: 'IDA cannot show .' + (e || 'this kind of') + ' videos' };
    if (PICTURE_EXT.test(e) || /^image\//.test(t)) return { kind: 'picture', ext: e || 'jpg' };
    return { error: 'Not a picture or video' };
  }

  /* ---------- EXIF (JPEG, HEIC: finds the Exif block in the first part of the file) ---------- */
  async function readExif(blob) {
    var buf = new Uint8Array(await blob.slice(0, Math.min(blob.size, 1024 * 1024)).arrayBuffer());
    var at = -1;
    for (var i = 0; i < buf.length - 10; i++) {
      if (buf[i] === 0x45 && buf[i + 1] === 0x78 && buf[i + 2] === 0x69 && buf[i + 3] === 0x66 && buf[i + 4] === 0 && buf[i + 5] === 0 &&
          ((buf[i + 6] === 0x49 && buf[i + 7] === 0x49) || (buf[i + 6] === 0x4d && buf[i + 7] === 0x4d))) { at = i + 6; break; }
    }
    if (at < 0) return {};
    try { return parseTiff(new DataView(buf.buffer, at, buf.length - at)); } catch (e) { return {}; }
  }
  function parseTiff(dv) {
    var le = dv.getUint16(0) === 0x4949;
    var u16 = function (o) { return dv.getUint16(o, le); }, u32 = function (o) { return dv.getUint32(o, le); };
    var out = {};
    function ifd(off) {
      var tags = {}, n = u16(off);
      for (var k = 0; k < n; k++) {
        var e = off + 2 + k * 12;
        tags[u16(e)] = { type: u16(e + 2), count: u32(e + 4), at: e + 8 };
      }
      return tags;
    }
    function ascii(t) { var o = t.count > 4 ? u32(t.at) : t.at, s = ''; for (var k = 0; k < t.count - 1; k++) s += String.fromCharCode(dv.getUint8(o + k)); return s; }
    function rationals(t) { var o = u32(t.at), r = []; for (var k = 0; k < t.count; k++) { var d = u32(o + k * 8 + 4); r.push(d ? u32(o + k * 8) / d : 0); } return r; }
    function short(t) { return t.type === 3 ? u16(t.at) : u32(t.at); }
    var ifd0 = ifd(u32(4));
    if (ifd0[0x0112]) out.orientation = short(ifd0[0x0112]);
    var dateText = ifd0[0x0132] ? ascii(ifd0[0x0132]) : '';
    if (ifd0[0x8769]) {
      var ex = ifd(u32(ifd0[0x8769].at));
      if (ex[0x9003]) dateText = ascii(ex[0x9003]) || dateText;
      else if (ex[0x9004]) dateText = ascii(ex[0x9004]) || dateText;
    }
    var m = /^(\d{4}):(\d{2}):(\d{2})/.exec(dateText);
    if (m && +m[1] > 1800) out.date = { year: +m[1], month: +m[2] || undefined, day: +m[3] || undefined };
    if (ifd0[0x8825]) {
      var g = ifd(u32(ifd0[0x8825].at));
      if (g[2] && g[4]) {
        var la = rationals(g[2]), lo = rationals(g[4]);
        var lat = la[0] + la[1] / 60 + la[2] / 3600, lon = lo[0] + lo[1] / 60 + lo[2] / 3600;
        if (g[1] && ascii({ count: 2, at: g[1].at, type: 2 }) === 'S') lat = -lat;
        if (g[3] && ascii({ count: 2, at: g[3].at, type: 2 }) === 'W') lon = -lon;
        if ((lat || lon) && Math.abs(lat) <= 90 && Math.abs(lon) <= 180) out.gps = { lat: +lat.toFixed(6), lon: +lon.toFixed(6) };
      }
    }
    return out;
  }

  /* ---------- MP4 / MOV: creation date (mvhd) and ISO 6709 location ---------- */
  async function readVideoMeta(blob) {
    var off = 0, moov = null;
    try {
      while (off + 8 <= blob.size) {
        var h = new DataView(await blob.slice(off, off + 16).arrayBuffer());
        var size = h.getUint32(0), type = String.fromCharCode(h.getUint8(4), h.getUint8(5), h.getUint8(6), h.getUint8(7));
        if (size === 1) size = h.getUint32(8) * 4294967296 + h.getUint32(12);
        else if (size === 0) size = blob.size - off;
        if (size < 8) break;
        if (type === 'moov') { if (size <= 64 * 1024 * 1024) moov = new Uint8Array(await blob.slice(off, off + size).arrayBuffer()); break; }
        off += size;
      }
    } catch (e) { return {}; }
    if (!moov) return {};
    var out = {}, dv = new DataView(moov.buffer);
    for (var i = 8; i < moov.length - 24; i++) {
      if (moov[i] === 0x6d && moov[i + 1] === 0x76 && moov[i + 2] === 0x68 && moov[i + 3] === 0x64) {   // 'mvhd'
        var v = moov[i + 4], secs = v === 1 ? dv.getUint32(i + 8) * 4294967296 + dv.getUint32(i + 12) : dv.getUint32(i + 8);
        if (secs > 0) {
          var d = new Date((secs - 2082844800) * 1000);
          if (d.getFullYear() > 1970 && d.getFullYear() < 2200) out.date = { year: d.getFullYear(), month: d.getMonth() + 1, day: d.getDate() };
        }
        break;
      }
    }
    var text = ''; for (i = 0; i < moov.length; i++) text += moov[i] >= 32 && moov[i] < 127 ? String.fromCharCode(moov[i]) : ' ';
    var g = /([+-]\d{2}\.\d{2,})([+-]\d{3}\.\d{2,})/.exec(text);
    if (g) {
      var lat = parseFloat(g[1]), lon = parseFloat(g[2]);
      if ((lat || lon) && Math.abs(lat) <= 90 && Math.abs(lon) <= 180) out.gps = { lat: lat, lon: lon };
    }
    // Video codec from the sample description: HEVC (iPhone "High Efficiency") or H.264.
    if (/\b(hvc1|hev1)\b/.test(text) || text.indexOf('hvc1') >= 0 || text.indexOf('hev1') >= 0) out.codec = 'hevc';
    else if (text.indexOf('avc1') >= 0) out.codec = 'h264';
    return out;
  }

  /* ---------- Pictures: decode upright, thumbnail, resize ---------- */
  function loadImage(blob) {
    return new Promise(function (resolve, reject) {
      var url = URL.createObjectURL(blob), img = new Image();
      img.style.imageOrientation = 'from-image';
      img.onload = function () { resolve({ img: img, url: url }); };
      img.onerror = function () { URL.revokeObjectURL(url); reject(new Error('This picture cannot be read on this device.')); };
      img.src = url;
    });
  }
  function canvasBlob(canvas, quality) {
    return new Promise(function (resolve, reject) {
      canvas.toBlob(function (b) { b ? resolve(b) : reject(new Error('Could not make the picture.')); }, 'image/jpeg', quality);
    });
  }
  function drawScaled(img, longSide) {
    var w = img.naturalWidth, h = img.naturalHeight, s = longSide && Math.max(w, h) > longSide ? longSide / Math.max(w, h) : 1;
    var c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(w * s)); c.height = Math.max(1, Math.round(h * s));
    var ctx = c.getContext('2d'); ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height);
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, 0, 0, c.width, c.height);
    return c;
  }
  /* Thumbnail plus the upright size. */
  async function pictureInfo(blob) {
    var li = await loadImage(blob);
    try {
      var c = drawScaled(li.img, 360);
      return { width: li.img.naturalWidth, height: li.img.naturalHeight, thumb: await canvasBlob(c, 0.8) };
    } finally { URL.revokeObjectURL(li.url); }
  }
  /* The picture as it is sent: upright JPEG, long side at most longSide (0 = full size).
     A JPEG that is already upright and small enough is sent untouched. */
  async function pictureForSend(item, longSide) {
    var upright = !item.orientation || item.orientation === 1;
    var fits = !longSide || Math.max(item.width || 0, item.height || 0) <= longSide;
    if (item.ext === 'jpg' && upright && fits && item.width) return { blob: item.blob, width: item.width, height: item.height, ext: 'jpg' };
    var li = await loadImage(item.blob);
    try {
      var c = drawScaled(li.img, longSide);
      return { blob: await canvasBlob(c, longSide ? 0.85 : 0.92), width: c.width, height: c.height, ext: 'jpg' };
    } finally { URL.revokeObjectURL(li.url); }
  }

  /* ---------- Videos: thumbnail and length ---------- */
  function videoInfo(blob) {
    return new Promise(function (resolve) {
      var url = URL.createObjectURL(blob), v = document.createElement('video'), done = false;
      var finish = function (thumb) {
        if (done) return; done = true;
        var r = { duration: isFinite(v.duration) ? v.duration : 0, width: v.videoWidth || 0, height: v.videoHeight || 0, thumb: thumb || null };
        v.removeAttribute('src'); v.load(); URL.revokeObjectURL(url); resolve(r);
      };
      v.muted = true; v.playsInline = true; v.preload = 'auto';
      v.setAttribute('playsinline', ''); v.setAttribute('muted', '');
      v.onloadeddata = function () { try { v.currentTime = Math.min(0.5, (v.duration || 1) / 2); } catch (e) { finish(null); } };
      v.onseeked = function () {
        try {
          var s = Math.min(1, 360 / Math.max(v.videoWidth, v.videoHeight || 1));
          var c = document.createElement('canvas'); c.width = Math.round(v.videoWidth * s) || 1; c.height = Math.round(v.videoHeight * s) || 1;
          c.getContext('2d').drawImage(v, 0, 0, c.width, c.height);
          canvasBlob(c, 0.8).then(finish, function () { finish(null); });
        } catch (e) { finish(null); }
      };
      v.onerror = function () { finish(null); };
      setTimeout(function () { finish(null); }, 8000);
      v.src = url;
    });
  }

  async function sha256OfBlob(blob) {
    return IDAPhone.sha256Hex(new Uint8Array(await blob.arrayBuffer()));
  }

  return { classify: classify, extOf: extOf, readExif: readExif, readVideoMeta: readVideoMeta, pictureInfo: pictureInfo,
    pictureForSend: pictureForSend, videoInfo: videoInfo, sha256OfBlob: sha256OfBlob, parseTiff: parseTiff };
})();
