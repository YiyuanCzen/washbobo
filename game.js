(function () {
  'use strict';

  var TAU = Math.PI * 2;
  var $ = function (sel, root) { return (root || document).querySelector(sel); };
  var $$ = function (sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); };
  var clamp = function (v, a, b) { return v < a ? a : (v > b ? b : v); };
  var lerp = function (a, b, t) { return a + (b - a) * t; };
  var smoothstep = function (a, b, x) { var t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
  var rand = function (a, b) { return a + Math.random() * (b - a); };
  var dist = function (x1, y1, x2, y2) { var dx = x2 - x1, dy = y2 - y1; return Math.sqrt(dx * dx + dy * dy); };
  var normAngle = function (a) { a = a % TAU; if (a < 0) a += TAU; return a; };
  var shortAngle = function (a) { a = normAngle(a); return a > Math.PI ? a - TAU : a; };
  var now = function () { return (window.performance && performance.now) ? performance.now() : Date.now(); };

  function mulberry32(a) {
    return function () {
      a |= 0; a = (a + 0x6D2B79F5) | 0;
      var t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function roundRect(ctx, x, y, w, h, r) {
    r = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }

  // ---------------------------------------------------------------- assets
  var ASSET_URLS = {
    bath: 'assets/bg/bath.jpg',
    rim: 'assets/bg/tub_rim.png',
    front: 'assets/bobo/bobo_front_icon.png',
    sideRight: 'assets/bobo/bobo_side_right.png',
    sideLeft: 'assets/bobo/bobo_side_left.png',
    back: 'assets/bobo/bobo_back.png',
    mudFront: 'assets/textures/mud_front.jpg',
    mudBack: 'assets/textures/mud_back.jpg',
    plush: 'assets/textures/plush_patch.jpg',
    s1: 'assets/textures/mud_stamp_1.png',
    s2: 'assets/textures/mud_stamp_2.png',
    s3: 'assets/textures/mud_stamp_3.png',
    s4: 'assets/textures/mud_stamp_4.png',
    s5: 'assets/textures/mud_stamp_5.png',
    s6: 'assets/textures/mud_stamp_6.png'
  };

  var ASSETS = {};
  var ASSET_KEYS = Object.keys(ASSET_URLS);
  var loadProgress = 0;

  function loadImage(src) {
    return new Promise(function (resolve, reject) {
      var img = new Image();
      img.decoding = 'async';
      var settled = false;
      var done = function () { if (settled) return; settled = true; resolve(img); };
      img.onload = function () {
        // resolve immediately; decode() can hang in some embedded browsers
        done();
        if (img.decode) { img.decode().catch(function () {}); }
      };
      img.onerror = function () { reject(new Error('图片加载失败：' + src)); };
      img.src = src;
    });
  }

  function loadAssets(onProgress) {
    var loaded = 0;
    return Promise.all(ASSET_KEYS.map(function (key) {
      return loadImage(ASSET_URLS[key]).then(function (img) {
        ASSETS[key] = img;
        loaded++;
        onProgress(loaded / ASSET_KEYS.length);
      });
    }));
  }

  // ---------------------------------------------------------------- audio
  function AudioEngine() {
    this.ctx = null;
    this.master = null;
    this.musicGain = null;
    this.sfxGain = null;
    this.waterGain = null;
    this.waterFilter = null;
    this.noiseBuffer = null;
    this.muted = false;
    this.started = false;
    this.musicTimer = null;
    this.lastPlink = 0;
    this.lastBird = 0;
    this.bar = 0;
    try { this.muted = localStorage.getItem('bobo_muted') === '1'; } catch (e) { this.muted = false; }
  }

  AudioEngine.prototype.init = function () {
    if (this.ctx) return true;
    var AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return false;
    var ctx = new AC();
    this.ctx = ctx;
    this.master = ctx.createGain();
    this.master.gain.value = 0.62;
    var comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -18;
    comp.knee.value = 22;
    comp.ratio.value = 3;
    comp.attack.value = 0.01;
    comp.release.value = 0.3;
    this.master.connect(comp);
    comp.connect(ctx.destination);
    this.musicGain = ctx.createGain();
    this.musicGain.gain.value = 0.38;
    this.musicGain.connect(this.master);
    this.sfxGain = ctx.createGain();
    this.sfxGain.gain.value = 0.9;
    this.sfxGain.connect(this.master);
    this.makeNoise();
    this.makeWater();
    return true;
  };

  AudioEngine.prototype.makeNoise = function () {
    var ctx = this.ctx;
    var len = Math.floor(ctx.sampleRate * 2);
    var buf = ctx.createBuffer(1, len, ctx.sampleRate);
    var data = buf.getChannelData(0);
    var last = 0;
    for (var i = 0; i < len; i++) {
      var white = Math.random() * 2 - 1;
      last = (last + 0.02 * white) / 1.02;
      data[i] = last * 3.2;
    }
    this.noiseBuffer = buf;
  };

  AudioEngine.prototype.makeWater = function () {
    var ctx = this.ctx;
    var src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    src.loop = true;
    var bp = ctx.createBiquadFilter();
    bp.type = 'bandpass'; bp.frequency.value = 1150; bp.Q.value = 0.7;
    var lp = ctx.createBiquadFilter();
    lp.type = 'lowpass'; lp.frequency.value = 4200;
    var gain = ctx.createGain();
    gain.gain.value = 0.0001;
    src.connect(bp); bp.connect(lp); lp.connect(gain); gain.connect(this.sfxGain);
    src.start();
    this.waterGain = gain;
    this.waterFilter = bp;
  };

  AudioEngine.prototype.resume = function () {
    if (!this.ctx) this.init();
    if (this.ctx && this.ctx.state === 'suspended') { this.ctx.resume().catch(function () {}); }
  };

  AudioEngine.prototype.start = function () {
    if (!this.init()) return;
    this.resume();
    this.started = true;
    var self = this;
    setTimeout(function () {
      if (self.ctx && self.ctx.state === 'running' && !self.muted) { self.startMusic(); self.playStart(); }
    }, 140);
  };

  AudioEngine.prototype.setMuted = function (v) {
    this.muted = !!v;
    try { localStorage.setItem('bobo_muted', this.muted ? '1' : '0'); } catch (e) {}
    if (this.master) {
      var t = this.ctx.currentTime;
      this.master.gain.cancelScheduledValues(t);
      this.master.gain.setTargetAtTime(this.muted ? 0.0001 : 0.62, t, 0.08);
    }
    if (!this.muted && this.ctx && this.ctx.state === 'suspended') this.ctx.resume().catch(function () {});
    if (!this.muted && this.started) this.startMusic();
    if (this.muted && this.musicTimer) { clearTimeout(this.musicTimer); this.musicTimer = null; }
  };

  AudioEngine.prototype.note = function (freq, when, dur, type, vol, dest) {
    if (!this.ctx || this.ctx.state !== 'running') return;
    var ctx = this.ctx;
    var o = ctx.createOscillator();
    var g = ctx.createGain();
    o.type = type || 'sine';
    o.frequency.setValueAtTime(freq, when);
    g.gain.setValueAtTime(0.0001, when);
    g.gain.exponentialRampToValueAtTime(Math.max(0.0002, vol), when + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0001, when + dur);
    o.connect(g); g.connect(dest || this.musicGain);
    o.start(when); o.stop(when + dur + 0.05);
  };

  AudioEngine.prototype.startMusic = function () {
    if (!this.ctx || this.muted || this.ctx.state !== 'running') return;
    if (this.musicTimer) return;
    var self = this;
    var BPM = 88;
    var beat = 60 / BPM;
    var chords = [
      [261.63, 329.63, 392.0, 493.88],
      [220.0, 261.63, 329.63, 392.0],
      [174.61, 220.0, 261.63, 349.23],
      [196.0, 246.94, 293.66, 392.0]
    ];
    var arp = [0, 2, 1, 3, 2, 1, 3, 2];
    var scheduleBar = function (barIndex, startTime) {
      var chord = chords[barIndex % chords.length];
      var ctx = self.ctx;
      // pad
      for (var i = 0; i < chord.length; i++) {
        var o = ctx.createOscillator();
        var g = ctx.createGain();
        o.type = i === 0 ? 'triangle' : 'sine';
        o.frequency.value = chord[i] / 2;
        o.detune.value = (i - 1.5) * 3;
        g.gain.setValueAtTime(0.0001, startTime);
        g.gain.linearRampToValueAtTime(0.026, startTime + 0.9);
        g.gain.linearRampToValueAtTime(0.0001, startTime + beat * 4.2);
        o.connect(g); g.connect(self.musicGain);
        o.start(startTime); o.stop(startTime + beat * 4.4);
      }
      // arpeggio / marimba
      for (var s = 0; s < 8; s++) {
        var note = chord[arp[s]] * 2;
        var when = startTime + s * beat * 0.5;
        self.note(note, when, 0.55, 'triangle', 0.022, self.musicGain);
        if (s === 0) self.note(note / 2, when, 1.1, 'sine', 0.018, self.musicGain);
      }
    };
    var tick = function () {
      if (!self.ctx || self.muted) { self.musicTimer = null; return; }
      var t = self.ctx.currentTime + 0.08;
      scheduleBar(self.bar, t);
      scheduleBar(self.bar + 1, t + beat * 4);
      self.bar = (self.bar + 2) % 4;
      self.musicTimer = setTimeout(tick, beat * 4 * 2 * 1000 - 120);
    };
    tick();
  };

  AudioEngine.prototype.playStart = function () {
    if (!this.ctx || this.muted || this.ctx.state !== 'running') return;
    var t = this.ctx.currentTime;
    this.note(523.25, t, 0.5, 'sine', 0.10, this.sfxGain);
    this.note(783.99, t + 0.12, 0.6, 'sine', 0.07, this.sfxGain);
    this.note(1046.5, t + 0.24, 0.7, 'triangle', 0.045, this.sfxGain);
    this.splash(0.3);
  };

  AudioEngine.prototype.splash = function (size) {
    if (!this.ctx || this.muted || this.ctx.state !== 'running') return;
    var ctx = this.ctx;
    var t = ctx.currentTime;
    var src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    var f = ctx.createBiquadFilter();
    f.type = 'bandpass'; f.frequency.setValueAtTime(1200, t); f.frequency.exponentialRampToValueAtTime(420, t + 0.35); f.Q.value = 1.2;
    var g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.09 * (size || 1), t + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.45);
    src.connect(f); f.connect(g); g.connect(this.sfxGain);
    src.start(t); src.stop(t + 0.5);
  };

  AudioEngine.prototype.water = function (on) {
    if (!this.ctx || !this.waterGain || this.ctx.state !== 'running') return;
    var t = this.ctx.currentTime;
    this.waterGain.gain.cancelScheduledValues(t);
    this.waterGain.gain.setTargetAtTime(on ? 0.085 : 0.0001, t, on ? 0.06 : 0.14);
    if (on && this.waterFilter) {
      this.waterFilter.frequency.cancelScheduledValues(t);
      this.waterFilter.frequency.setValueAtTime(900, t);
      this.waterFilter.frequency.linearRampToValueAtTime(1350, t + 0.5);
    }
  };

  AudioEngine.prototype.plink = function () {
    if (!this.ctx || this.muted || this.ctx.state !== 'running') return;
    var t = this.ctx.currentTime;
    if (t - this.lastPlink < 0.075) return;
    this.lastPlink = t;
    var f = 900 + Math.random() * 900;
    this.note(f, t, 0.09, 'sine', 0.018, this.sfxGain);
  };

  AudioEngine.prototype.chime = function () {
    if (!this.ctx || this.muted || this.ctx.state !== 'running') return;
    var t = this.ctx.currentTime;
    var notes = [523.25, 659.25, 783.99, 1046.5, 1318.5];
    for (var i = 0; i < notes.length; i++) {
      this.note(notes[i], t + i * 0.11, 0.7, i === 0 ? 'triangle' : 'sine', 0.09 - i * 0.008, this.sfxGain);
    }
    this.splash(0.5);
  };

  AudioEngine.prototype.bounce = function (n) {
    if (!this.ctx || this.muted || this.ctx.state !== 'running') return;
    var t = this.ctx.currentTime + (n || 0) * 0.18;
    var ctx = this.ctx;
    var o = ctx.createOscillator();
    var g = ctx.createGain();
    o.type = 'sine';
    o.frequency.setValueAtTime(220, t);
    o.frequency.exponentialRampToValueAtTime(440, t + 0.12);
    o.frequency.exponentialRampToValueAtTime(280, t + 0.28);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.075, t + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.35);
    o.connect(g); g.connect(this.sfxGain);
    o.start(t); o.stop(t + 0.4);
  };

  AudioEngine.prototype.click = function () {
    if (!this.ctx || this.muted || this.ctx.state !== 'running') return;
    var t = this.ctx.currentTime;
    this.note(620, t, 0.06, 'triangle', 0.03, this.sfxGain);
  };

  // ---------------------------------------------------------------- metadata
  var BG = { w: 1000, h: 2165 };
  var TUB = {
    cx: 505, waterY: 1312, rimTop: 1450, openingW: 740,
    rim: { x: 107, y: 1397, w: 786, h: 186 }
  };
  var META = {
    front: { w: 1024, h: 1024, cx: 532.0, cy: 614.5, rx: 291.0, ry: 303.5 },
    sideRight: { w: 905, h: 1032, cx: 452.0, cy: 579.6, rx: 448.0, ry: 434.6 },
    sideLeft: { w: 905, h: 1032, cx: 453.0, cy: 579.6, rx: 448.0, ry: 434.6 },
    back: { w: 1014, h: 1133, cx: 502.0, cy: 740.2, rx: 493.0, ry: 478.2 }
  };

  // ---------------------------------------------------------------- bobo view
  function BoboView(key, img, meta, mudTex, seed, isBack, faceMode, labelMode) {
    this.key = key;
    this.img = img;
    this.meta = meta;
    this.w = meta.w;
    this.h = meta.h;
    this.mudTex = mudTex;
    this.isBack = isBack;
    this.faceMode = faceMode || 'none';
    this.labelMode = labelMode || 'none';
    this.seed = seed;
    this.mud = document.createElement('canvas'); this.mud.width = this.w; this.mud.height = this.h;
    this.mudCtx = this.mud.getContext('2d');
    this.wet = document.createElement('canvas'); this.wet.width = this.w; this.wet.height = this.h;
    this.wetCtx = this.wet.getContext('2d');
    this.coverage = document.createElement('canvas'); this.coverage.width = this.w; this.coverage.height = this.h;
    this.covCtx = this.coverage.getContext('2d');
    this.sampleCanvas = document.createElement('canvas'); this.sampleCanvas.width = 48; this.sampleCanvas.height = 60;
    this.sampleCtx = this.sampleCanvas.getContext('2d', { willReadFrequently: true });
    this.alphaCanvas = document.createElement('canvas'); this.alphaCanvas.width = 72; this.alphaCanvas.height = 90;
    this.comp = document.createElement('canvas');
    this.comp.width = 640; this.comp.height = Math.max(1, Math.round(640 * this.h / this.w));
    this.compCtx = this.comp.getContext('2d');
    var actx = this.alphaCanvas.getContext('2d', { willReadFrequently: true });
    actx.drawImage(img, 0, 0, 72, 90);
    var adata = actx.getImageData(0, 0, 72, 90).data;
    this.alphaMap = new Uint8Array(72 * 90);
    for (var i = 0; i < this.alphaMap.length; i++) this.alphaMap[i] = adata[i * 4 + 3];
    this.initial = 1;
    this.remaining = 1;
    this.progress = 0;
    this.zoneInitial = [1, 1, 1, 1];
    this.zoneRemaining = [1, 1, 1, 1];
    this.zoneProgress = [0, 0, 0, 0];
    this.initialMud = null;
    this.buildMud();
  }

  BoboView.prototype.stamp = function (ctx, img, x, y, size, alpha, rot, squash) {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(rot);
    ctx.scale(1, squash || 1);
    ctx.globalAlpha = alpha;
    ctx.drawImage(img, -size / 2, -size / 2, size, size);
    ctx.restore();
  };

  BoboView.prototype.buildMud = function () {
    var m = this.meta;
    var w = this.w, h = this.h;
    var cov = this.covCtx;
    cov.clearRect(0, 0, w, h);
    cov.globalCompositeOperation = 'source-over';
    cov.globalAlpha = 1;
    // continuous muddy film over the whole body
    cov.fillStyle = 'rgba(255,255,255,0.66)';
    cov.fillRect(0, 0, w, h);
    var rng = mulberry32(this.seed);
    var stamps = [ASSETS.s1, ASSETS.s2, ASSETS.s3, ASSETS.s4, ASSETS.s5, ASSETS.s6];
    var pick = function () { return stamps[Math.floor(rng() * stamps.length)]; };
    var cx = m.cx, cy = m.cy, rx = m.rx, ry = m.ry;
    // base film
    this.stamp(cov, pick(), cx, cy, rx * 2.25, 0.30, rng() * TAU);
    this.stamp(cov, pick(), cx - rx * 0.35, cy - ry * 0.25, rx * 1.45, 0.28, rng() * TAU);
    this.stamp(cov, pick(), cx + rx * 0.4, cy + ry * 0.15, rx * 1.25, 0.30, rng() * TAU);
    this.stamp(cov, pick(), cx, cy + ry * 0.52, rx * 1.15, 0.32, rng() * TAU);
    // top / leaf area
    this.stamp(cov, pick(), cx + rx * 0.28, cy - ry * 0.92, rx * 0.8, 0.44, rng() * TAU);
    this.stamp(cov, pick(), cx + rx * 0.55, cy - ry * 1.12, rx * 0.55, 0.38, rng() * TAU);
    // four visible zones
    var zones = [
      [cx - rx * 0.42, cy - ry * 0.36],
      [cx + rx * 0.42, cy - ry * 0.30],
      [cx - rx * 0.38, cy + ry * 0.38],
      [cx + rx * 0.40, cy + ry * 0.35]
    ];
    for (var z = 0; z < zones.length; z++) {
      for (var j = 0; j < 3; j++) {
        var px = zones[z][0] + (rng() - 0.5) * rx * 0.58;
        var py = zones[z][1] + (rng() - 0.5) * ry * 0.52;
        this.stamp(cov, pick(), px, py, rx * (0.22 + rng() * 0.32), 0.62 + rng() * 0.35, rng() * TAU, 0.8 + rng() * 0.35);
      }
    }
    // extra splatters around edges
    for (var i = 0; i < 8; i++) {
      var ang = rng() * TAU;
      var rr = rx * (0.55 + rng() * 0.42);
      this.stamp(cov, pick(), cx + Math.cos(ang) * rr, cy + Math.sin(ang) * rr * 0.92, rx * (0.08 + rng() * 0.16), 0.4 + rng() * 0.4, rng() * TAU);
    }
    // long mud runs
    for (var k = 0; k < 3; k++) {
      var dx = cx + (rng() - 0.5) * rx * 1.2;
      var dy = cy - ry * 0.15 + rng() * ry * 0.25;
      this.stamp(cov, pick(), dx, dy, rx * 0.16, 0.45 + rng() * 0.25, 0, 2.8 + rng() * 1.4);
    }
    // leave the photographed face readable on each view
    if (this.faceMode !== 'none') {
      cov.globalCompositeOperation = 'destination-out';
      var fx, fy, fr, fs;
      if (this.faceMode === 'center') {
        fx = cx; fy = cy - ry * 0.005; fr = rx * 0.42; fs = 0.94;
      } else if (this.faceMode === 'right') {
        fx = cx + rx * 0.79; fy = cy - ry * 0.23; fr = rx * 0.34; fs = 0.88;
      } else {
        fx = cx - rx * 0.79; fy = cy - ry * 0.23; fr = rx * 0.34; fs = 0.88;
      }
      var fg = cov.createRadialGradient(fx, fy, 2, fx, fy, fr);
      fg.addColorStop(0, 'rgba(0,0,0,' + fs + ')');
      fg.addColorStop(0.6, 'rgba(0,0,0,.45)');
      fg.addColorStop(1, 'rgba(0,0,0,0)');
      cov.fillStyle = fg;
      cov.beginPath(); cov.arc(fx, fy, fr, 0, TAU); cov.fill();
    }
    if (this.labelMode === 'right' || this.labelMode === 'left') {
      cov.globalCompositeOperation = 'destination-out';
      var lx = this.labelMode === 'right' ? cx + rx * 0.81 : cx - rx * 0.81;
      var ly = cy + ry * 0.10;
      var lg = cov.createRadialGradient(lx, ly, 2, lx, ly, rx * 0.16);
      lg.addColorStop(0, 'rgba(0,0,0,.62)');
      lg.addColorStop(1, 'rgba(0,0,0,0)');
      cov.fillStyle = lg;
      cov.beginPath(); cov.arc(lx, ly, rx * 0.16, 0, TAU); cov.fill();
    }
    // exclude bottom hidden by the tub rim
    cov.globalCompositeOperation = 'destination-out';
    cov.fillStyle = '#000';
    cov.fillRect(0, cy + ry * 0.63, w, h);
    // clip coverage to the real bobo pixels
    cov.globalCompositeOperation = 'destination-in';
    cov.drawImage(this.img, 0, 0);
    cov.globalCompositeOperation = 'source-over';
    cov.globalAlpha = 1;

    // build coloured mud
    var mc = this.mudCtx;
    mc.globalCompositeOperation = 'source-over';
    mc.globalAlpha = 1;
    mc.clearRect(0, 0, w, h);
    var scale = Math.max(w / this.mudTex.width, h / this.mudTex.height) * 1.03;
    var tw = this.mudTex.width * scale, th = this.mudTex.height * scale;
    mc.drawImage(this.mudTex, (w - tw) / 2 + (rng() - 0.5) * 40, (h - th) / 2 + (rng() - 0.5) * 40, tw, th);
    mc.globalCompositeOperation = 'destination-in';
    mc.drawImage(this.coverage, 0, 0);
    // integrate body lighting into the mud
    mc.globalCompositeOperation = 'multiply';
    mc.globalAlpha = 0.08;
    mc.drawImage(this.img, 0, 0, w, h);
    mc.globalAlpha = 1;
    mc.globalCompositeOperation = 'destination-in';
    mc.drawImage(this.coverage, 0, 0);
    // belt-and-braces: never allow the mud canvas to cover the wall outside the cutout
    mc.drawImage(this.img, 0, 0);
    mc.globalCompositeOperation = 'source-over';

    // wet layer
    this.wetCtx.clearRect(0, 0, w, h);

    // keep a pristine copy for the share card
    this.initialMud = document.createElement('canvas');
    this.initialMud.width = w; this.initialMud.height = h;
    this.initialMud.getContext('2d').drawImage(this.mud, 0, 0);

    this.sample(true);
  };

  BoboView.prototype.sample = function (setInitial) {
    var sctx = this.sampleCtx;
    sctx.clearRect(0, 0, 48, 60);
    sctx.drawImage(this.mud, 0, 0, 48, 60);
    var data = sctx.getImageData(0, 0, 48, 60).data;
    var total = 0;
    var zone = [0, 0, 0, 0];
    var m = this.meta;
    for (var y = 0; y < 60; y++) {
      for (var x = 0; x < 48; x++) {
        var a = data[(y * 48 + x) * 4 + 3] / 255;
        if (a <= 0.01) continue;
        total += a;
        var zi = (x < 24 ? 0 : 1) + (y < 30 ? 0 : 2);
        zone[zi] += a;
      }
    }
    this.remaining = total;
    if (setInitial || !this.initial || this.initial <= 0) {
      this.initial = Math.max(0.001, total);
      this.zoneInitial = zone.slice();
    }
    this.progress = clamp(1 - total / this.initial, 0, 1);
    for (var i = 0; i < 4; i++) {
      this.zoneRemaining[i] = zone[i];
      this.zoneProgress[i] = this.zoneInitial[i] > 0 ? clamp(1 - zone[i] / this.zoneInitial[i], 0, 1) : 1;
    }
    return this.progress;
  };

  BoboView.prototype.wash = function (lx, ly, radius, strength) {
    if (lx < 0 || ly < 0 || lx > this.w || ly > this.h) return 0;
    var ui = Math.floor(lx / this.w * 72);
    var vi = Math.floor(ly / this.h * 90);
    if (ui < 0 || ui >= 72 || vi < 0 || vi >= 90) return 0;
    var before = this.alphaMap[vi * 72 + ui];
    if (before < 3) return 0;
    var ctx = this.mudCtx;
    ctx.save();
    ctx.globalCompositeOperation = 'destination-out';
    var g = ctx.createRadialGradient(lx, ly, 1, lx, ly, radius);
    g.addColorStop(0, 'rgba(0,0,0,' + strength + ')');
    g.addColorStop(0.5, 'rgba(0,0,0,' + (strength * 0.7) + ')');
    g.addColorStop(0.82, 'rgba(0,0,0,' + (strength * 0.26) + ')');
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g;
    ctx.beginPath(); ctx.arc(lx, ly, radius, 0, TAU); ctx.fill();
    ctx.globalCompositeOperation = 'destination-out';
    for (var i = 0; i < 2; i++) {
      var ox = lx + rand(-radius * 0.45, radius * 0.45);
      var oy = ly + rand(-radius * 0.45, radius * 0.45);
      var rg = ctx.createRadialGradient(ox, oy, 1, ox, oy, radius * 0.45);
      rg.addColorStop(0, 'rgba(0,0,0,' + (strength * 0.5) + ')');
      rg.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = rg;
      ctx.beginPath(); ctx.arc(ox, oy, radius * 0.45, 0, TAU); ctx.fill();
    }
    ctx.restore();
    // wet gloss
    var wc = this.wetCtx;
    wc.save();
    wc.globalCompositeOperation = 'source-over';
    var wg = wc.createRadialGradient(lx, ly, 1, lx, ly, radius * 1.1);
    wg.addColorStop(0, 'rgba(225,252,255,.09)');
    wg.addColorStop(0.55, 'rgba(180,235,245,.04)');
    wg.addColorStop(1, 'rgba(180,235,245,0)');
    wc.fillStyle = wg;
    wc.beginPath(); wc.arc(lx, ly, radius * 1.1, 0, TAU); wc.fill();
    wc.restore();
    return before / 255;
  };

  BoboView.prototype.fadeWet = function (dt) {
    var wc = this.wetCtx;
    wc.save();
    wc.globalCompositeOperation = 'destination-out';
    wc.fillStyle = 'rgba(0,0,0,' + Math.min(0.2, dt * 0.5) + ')';
    wc.fillRect(0, 0, this.w, this.h);
    wc.restore();
  };

  BoboView.prototype.hit = function (lx, ly) {
    if (lx < 0 || ly < 0 || lx > this.w || ly > this.h) return false;
    var ui = Math.floor(lx / this.w * 72);
    var vi = Math.floor(ly / this.h * 90);
    if (ui < 0 || ui >= 72 || vi < 0 || vi >= 90) return false;
    return this.alphaMap[vi * 72 + ui] > 100;
  };

  BoboView.prototype.draw = function (ctx, bx, by, scale, alpha) {
    // bx,by = body centre on screen; origin is the body centre
    var x = -this.meta.cx * scale;
    var y = -this.meta.cy * scale;
    var w = this.w * scale, h = this.h * scale;
    var cc = this.compCtx, cw = this.comp.width, ch = this.comp.height;
    cc.globalAlpha = 1;
    cc.globalCompositeOperation = 'source-over';
    cc.clearRect(0, 0, cw, ch);
    cc.drawImage(this.img, 0, 0, cw, ch);
    cc.drawImage(this.mud, 0, 0, cw, ch);
    cc.globalCompositeOperation = 'soft-light';
    cc.globalAlpha = 0.65;
    cc.drawImage(this.wet, 0, 0, cw, ch);
    // hard boundary: the composited bobo can never tint the wall
    cc.globalCompositeOperation = 'destination-in';
    cc.globalAlpha = 1;
    cc.drawImage(this.img, 0, 0, cw, ch);
    cc.globalCompositeOperation = 'source-over';
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.drawImage(this.comp, x, y, w, h);
    ctx.restore();
  };

  // ---------------------------------------------------------------- layout
  var DOM = {};
  var stage, canvas, ctx;
  var W = 390, H = 844, DPR = 1;
  var bgCanvas = document.createElement('canvas');
  var bgCtx = bgCanvas.getContext('2d');
  var L = {
    bgScale: 1, bgX: 0, bgY: 0,
    tubCx: 0, waterY: 0, rimTop: 0, rimW: 0,
    bodyW: 0, bodyBottom: 0, bodyCy: 0,
    gunPivotX: 0, gunPivotY: 0,
    scale: 1
  };

  function buildBackground() {
    bgCanvas.width = Math.max(1, Math.round(W * DPR));
    bgCanvas.height = Math.max(1, Math.round(H * DPR));
    bgCtx.setTransform(DPR, 0, 0, DPR, 0, 0);
    bgCtx.clearRect(0, 0, W, H);
    var s = Math.max(W / BG.w, H / BG.h);
    var bx = (W - BG.w * s) / 2;
    var by = (H - BG.h * s) / 2;
    L.bgScale = s; L.bgX = bx; L.bgY = by;
    bgCtx.drawImage(ASSETS.bath, bx, by, BG.w * s, BG.h * s);
    // warm sunlight and depth grade
    var g = bgCtx.createRadialGradient(W * 0.16, H * 0.11, 10, W * 0.16, H * 0.11, Math.max(W, H) * 0.85);
    g.addColorStop(0, 'rgba(255,232,186,.22)');
    g.addColorStop(0.4, 'rgba(255,220,170,.06)');
    g.addColorStop(1, 'rgba(40,28,18,.18)');
    bgCtx.fillStyle = g; bgCtx.fillRect(0, 0, W, H);
    // vignette
    var v = bgCtx.createRadialGradient(W / 2, H * 0.45, Math.min(W, H) * 0.32, W / 2, H * 0.45, Math.max(W, H) * 0.78);
    v.addColorStop(0, 'rgba(0,0,0,0)');
    v.addColorStop(1, 'rgba(24,18,12,.28)');
    bgCtx.fillStyle = v; bgCtx.fillRect(0, 0, W, H);
  }

  function computeLayout() {
    sizeStage();
    var rect = stage.getBoundingClientRect();
    W = Math.max(1, rect.width);
    H = Math.max(1, rect.height);
    DPR = Math.min(window.devicePixelRatio || 1, 2.5);
    canvas.width = Math.round(W * DPR);
    canvas.height = Math.round(H * DPR);
    canvas.style.width = W + 'px';
    canvas.style.height = H + 'px';
    ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
    bgCanvas.width = 1; // rebuilt below
    buildBackground();

    var s = L.bgScale;
    L.tubCx = L.bgX + TUB.cx * s;
    L.waterY = L.bgY + TUB.waterY * s;
    L.rimTop = L.bgY + TUB.rimTop * s;
    L.rimW = TUB.openingW * s;
    L.bodyW = L.rimW * 0.91;
    if (H < 720) L.bodyW *= 0.95;
    L.bodyBottom = L.rimTop + L.bodyW * 0.17;
    L.bodyCy = L.bodyBottom - L.bodyW * 0.485;
    L.scale = clamp(W / 390, 0.78, 1.45);
    L.gunPivotX = W * 0.865;
    L.gunPivotY = H - 96 * L.scale;
    L.rimScreen = {
      x: L.bgX + TUB.rim.x * s,
      y: L.bgY + TUB.rim.y * s,
      w: TUB.rim.w * s,
      h: TUB.rim.h * s
    };
  }

  var resizeTimer = null;
  function onResize() {
    if (resizeTimer) clearTimeout(resizeTimer);
    resizeTimer = setTimeout(function () {
      computeLayout();
      render(now());
    }, 120);
  }

  // ---------------------------------------------------------------- app boot (part 2)

  // ---------------------------------------------------------------- app state
  var audio = new AudioEngine();
  var frontRig = null, sideRightRig = null, sideLeftRig = null, backRig = null;
  var pointers = new Map();
  var G = {
    state: 'loading',
    time: 0,
    elapsed: 0,
    startAt: 0,
    yaw: 0,
    yawVel: 0,
    lastYaw: 0,
    rotateStartX: 0,
    rotateStartYaw: 0,
    rotating: false,
    mouseRotate: false,
    spraySuppressed: false,
    spraying: false,
    aim: { x: 0, y: 0 },
    aimTarget: { x: 0, y: 0 },
    aimVisible: false,
    aimOnBobo: false,
    snapAt: 0,
    nozzle: { x: 0, y: 0 },
    gunAngle: -2.3,
    gunAlpha: 0,
    waterFade: 0,
    progress: 0,
    displayProgress: 0,
    usedWater: false,
    usedTurn: false,
    tutorialSeen: false,
    tutorialTimer: null,
    tutorialHideTimer: null,
    gestureTimer: null,
    backHintTimer: null,
    backHintCooldown: 0,
    lastBackHint: -100,
    lastSample: 0,
    lastProgressAt: 0,
    lastProgressValue: 0,
    lastWashSound: 0,
    doneAt: 0,
    completeShown: false,
    doneBounce: 0,
    sparkleAt: 0,
    shareBlob: null,
    shareUrl: null,
    shareCanvas: null,
    debug: false,
    debugZones: false,
    keyRotate: 0,
    rotateHold: 0,
    rotateDownAt: 0,
    rotateDownYaw: 0,
    sprayPending: false,
    sprayPendingAt: 0,
    waterAudio: false,
    lastWetFade: 0,
    bubbles: [],
    drops: [],
    drips: [],
    mudParticles: [],
    sparkles: [],
    splashes: [],
    foam: [],
    lastPointerType: 'touch',
    lastStableView: 'front',
    zoneDirtyHint: 0
  };

  function cacheDom() {
    DOM.stage = $('#stage');
    DOM.canvas = $('#game');
    DOM.loading = $('#loading');
    DOM.loadingBar = $('.loading-bar i');
    DOM.loadingText = $('.loading-text');
    DOM.startScreen = $('#startScreen');
    DOM.startBtn = $('#startBtn');
    DOM.soundToggle = $('#soundToggle');
    DOM.soundToggleText = $('#soundToggleText');
    DOM.muteBtn = $('#muteBtn');
    DOM.helpBtn = $('#helpBtn');
    DOM.hud = $('#hud');
    DOM.progressPct = $('#progressPct');
    DOM.progressFill = $('#progressFill');
    DOM.progressBubble = $('#progressBubble');
    DOM.tutorial = $('#tutorial');
    DOM.tutorialOk = $('#tutorialOk');
    DOM.tutorialClose = $('#tutorialClose');
    DOM.gestureHint = $('#gestureHint');
    DOM.backHint = $('#backHint');
    DOM.hintBar = $('#hintBar');
    DOM.rotateBtns = $('#rotateBtns');
    DOM.rotateLeft = $('#rotateLeft');
    DOM.rotateRight = $('#rotateRight');
    DOM.completeScreen = $('#completeScreen');
    DOM.finishFlash = $('#finishFlash');
    DOM.againBtn = $('#againBtn');
    DOM.shareBtn = $('#shareBtn');
    DOM.homeBtn = $('#homeBtn');
    DOM.shareModal = $('#shareModal');
    DOM.shareClose = $('#shareClose');
    DOM.shareImg = $('#shareImg');
    DOM.downloadBtn = $('#downloadBtn');
    DOM.nativeShareBtn = $('#nativeShareBtn');
    DOM.toast = $('#toast');
    DOM.debugPanel = $('#debugPanel');
    DOM.debugZones = $('#debugZones');
    DOM.debugFill = $('#debugFill');
    DOM.debugInfo = $('#debugInfo');
    stage = DOM.stage; canvas = DOM.canvas; ctx = DOM.canvas.getContext('2d');
  }

  function gestureEl() { if (!DOM.gestureHint) DOM.gestureHint = document.getElementById('gestureHint'); return DOM.gestureHint; }
  function backHintEl() { if (!DOM.backHint) DOM.backHint = document.getElementById('backHint'); return DOM.backHint; }

  // ---------------------------------------------------------------- init
  function init() {
    cacheDom();
    bindUI();
    bindStageInput();
    preventNativeGestures();
    G.debug = /(?:\?|&)debug(?:=|&|$)/.test(location.search);
    if (G.debug) { DOM.debugPanel.hidden = false; }
    applyMuteUI();
    window.addEventListener('resize', onResize, { passive: true });
    window.addEventListener('orientationchange', onResize, { passive: true });
    loadAssets(function (p) {
      if (DOM.loadingBar) DOM.loadingBar.style.width = Math.round(p * 100) + '%';
    }).then(function () {
      computeLayout();
      G.aimTarget = { x: W * 0.5, y: H * 0.55 };
      G.aim = { x: G.aimTarget.x, y: G.aimTarget.y };
      frontRig = new BoboView('front', ASSETS.front, META.front, ASSETS.mudFront, 20260501, false, 'center', 'none');
      sideRightRig = new BoboView('sideRight', ASSETS.sideRight, META.sideRight, ASSETS.mudFront, 771203, false, 'left', 'right');
      sideLeftRig = new BoboView('sideLeft', ASSETS.sideLeft, META.sideLeft, ASSETS.mudFront, 771204, false, 'right', 'left');
      backRig = new BoboView('back', ASSETS.back, META.back, ASSETS.mudBack, 19870815, true, 'none', 'none');
      G.state = 'start';
      updateStageClass();
      initAmbient();
      DOM.loadingText.textContent = '卜卜准备好啦';
      setTimeout(function () { DOM.loading.classList.add('hide'); }, 350);
      requestAnimationFrame(loop);
    }).catch(function (err) {
      console.error(err);
      DOM.loadingText.textContent = '图片加载失败，请刷新重试';
      DOM.loading.classList.add('error');
    });
  }

  function updateStageClass() {
    DOM.stage.classList.toggle('is-start', G.state === 'start');
    DOM.stage.classList.toggle('is-playing', G.state === 'playing');
    DOM.stage.classList.toggle('is-done', G.state === 'done');
  }

  function applyMuteUI() {
    if (!DOM.muteBtn) return;
    DOM.muteBtn.classList.toggle('muted', audio.muted);
    DOM.soundToggle.classList.toggle('off', audio.muted);
    DOM.soundToggle.setAttribute('aria-pressed', String(!audio.muted));
    DOM.soundToggleText.textContent = audio.muted ? '声音已关闭' : '声音已开启';
  }

  function toggleMute() {
    audio.setMuted(!audio.muted);
    applyMuteUI();
    if (!audio.muted) { audio.click(); showToast('声音已开启'); }
    else showToast('已静音');
  }

  // ---------------------------------------------------------------- UI events
  function bindUI() {
    DOM.startBtn.addEventListener('click', function (e) {
      e.stopPropagation();
      audio.start();
      startPlaying();
    });
    DOM.soundToggle.addEventListener('click', function (e) { e.stopPropagation(); toggleMute(); });
    DOM.muteBtn.addEventListener('click', function (e) { e.stopPropagation(); toggleMute(); });
    DOM.helpBtn.addEventListener('click', function (e) {
      e.stopPropagation();
      if (G.state === 'playing') showTutorial(true);
    });
    DOM.tutorialOk.addEventListener('click', function (e) { e.stopPropagation(); dismissTutorial(); });
    DOM.tutorialClose.addEventListener('click', function (e) { e.stopPropagation(); dismissTutorial(); });
    DOM.againBtn.addEventListener('click', function (e) { e.stopPropagation(); restartGame(); });
    DOM.shareBtn.addEventListener('click', function (e) { e.stopPropagation(); openShare(); });
    DOM.homeBtn.addEventListener('click', function (e) { e.stopPropagation(); goHome(); });
    DOM.shareClose.addEventListener('click', function (e) { e.stopPropagation(); closeShare(); });
    DOM.shareModal.querySelector('.share-backdrop').addEventListener('click', closeShare);
    DOM.downloadBtn.addEventListener('click', function (e) { e.stopPropagation(); downloadShare(); });
    DOM.nativeShareBtn.addEventListener('click', function (e) { e.stopPropagation(); nativeShare(); });
    function bindRotate(btn, dir) {
      btn.addEventListener('pointerdown', function (e) {
        e.preventDefault(); e.stopPropagation();
        G.rotateHold = dir;
        G.rotateDownAt = G.time;
        G.rotateDownYaw = G.yaw;
        try { btn.setPointerCapture(e.pointerId); } catch (err) {}
        if (G.state === 'playing') markTurn();
      });
      btn.addEventListener('pointerup', function (e) {
        e.preventDefault(); e.stopPropagation();
        var tap = (G.time - G.rotateDownAt) < 0.28;
        G.rotateHold = 0;
        G.snapAt = G.time + 0.2;
        if (tap && G.state === 'playing') {
          // a quick click advances exactly one 90° face
          var step = Math.PI / 2;
          var base = Math.round(normAngle(G.rotateDownYaw) / step) * step;
          G.yaw = normAngle(base + dir * step);
          G.snapAt = G.time + 0.45;
          markTurn();
        }
      });
      ['pointercancel', 'pointerleave'].forEach(function (ev) {
        btn.addEventListener(ev, function () { G.rotateHold = 0; G.snapAt = G.time + 0.2; });
      });
    }
    bindRotate(DOM.rotateLeft, -1);
    bindRotate(DOM.rotateRight, 1);
    if (window.matchMedia && window.matchMedia('(pointer:fine)').matches) {
      DOM.rotateBtns.classList.add('show');
    }
    if (G.debug) {
      DOM.debugZones.addEventListener('change', function () { G.debugZones = DOM.debugZones.checked; });
      DOM.debugFill.addEventListener('click', debugFinish);
    }
    document.addEventListener('keydown', function (e) {
      if (e.key === 'ArrowLeft' || e.key === 'a' || e.key === 'A') { G.keyRotate = -1; if (G.state === 'playing') markTurn(); }
      else if (e.key === 'ArrowRight' || e.key === 'd' || e.key === 'D') { G.keyRotate = 1; if (G.state === 'playing') markTurn(); }
      else if (e.key === 'm' || e.key === 'M') { toggleMute(); }
      else if (e.key === 'Escape') { closeShare(); }
    });
    document.addEventListener('keyup', function (e) {
      if (['ArrowLeft', 'ArrowRight', 'a', 'A', 'd', 'D'].indexOf(e.key) >= 0) { G.keyRotate = 0; G.snapAt = G.time + 0.2; }
    });
  }

  function showToast(text) {
    if (!DOM.toast) return;
    DOM.toast.textContent = text;
    DOM.toast.classList.add('show');
    clearTimeout(showToast._t);
    showToast._t = setTimeout(function () { DOM.toast.classList.remove('show'); }, 1900);
  }

  // ---------------------------------------------------------------- tutorial
  function showTutorial(force) {
    if (G.state !== 'playing') return;
    if (!force && G.tutorialSeen) return;
    DOM.tutorial.classList.add('show');
    DOM.tutorial.setAttribute('aria-hidden', 'false');
    updateTutorialRows();
    if (!G.usedTurn) {
      var gh = gestureEl(); if (gh) gh.classList.add('show');
    }
    clearTimeout(G.tutorialTimer);
    G.tutorialTimer = setTimeout(function () {
      if (G.state === 'playing') dismissTutorial(true);
    }, 22000);
  }

  function updateTutorialRows() {
    var w = DOM.tutorial.querySelector('[data-tut="water"]');
    var t = DOM.tutorial.querySelector('[data-tut="turn"]');
    if (w) w.classList.toggle('done', G.usedWater);
    if (t) t.classList.toggle('done', G.usedTurn);
    if (G.usedWater && G.usedTurn) {
      clearTimeout(G.tutorialHideTimer);
      G.tutorialHideTimer = setTimeout(function () { dismissTutorial(true); }, 800);
    }
  }

  function dismissTutorial(auto) {
    DOM.tutorial.classList.remove('show');
    DOM.tutorial.setAttribute('aria-hidden', 'true');
    var gh = gestureEl(); if (gh) gh.classList.remove('show');
    G.tutorialSeen = true;
    clearTimeout(G.tutorialTimer);
  }

  function markWater() {
    if (G.usedWater) return;
    G.usedWater = true;
    updateTutorialRows();
  }

  function markTurn() {
    if (G.usedTurn) return;
    G.usedTurn = true;
    var gh = gestureEl(); if (gh) gh.classList.remove('show');
    updateTutorialRows();
    var bh = backHintEl(); if (bh) bh.classList.remove('show');
  }

  // ---------------------------------------------------------------- game flow
  function startPlaying() {
    if (G.state === 'playing') return;
    audio.start();
    resetWorld();
    G.state = 'playing';
    G.startAt = now() / 1000;
    G.elapsed = 0;
    G.displayProgress = 0;
    G.progress = 0;
    G.gunAlpha = 0;
    G.completeShown = false;
    DOM.completeScreen.classList.remove('show');
    DOM.completeScreen.setAttribute('aria-hidden', 'true');
    closeShare(true);
    updateStageClass();
    updateProgressUI(0);
    if (!G.tutorialSeen) {
      showTutorial();
    } else {
      DOM.tutorial.classList.remove('show');
      var gh = gestureEl(); if (gh) gh.classList.remove('show');
    }
    spawnSplashAt(L.tubCx, L.waterY, 18 * L.scale, true);
    audio.splash(0.4);
  }

  function restartGame() {
    if (G.state === 'playing') return;
    audio.start();
    resetWorld();
    G.state = 'playing';
    G.startAt = now() / 1000;
    G.elapsed = 0;
    G.gunAlpha = 0;
    G.completeShown = false;
    DOM.completeScreen.classList.remove('show');
    DOM.completeScreen.setAttribute('aria-hidden', 'true');
    closeShare(true);
    updateStageClass();
    updateProgressUI(0);
    if (!G.tutorialSeen) showTutorial();
    spawnSplashAt(L.tubCx, L.waterY, 16 * L.scale, true);
    audio.splash(0.3);
  }

  function goHome() {
    G.state = 'start';
    resetWorld();
    G.elapsed = 0;
    G.gunAlpha = 0;
    DOM.completeScreen.classList.remove('show');
    DOM.completeScreen.setAttribute('aria-hidden', 'true');
    closeShare(true);
    DOM.tutorial.classList.remove('show');
    var gh = gestureEl(); if (gh) gh.classList.remove('show');
    var bh = backHintEl(); if (bh) bh.classList.remove('show');
    audio.water(false);
    updateStageClass();
  }

  function resetWorld() {
    G.yaw = 0;
    G.yawVel = 0;
    G.lastYaw = 0;
    G.rotating = false;
    G.mouseRotate = false;
    G.spraySuppressed = false;
    G.spraying = false;
    G.usedWater = false;
    G.usedTurn = false;
    G.completeShown = false;
    G.doneAt = 0;
    G.doneBounce = 0;
    G.aimVisible = false;
    G.aimTarget = { x: W * 0.5, y: H * 0.55 };
    G.aim = { x: G.aimTarget.x, y: G.aimTarget.y };
    G.gunAlpha = 0;
    G.waterFade = 0;
    G.progress = 0;
    G.displayProgress = 0;
    G.lastSample = 0;
    G.lastProgressAt = 0;
    G.lastProgressValue = 0;
    G.backHintCooldown = 0;
    G.zoneDirtyHint = 0;
    G.sparkleAt = 0;
    G.shareBlob = null;
    G.shareUrl = null;
    G.shareCanvas = null;
    pointers.clear();
    G.drops.length = 0;
    G.drips.length = 0;
    G.mudParticles.length = 0;
    G.sparkles.length = 0;
    G.splashes.length = 0;
    initAmbient();
    if (frontRig) frontRig.buildMud();
    if (sideRightRig) sideRightRig.buildMud();
    if (sideLeftRig) sideLeftRig.buildMud();
    if (backRig) backRig.buildMud();
    G.rotating = false;
    updateProgressUI(0);
    var bh = backHintEl(); if (bh) bh.classList.remove('show');
  }

  function finishGame() {
    if (G.state !== 'playing') return;
    G.state = 'done';
    G.progress = 1;
    G.displayProgress = 1;
    updateProgressUI(1);
    [frontRig, sideRightRig, sideLeftRig, backRig].forEach(function (r) { if (r) r.mudCtx.clearRect(0, 0, r.w, r.h); });
    G.spraying = false;
    G.spraySuppressed = true;
    audio.water(false);
    audio.chime();
    for (var i = 0; i < 3; i++) {
      (function (n) { setTimeout(function () { audio.bounce(n); }, 380 + n * 210); })(i);
    }
    G.doneAt = now() / 1000;
    G.doneBounce = 0;
    G.aimVisible = true;
    updateStageClass();
    DOM.hintBar.style.opacity = '0';
    DOM.tutorial.classList.remove('show');
    var gh = gestureEl(); if (gh) gh.classList.remove('show');
    var bh = backHintEl(); if (bh) bh.classList.remove('show');
    G.gunAlpha = 1;
    spawnSparkleBurst(L.tubCx, L.bodyCy, L.bodyW * 0.55, 34);
    spawnSparkleBurst(L.tubCx, L.bodyCy - L.bodyW * 0.12, L.bodyW * 0.5, 18);
    if (DOM.finishFlash) {
      DOM.finishFlash.classList.remove('show');
      void DOM.finishFlash.offsetWidth;
      DOM.finishFlash.classList.add('show');
    }
    setTimeout(function () {
      if (G.state !== 'done') return;
      showComplete();
    }, 1200);
  }

  function showComplete() {
    if (G.completeShown) return;
    G.completeShown = true;
    DOM.completeScreen.classList.add('show');
    DOM.completeScreen.setAttribute('aria-hidden', 'false');
    updateProgressUI(1);
  }

  function openShare() {
    if (G.state !== 'done') return;
    try {
      var canvasCard = createShareCard();
      G.shareCanvas = canvasCard;
      if (G.shareUrl) URL.revokeObjectURL(G.shareUrl);
      canvasCard.toBlob(function (blob) {
        if (!blob) { showToast('生成分享图失败'); return; }
        G.shareBlob = blob;
        G.shareUrl = URL.createObjectURL(blob);
        DOM.shareImg.src = G.shareUrl;
        DOM.shareModal.classList.add('open');
        DOM.shareModal.setAttribute('aria-hidden', 'false');
        if (!navigator.share || !navigator.canShare) DOM.nativeShareBtn.style.display = 'none';
      }, 'image/png');
    } catch (err) {
      console.error(err);
      showToast('生成分享图失败');
    }
  }

  function closeShare(silent) {
    if (!DOM.shareModal) return;
    DOM.shareModal.classList.remove('open');
    DOM.shareModal.setAttribute('aria-hidden', 'true');
    if (!silent) { /* keep object URL for re-open */ }
  }

  function downloadShare() {
    if (!G.shareUrl) { showToast('分享图还没准备好'); return; }
    var a = document.createElement('a');
    a.href = G.shareUrl;
    a.download = 'bobo-bath-time.png';
    document.body.appendChild(a);
    a.click();
    setTimeout(function () { a.remove(); }, 500);
    showToast('图片已保存到相册/下载');
  }

  function nativeShare() {
    if (!G.shareBlob) { showToast('分享图还没准备好'); return; }
    try {
      var file = new File([G.shareBlob], 'bobo-bath-time.png', { type: 'image/png' });
      if (navigator.canShare && navigator.canShare({ files: [file] }) && navigator.share) {
        navigator.share({
          files: [file],
          title: '卜卜洗澡啦！',
          text: '我帮卜卜洗得干干净净～'
        }).catch(function () {});
      } else {
        downloadShare();
      }
    } catch (err) {
      downloadShare();
    }
  }

  function debugFinish() {
    if (!frontRig || !backRig) return;
    [frontRig, sideRightRig, sideLeftRig, backRig].forEach(function (r) { if (r) r.mudCtx.clearRect(0, 0, r.w, r.h); });
    frontRig.sample(); sideRightRig.sample(); sideLeftRig.sample(); backRig.sample();
    G.progress = 1;
    finishGame();
  }


  // ---------------------------------------------------------------- stage input
  function isUiEvent(e) {
    var el = e.target;
    if (!el || !el.closest) return false;
    return !!el.closest('button, .tutorial, .complete-card, .share-card, .share-modal, .screen, .debug-panel');
  }

  function pointerList() {
    var arr = [];
    pointers.forEach(function (p) { arr.push(p); });
    return arr;
  }

  function averageX() {
    var arr = pointerList();
    if (!arr.length) return 0;
    var s = 0;
    for (var i = 0; i < arr.length; i++) s += arr[i].x;
    return s / arr.length;
  }

  function bindStageInput() {
    stage.addEventListener('pointerdown', onPointerDown, { passive: false });
    stage.addEventListener('pointermove', onPointerMove, { passive: false });
    stage.addEventListener('pointerup', onPointerUp, { passive: false });
    stage.addEventListener('pointercancel', onPointerUp, { passive: false });
    stage.addEventListener('pointerleave', function (e) {
      if (e.pointerType === 'mouse' && !G.spraying) G.aimVisible = false;
    }, { passive: true });
    stage.addEventListener('wheel', function (e) {
      if (G.state !== 'playing' || isUiEvent(e)) return;
      var d = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : (e.shiftKey ? e.deltaY : 0);
      if (d) {
        e.preventDefault();
        G.yaw = normAngle(G.yaw + d * 0.0026);
      G.snapAt = G.time + 0.4;
        G.yawVel = 0;
        markTurn();
      }
    }, { passive: false });
    stage.addEventListener('contextmenu', function (e) { e.preventDefault(); }, { passive: false });
    stage.addEventListener('touchstart', function (e) {
      if (isUiEvent(e)) return;
      G.lastPointerType = 'touch';
    }, { passive: true });
    stage.addEventListener('touchmove', function (e) {
      if (isUiEvent(e)) return;
      if (e.cancelable) e.preventDefault();
    }, { passive: false });
  }

  function preventNativeGestures() {
    document.addEventListener('gesturestart', function (e) { e.preventDefault(); }, { passive: false });
    document.addEventListener('gesturechange', function (e) { e.preventDefault(); }, { passive: false });
    document.addEventListener('gestureend', function (e) { e.preventDefault(); }, { passive: false });
    document.addEventListener('dblclick', function (e) { if (!isUiEvent(e)) e.preventDefault(); }, { passive: false });
    window.addEventListener('contextmenu', function (e) {
      if (e.target && e.target.closest && e.target.closest('#stage')) e.preventDefault();
    }, { passive: false });
  }

  function onPointerDown(e) {
    if (G.state !== 'playing') return;
    if (isUiEvent(e)) return;
    if (e.cancelable) e.preventDefault();
    G.lastPointerType = e.pointerType || 'touch';
    try { stage.setPointerCapture(e.pointerId); } catch (err) {}
    var x = clamp(e.clientX - stage.getBoundingClientRect().left, 0, W);
    var y = clamp(e.clientY - stage.getBoundingClientRect().top, 0, H);
    G.aimTarget.x = x; G.aimTarget.y = y;
    G.aim.x = x; G.aim.y = y;
    G.aimVisible = true;
    pointers.set(e.pointerId, { x: x, y: y, t: now() });
    if (pointers.size === 1) {
      G.spraySuppressed = false;
      if (e.pointerType === 'mouse' && (e.button === 2 || e.shiftKey)) {
        G.mouseRotate = true;
        G.rotateStartX = x;
        G.rotateStartYaw = G.yaw;
        G.sprayPending = false;
      } else {
        G.sprayPending = true;
        G.sprayPendingAt = now() + 45;
      }
    } else if (pointers.size === 2) {
      G.sprayPending = false;
      G.spraying = false;
      G.rotating = true;
      G.mouseRotate = false;
      G.spraySuppressed = true;
      G.rotateStartX = averageX();
      G.rotateStartYaw = G.yaw;
      G.yawVel = 0;
      G.snapAt = G.time + 0.18;
      audio.water(false);
    }
  }

  function onPointerMove(e) {
    var rect = stage.getBoundingClientRect();
    var x = clamp(e.clientX - rect.left, 0, W);
    var y = clamp(e.clientY - rect.top, 0, H);
    var p = pointers.get(e.pointerId);
    if (!p) {
      if (e.pointerType === 'mouse' && G.state === 'playing' && !isUiEvent(e)) {
        G.aimTarget.x = x; G.aimTarget.y = y;
        G.aimVisible = true;
      }
      return;
    }
    if (e.cancelable) e.preventDefault();
    var oldX = p.x;
    p.x = x; p.y = y; p.t = now();
    G.aimTarget.x = x; G.aimTarget.y = y;
    if (pointers.size >= 2) {
      if (!G.rotating) {
        G.rotating = true;
        G.rotateStartX = averageX();
        G.rotateStartYaw = G.yaw;
      }
      var avg = averageX();
      var dx = avg - G.rotateStartX;
      G.yaw = normAngle(G.rotateStartYaw + dx * 0.021);
      if (Math.abs(dx) > 5) markTurn();
      G.aimVisible = false;
      G.spraying = false;
      G.sprayPending = false;
      audio.water(false);
    } else if (pointers.size === 1) {
      if (G.mouseRotate) {
        var d = x - oldX;
        if (G.rotateStartX == null) { G.rotateStartX = x; G.rotateStartYaw = G.yaw; }
        G.yaw = normAngle(G.yaw + d * 0.012);
        G.snapAt = G.time + 0.18;
        if (Math.abs(d) > 1) markTurn();
        G.aimVisible = false;
      } else if (!G.spraySuppressed) {
        G.aim.x = x; G.aim.y = y;
      }
    }
  }

  function onPointerUp(e) {
    if (!pointers.has(e.pointerId)) return;
    pointers.delete(e.pointerId);
    if (pointers.size === 0) {
      G.spraying = false;
      G.sprayPending = false;
      G.rotating = false;
      G.mouseRotate = false;
      G.spraySuppressed = false;
      G.yawVel = 0;
      G.snapAt = G.time + 0.18;
      audio.water(false);
      if (G.lastPointerType === 'mouse') {
        setTimeout(function () { if (!G.spraying && pointers.size === 0) G.aimVisible = false; }, 900);
      } else {
        G.aimVisible = false;
      }
    } else if (pointers.size === 1) {
      G.spraying = false;
      G.sprayPending = false;
      G.rotating = false;
      G.spraySuppressed = true;
      audio.water(false);
      var arr = pointerList();
      G.rotateStartX = arr[0].x;
      G.rotateStartYaw = G.yaw;
    }
  }

  // ---------------------------------------------------------------- helpers
  function bodyAnim() {
    var t = G.time;
    var bob = Math.sin(t * 1.55) * 1.3 * L.scale;
    var sway = Math.sin(t * 0.68) * 0.006 + clamp(G.yawVel * 0.006, -0.03, 0.03);
    var breath = 1 + Math.sin(t * 1.6) * 0.004;
    var hop = 0;
    var squash = 0;
    if (G.state === 'done') {
      var d = Math.max(0, t - G.doneAt);
      hop = -Math.abs(Math.sin(d * 7.4)) * 14 * L.scale * Math.exp(-d * 0.55);
      squash = Math.sin(d * 15.2) * 0.022 * Math.exp(-d * 0.85);
      if (d > 3.2) { hop = 0; squash = 0; }
    }
    return { bob: bob, sway: sway, breath: breath, hop: hop, sy: breath + squash };
  }

  function rigScale(rig) { return L.bodyW / (2 * rig.meta.rx); }

  function screenToLocal(rig, sx, sy) {
    var a = bodyAnim();
    var scale = rigScale(rig);
    var dx = sx - L.tubCx;
    var dy = sy - (L.bodyCy + a.bob + a.hop);
    var c = Math.cos(-a.sway), s = Math.sin(-a.sway);
    var rx = dx * c - dy * s;
    var ry = dx * s + dy * c;
    return { x: rx / (scale * a.sy) + rig.meta.cx, y: ry / (scale * a.sy) + rig.meta.cy };
  }

  function viewWeights() {
    var t = normAngle(G.yaw);
    var defs = [
      { key: 'front', rig: frontRig, angle: 0 },
      { key: 'sideRight', rig: sideRightRig, angle: Math.PI / 2 },
      { key: 'back', rig: backRig, angle: Math.PI },
      { key: 'sideLeft', rig: sideLeftRig, angle: Math.PI * 1.5 }
    ];
    var sum = 0;
    for (var i = 0; i < defs.length; i++) {
      var d = Math.abs(shortAngle(t - defs[i].angle));
      var w = 1 - smoothstep(0.34, 0.98, d);
      defs[i].w = w;
      sum += w;
    }
    if (sum < 0.001) { defs[0].w = 1; sum = 1; }
    for (var j = 0; j < defs.length; j++) defs[j].w /= sum;
    return defs;
  }

  function activeRig() {
    if (!frontRig) return null;
    if (G.lastStableView === 'sideRight') return sideRightRig;
    if (G.lastStableView === 'sideLeft') return sideLeftRig;
    if (G.lastStableView === 'back') return backRig;
    return frontRig;
  }

  function updateLastView() {
    var defs = viewWeights();
    var best = defs[0];
    for (var i = 1; i < defs.length; i++) if (defs[i].w > best.w) best = defs[i];
    if (best.w > 0.42) G.lastStableView = best.key;
  }

  function updateGunTransform() {
    var dx = G.aim.x - L.gunPivotX;
    var dy = G.aim.y - L.gunPivotY;
    var target = Math.atan2(dy, dx);
    target = clamp(target, -Math.PI + 0.22, -0.22);
    var diff = Math.atan2(Math.sin(target - G.gunAngle), Math.cos(target - G.gunAngle));
    G.gunAngle += diff * 0.18;
    var recoil = G.spraying ? (2.6 * L.scale + Math.sin(G.time * 40) * 0.8) : 0;
    var len = 104 * L.scale - recoil;
    G.nozzle.x = L.gunPivotX + Math.cos(G.gunAngle) * len;
    G.nozzle.y = L.gunPivotY + Math.sin(G.gunAngle) * len;
  }

  function updateProgressUI(p) {
    var pct = Math.round(clamp(p, 0, 1) * 100);
    if (DOM.progressPct.textContent !== pct + '%') DOM.progressPct.textContent = pct + '%';
    var w = (clamp(p, 0, 1) * 100).toFixed(2) + '%';
    if (DOM.progressFill.style.width !== w) DOM.progressFill.style.width = w;
    if (DOM.progressBubble.style.left !== w) DOM.progressBubble.style.left = w;
    DOM.progressPct.style.color = p >= 0.995 ? '#b64e2c' : '';
  }

  function sampleProgress(force) {
    if (!frontRig || !backRig) return;
    // Four faces, exactly 25% each. A face counts as done at 90% surface
    // cleanliness; the last specks are force-cleared when all four are done.
    var rigs = [frontRig, sideRightRig, backRig, sideLeftRig];
    var sum = 0, done = 0;
    for (var i = 0; i < rigs.length; i++) {
      if (!rigs[i]) continue;
      rigs[i].sample();
      var face = clamp(rigs[i].progress / 0.90, 0, 1);
      sum += face;
      if (face >= 0.999) done++;
    }
    var raw = clamp(sum / 4, 0, 1);
    if (done === 4 || raw >= 0.995) {
      G.progress = 1;
      finishGame();
    } else {
      G.progress = raw;
    }
    G.lastProgressAt = G.time;
    G.lastProgressValue = G.progress;
  }

  function maybeHints() {
    if (G.state !== 'playing') return;
    if (DOM.tutorial.classList.contains('show')) return;
    if (G.elapsed > 15 && !G.usedTurn && G.time - G.lastBackHint > 16 && G.rotateHold === 0) {
      if (!G.tutorialSeen) {
        var gh = gestureEl(); if (gh) gh.classList.add('show');
      }
      G.lastBackHint = G.time;
    }
    if (G.elapsed > 18 && frontRig && backRig) {
      var frontP = frontRig.progress;
      var backP = backRig.progress;
      if (frontP > 0.28 && backP < frontP - 0.26 && G.time - G.lastBackHint > 17) {
        var nearFront = Math.min(normAngle(G.yaw), TAU - normAngle(G.yaw)) < 1.1;
        if (nearFront && !G.rotating) {
          var bh = backHintEl(); if (bh) bh.classList.add('show');
          G.lastBackHint = G.time;
          clearTimeout(G.backHintTimer);
          G.backHintTimer = setTimeout(function () { var bh = backHintEl(); if (bh) bh.classList.remove('show'); }, 5200);
        }
      }
    }
  }

  // ---------------------------------------------------------------- particles
  function pushCap(arr, max) { while (arr.length > max) arr.shift(); }

  function spawnWater(x, y, n, scale) {
    scale = scale || 1;
    for (var i = 0; i < n; i++) {
      G.drops.push({
        x: x + rand(-8, 8) * scale,
        y: y + rand(-8, 8) * scale,
        vx: rand(-120, 120) * scale,
        vy: rand(-210, -20) * scale,
        g: 780,
        life: rand(0.3, 0.7),
        max: 0,
        size: rand(1.2, 3.6) * scale,
        rot: rand(0, TAU),
        kind: 'water'
      });
    }
    pushCap(G.drops, 320);
  }

  function spawnMud(x, y, n, scale, strength) {
    scale = scale || 1;
    for (var i = 0; i < n; i++) {
      var chunk = Math.random() < 0.22;
      G.mudParticles.push({
        x: x + rand(-10, 10) * scale,
        y: y + rand(-10, 10) * scale,
        vx: rand(-140, 140) * scale,
        vy: rand(-180, 10) * scale,
        g: 820,
        life: rand(0.45, 1.15),
        max: 0,
        size: (chunk ? rand(4, 9) : rand(1.5, 4.2)) * scale,
        rot: rand(0, TAU),
        vr: rand(-8, 8),
        chunk: chunk,
        shade: rand(0.72, 1.05)
      });
    }
    pushCap(G.mudParticles, 220);
  }

  function spawnSparkleBurst(x, y, radius, n) {
    for (var i = 0; i < n; i++) {
      var a = rand(0, TAU), r = rand(0, radius);
      G.sparkles.push({
        x: x + Math.cos(a) * r,
        y: y + Math.sin(a) * r * 0.8,
        vx: rand(-30, 30),
        vy: rand(-60, -5),
        life: rand(0.7, 1.8),
        max: 1.8,
        size: rand(1.5, 4.5),
        rot: rand(0, TAU),
        vr: rand(-3, 3),
        color: Math.random() < 0.5 ? '255,235,170' : '190,245,248'
      });
    }
    pushCap(G.sparkles, 180);
  }

  function spawnSplashAt(x, y, size, big) {
    G.splashes.push({ x: x, y: y, life: big ? 0.7 : 0.38, max: big ? 0.7 : 0.38, size: size, big: !!big });
    pushCap(G.splashes, 30);
  }

  function initAmbient() {
    G.bubbles.length = 0;
    G.foam.length = 0;
    if (!frontRig) return;
    for (var i = 0; i < 22; i++) {
      G.bubbles.push({
        x: rand(-1, 1),
        y: rand(-1, 1),
        r: rand(2, 8),
        speed: rand(4, 14),
        phase: rand(0, TAU),
        alpha: rand(0.25, 0.65)
      });
    }
    for (var j = 0; j < 18; j++) {
      var fx = Math.random() * 1.0 - 0.5;
      var fy = -10 + Math.pow(Math.random(), 0.8) * 16;
      var fr = rand(3, 10) * (fy < -28 ? 1.15 : 1.0);
      G.foam.push({
        x: fx,
        y: fy,
        r: fr,
        phase: rand(0, TAU),
        alpha: rand(0.4, 0.9)
      });
    }
  }

  function updateParticles(dt) {
    var i, p;
    for (i = G.drops.length - 1; i >= 0; i--) {
      p = G.drops[i]; p.life -= dt; p.vy += p.g * dt; p.x += p.vx * dt; p.y += p.vy * dt;
      if (p.life <= 0 || p.y > H + 40) G.drops.splice(i, 1);
    }
    for (i = G.mudParticles.length - 1; i >= 0; i--) {
      p = G.mudParticles[i]; p.life -= dt; p.vy += p.g * dt; p.x += p.vx * dt; p.y += p.vy * dt; p.rot += p.vr * dt;
      if (p.life <= 0 || p.y > H + 50) G.mudParticles.splice(i, 1);
    }
    for (i = G.sparkles.length - 1; i >= 0; i--) {
      p = G.sparkles[i]; p.life -= dt; p.vy += 32 * dt; p.x += p.vx * dt; p.y += p.vy * dt; p.rot += p.vr * dt;
      if (p.life <= 0) G.sparkles.splice(i, 1);
    }
    for (i = G.drips.length - 1; i >= 0; i--) {
      p = G.drips[i]; p.life -= dt; p.vy += 34 * dt; p.y += p.vy * dt;
      if (p.life <= 0 || p.y > L.bodyBottom + 12 * L.scale) G.drips.splice(i, 1);
    }
    for (i = G.splashes.length - 1; i >= 0; i--) {
      G.splashes[i].life -= dt;
      if (G.splashes[i].life <= 0) G.splashes.splice(i, 1);
    }
    for (i = 0; i < G.bubbles.length; i++) {
      var b = G.bubbles[i];
      b.phase += dt * 1.2;
      b.y -= b.speed * dt / 100;
      if (b.y < -1.2) { b.y = 1.1; b.x = rand(-1, 1); b.r = rand(2, 8); }
    }
  }

  function fadeWetAll(dt) {
    if (!frontRig || !backRig) return;
    if (G.time - (G.lastWetFade || 0) < 0.08) return;
    G.lastWetFade = G.time;
    frontRig.fadeWet(0.08);
    backRig.fadeWet(0.08);
  }

  function loop(t) {
    if (!G.lastFrame) G.lastFrame = t;
    var dt = (t - G.lastFrame) / 1000;
    G.lastFrame = t;
    if (dt > 0.05) dt = 0.05;
    if (dt < 0) dt = 0;
    G.time = t / 1000;
    if (G.state === 'playing' || G.state === 'done') {
      if (G.state === 'playing') G.elapsed += dt;
      update(dt);
    } else {
      updateIdle(dt);
    }
    render(G.time);
    requestAnimationFrame(loop);
  }

  function updateIdle(dt) {
    updateGunTransform();
    G.gunAlpha = lerp(G.gunAlpha, 0, 0.1);
    updateParticles(dt);
    if (frontRig) frontRig.fadeWet(0.05);
    if (backRig) backRig.fadeWet(0.05);
  }

  function update(dt) {
    G.aim.x = G.aimTarget.x;
    G.aim.y = G.aimTarget.y;
    if (G.rotateHold !== 0 && G.state === 'playing') {
      G.yaw = normAngle(G.yaw + G.rotateHold * 1.9 * dt);
      markTurn();
    }
    if (G.keyRotate !== 0 && G.state === 'playing') {
      G.yaw = normAngle(G.yaw + G.keyRotate * 1.6 * dt);
    }
    if (G.yawVel !== 0 && pointers.size === 0 && !G.rotating && G.state === 'playing') {
      G.yaw = normAngle(G.yaw + G.yawVel * dt);
      G.yawVel *= Math.pow(0.035, dt);
      if (Math.abs(G.yawVel) < 0.01) G.yawVel = 0;
    }
    if (G.state === 'playing' && pointers.size === 0 && !G.rotating && G.rotateHold === 0 && G.keyRotate === 0 && G.time > G.snapAt) {
      var snapStep = Math.PI / 2;
      var snapTarget = Math.round(normAngle(G.yaw) / snapStep) * snapStep;
      var snapDiff = shortAngle(snapTarget - G.yaw);
      if (Math.abs(snapDiff) < 0.004) G.yaw = normAngle(snapTarget);
      else G.yaw = normAngle(G.yaw + snapDiff * Math.min(1, dt * 10));
    }

    updateLastView();

    if (G.state === 'done') {
      var dd = G.time - G.doneAt;
      if (dd < 2.1) {
        G.yaw = normAngle(G.yaw + shortAngle(-G.yaw) * Math.min(1, dt * 3.6));
      }
      G.gunAlpha = lerp(G.gunAlpha, 0, 0.09);
      G.spraying = false;
      G.sprayPending = false;
      audio.water(false);
      if (G.time - G.sparkleAt > 0.16 && dd < 3.2) {
        G.sparkleAt = G.time;
        spawnSparkleBurst(L.tubCx + rand(-L.bodyW * 0.35, L.bodyW * 0.35), L.bodyCy + rand(-L.bodyW * 0.35, L.bodyW * 0.25), L.bodyW * 0.2, 2);
      }
    } else {
      if (G.sprayPending && pointers.size === 1 && now() >= G.sprayPendingAt && !G.spraySuppressed) {
        G.sprayPending = false;
        G.spraying = true;
        markWater();
        audio.water(true);
      }
      G.gunAlpha = lerp(G.gunAlpha, 1, 0.09);
    }

    updateGunTransform();

    if (G.spraying && G.state === 'playing') {
      G.waterFade = 1;
      var rig = activeRig();
      if (rig) {
        var local = screenToLocal(rig, G.aim.x, G.aim.y);
        var scale = rigScale(rig);
        var assist = 1;
        if (G.elapsed > 35) assist += clamp((G.elapsed - 35) / 25, 0, 1) * 1.0;
        var brush = (34 * L.scale * assist) / scale;
        var strength = 0.085 * clamp(dt * 60, 0.3, 2) * (1 + (assist - 1) * 0.5);
        G.aimOnBobo = rig.hit(local.x, local.y);
        if (G.aimOnBobo) {
          var before = rig.wash(local.x, local.y, brush, strength);
          if (before > 0.02) {
            var n = before > 0.3 ? 2 : 1;
            spawnMud(G.aim.x, G.aim.y, n, L.scale, before);
            spawnWater(G.aim.x, G.aim.y, 2, L.scale);
            spawnSplashAt(G.aim.x, G.aim.y, rand(15, 26) * L.scale, false);
            if (Math.random() < 0.09 && G.drips.length < 22) {
              G.drips.push({ x: G.aim.x + rand(-9, 9) * L.scale, y: G.aim.y + rand(-4, 6) * L.scale, vy: rand(5, 15) * L.scale, life: rand(0.9, 1.7), max: 1.7, size: rand(1.4, 3.2) * L.scale });
            }
            if (before > 0.12) audio.plink();
          }
        } else {
          G.aimOnBobo = false;
          spawnWater(G.aim.x, G.aim.y, 1, L.scale);
        }
        if (Math.random() < 0.6) spawnWater(G.aim.x, G.aim.y, 1, L.scale);
      }
    } else {
      G.waterFade = Math.max(0, G.waterFade - dt * 4.2);
    }

    if (G.state === 'playing') {
      if (G.time - G.lastSample > 0.12) {
        G.lastSample = G.time;
        sampleProgress(false);
      }
      G.displayProgress = lerp(G.displayProgress, G.progress, 0.22);
      updateProgressUI(G.displayProgress);
      maybeHints();
      if (G.elapsed > 48 && G.progress < 0.92) {
        var af = 0.0028 * clamp(dt * 60, 0.2, 2);
        frontRig.fadeMud(af * 0.55);
        backRig.fadeMud(af * 0.45);
      }
    } else {
      G.displayProgress = lerp(G.displayProgress, 1, 0.12);
      updateProgressUI(G.displayProgress);
    }

    updateParticles(dt);
    fadeWetAll(dt);
  }

  BoboView.prototype.fadeMud = function (amount) {
    var c = this.mudCtx;
    c.save();
    c.globalCompositeOperation = 'destination-out';
    c.fillStyle = 'rgba(0,0,0,' + clamp(amount, 0, 0.1) + ')';
    c.fillRect(0, 0, this.w, this.h);
    c.restore();
  };

  function sizeStage() {
    if (window.innerWidth >= 700 && window.innerHeight >= 560) {
      var maxH = window.innerHeight - 32;
      var h = Math.min(maxH, 1040);
      var w = h * BG.w / BG.h;
      if (w > window.innerWidth - 32) {
        w = window.innerWidth - 32;
        h = w * BG.h / BG.w;
      }
      stage.style.width = Math.round(w) + 'px';
      stage.style.height = Math.round(h) + 'px';
    } else {
      stage.style.width = '';
      stage.style.height = '';
    }
  }

  function drawWater(t) {
    if (window.__hideWater) return;
    var cx = L.tubCx, cy = L.waterY;
    var rx = L.rimW * 0.405, ry = L.rimW * 0.058;
    ctx.save();
    ctx.beginPath();
    ctx.ellipse(cx, cy, rx, ry, 0, 0, TAU);
    ctx.clip();
    var g = ctx.createLinearGradient(0, cy - ry, 0, cy + ry);
    g.addColorStop(0, 'rgba(44,70,65,.20)');
    g.addColorStop(0.45, 'rgba(25,52,51,.30)');
    g.addColorStop(1, 'rgba(12,32,32,.46)');
    ctx.fillStyle = g;
    ctx.fillRect(cx - rx, cy - ry, rx * 2, ry * 2);
    for (var i = 0; i < 6; i++) {
      var ph = t * 0.55 + i * 1.35;
      var gx = cx + Math.sin(ph) * rx * 0.55;
      var gy = cy + Math.cos(ph * 0.8) * ry * 0.45;
      var gw = (18 + (i % 3) * 12) * L.scale;
      ctx.strokeStyle = 'rgba(235,255,250,' + (0.06 + 0.04 * (i % 2)) + ')';
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.ellipse(gx, gy, gw, 1.4, 0, 0, TAU);
      ctx.stroke();
    }
    ctx.restore();
    ctx.save();
    ctx.strokeStyle = 'rgba(240,255,250,.16)';
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.ellipse(cx, cy, rx * 0.98, ry * 0.95, 0, Math.PI * 0.04, Math.PI * 0.96);
    ctx.stroke();
    ctx.restore();
  }

  function drawAmbientBack(t) {
    if (window.__hideAmbient) return;
    var cx = L.tubCx, cy = L.waterY;
    var rx = L.rimW * 0.39, ry = L.rimW * 0.055;
    ctx.save();
    ctx.beginPath();
    ctx.ellipse(cx, cy, rx, ry, 0, 0, TAU);
    ctx.clip();
    for (var i = 0; i < G.bubbles.length; i++) {
      var b = G.bubbles[i];
      var x = cx + b.x * rx * 0.9;
      var y = cy + b.y * ry * 0.9 - ((t * b.speed * 0.01) % (ry * 1.8));
      var r = b.r * L.scale * 0.7;
      ctx.globalAlpha = b.alpha * 0.55;
      ctx.fillStyle = '#e8ffff';
      ctx.beginPath(); ctx.arc(x, y, r, 0, TAU); ctx.fill();
      ctx.globalAlpha = b.alpha * 0.45;
      ctx.fillStyle = 'rgba(255,255,255,.9)';
      ctx.beginPath(); ctx.arc(x - r * 0.3, y - r * 0.3, r * 0.32, 0, TAU); ctx.fill();
    }
    ctx.restore();
  }

  function drawShadow() {
    var a = bodyAnim();
    ctx.save();
    ctx.translate(L.tubCx, L.bodyBottom + 2 * L.scale + a.hop * 0.25);
    ctx.scale(1, 0.22);
    var r = L.bodyW * 0.58;
    var g = ctx.createRadialGradient(0, 0, 1, 0, 0, r);
    g.addColorStop(0, 'rgba(20,25,22,.34)');
    g.addColorStop(0.55, 'rgba(20,25,22,.18)');
    g.addColorStop(1, 'rgba(20,25,22,0)');
    ctx.fillStyle = g;
    ctx.beginPath(); ctx.arc(0, 0, r, 0, TAU); ctx.fill();
    ctx.restore();
  }

  function drawPlushBase() {
    if (window.__hideBase) return;
    if (!ASSETS.plush) return;
    var a = bodyAnim();
    var w = L.bodyW * 0.30;
    var h = L.bodyW * 0.292;
    ctx.save();
    ctx.translate(L.tubCx, L.bodyCy + a.bob + a.hop);
    ctx.rotate(a.sway);
    ctx.scale(1, a.sy);
    ctx.beginPath();
    ctx.ellipse(0, 0, w, h, 0, 0, TAU);
    ctx.clip();
    var s = Math.max((w * 2) / ASSETS.plush.width, (h * 2) / ASSETS.plush.height) * 1.1;
    ctx.drawImage(ASSETS.plush, -w * 1.05, -h * 1.15, ASSETS.plush.width * s, ASSETS.plush.height * s);
    var g = ctx.createRadialGradient(-w * 0.32, -h * 0.35, w * 0.1, 0, 0, w * 1.2);
    g.addColorStop(0, 'rgba(255,210,150,.10)');
    g.addColorStop(0.55, 'rgba(100,35,10,.02)');
    g.addColorStop(1, 'rgba(72,22,5,.30)');
    ctx.fillStyle = g;
    ctx.fillRect(-w, -h, w * 2, h * 2);
    ctx.restore();
  }

  function drawRig(rig, alpha) {
    if (!rig || alpha <= 0.005) return;
    var a = bodyAnim();
    var scale = rigScale(rig);
    ctx.save();
    ctx.translate(L.tubCx, L.bodyCy + a.bob + a.hop);
    ctx.rotate(a.sway);
    ctx.scale(1, a.sy);
    rig.draw(ctx, 0, 0, scale, alpha);
    ctx.restore();
  }

  function drawBobo() {
    var defs = viewWeights();
    var by = {};
    for (var di = 0; di < defs.length; di++) by[defs[di].key] = defs[di].w;
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, W, L.rimScreen.y + L.rimScreen.h + 1);
    ctx.clip();
    drawRig(backRig, by.back || 0);
    drawRig(sideLeftRig, by.sideLeft || 0);
    drawRig(sideRightRig, by.sideRight || 0);
    if (!window.__hideFront) drawRig(frontRig, by.front || 0);
    var a = bodyAnim();
    ctx.save();
    ctx.translate(L.tubCx, L.bodyCy + a.bob + a.hop);
    ctx.rotate(a.sway);
    ctx.scale(1, a.sy);
    if (!window.__hideBodyShade) {
    ctx.beginPath();
    ctx.ellipse(0, 0, L.bodyW * 0.497, L.bodyW * 0.484, 0, 0, TAU);
    ctx.clip();
    var g = ctx.createRadialGradient(-L.bodyW * 0.25, -L.bodyW * 0.28, L.bodyW * 0.05, 0, 0, L.bodyW * 0.62);
    g.addColorStop(0, 'rgba(255,232,190,.10)');
    g.addColorStop(0.58, 'rgba(120,58,24,0)');
    g.addColorStop(1, 'rgba(74,25,8,.16)');
    ctx.fillStyle = g;
    ctx.fillRect(-L.bodyW, -L.bodyW, L.bodyW * 2, L.bodyW * 2);
    ctx.strokeStyle = 'rgba(255,231,190,.12)';
    ctx.lineWidth = 3 * L.scale;
    ctx.beginPath();
    ctx.arc(0, 0, L.bodyW * 0.475, Math.PI * 0.72, Math.PI * 1.18);
    ctx.stroke();
    }
    ctx.restore();
    ctx.restore();
  }

  function drawRim() {
    if (!ASSETS.rim) return;
    var r = L.rimScreen;
    // contact shadow where the plush disappears behind the tub edge
    ctx.save();
    var sy = L.rimTop - 26 * L.scale;
    var sg = ctx.createLinearGradient(0, sy, 0, L.rimTop + 4 * L.scale);
    sg.addColorStop(0, 'rgba(54,35,22,0)');
    sg.addColorStop(1, 'rgba(54,35,22,.30)');
    ctx.fillStyle = sg;
    ctx.fillRect(L.tubCx - L.bodyW * 0.53, sy, L.bodyW * 1.06, 30 * L.scale);
    ctx.restore();
    ctx.drawImage(ASSETS.rim, r.x, r.y, r.w, r.h);
  }

  function drawFoam(t) {
    if (window.__hideFoam) return;
    if (!frontRig) return;
    var cx = L.tubCx;
    var y = L.rimTop - 1 * L.scale;
    var halfW = L.bodyW * 0.52;
    ctx.save();
    var g = ctx.createLinearGradient(0, y - 18 * L.scale, 0, y + 18 * L.scale);
    g.addColorStop(0, 'rgba(255,255,252,0)');
    g.addColorStop(0.45, 'rgba(255,255,252,.40)');
    g.addColorStop(1, 'rgba(255,255,252,0)');
    ctx.fillStyle = g;
    ctx.fillRect(cx - halfW, y - 18 * L.scale, halfW * 2, 36 * L.scale);
    for (var i = 0; i < G.foam.length; i++) {
      var f = G.foam[i];
      var bx = cx + f.x * L.bodyW * 1.02;
      var by = y + f.y * L.scale + Math.sin(t * 1.9 + f.phase) * 1.6;
      var r = f.r * L.scale;
      ctx.globalAlpha = f.alpha * 0.42;
      ctx.fillStyle = '#fffdf7';
      ctx.beginPath(); ctx.arc(bx, by, r, 0, TAU); ctx.fill();
      ctx.globalAlpha = f.alpha * 0.42;
      ctx.fillStyle = 'rgba(255,255,255,.96)';
      ctx.beginPath(); ctx.arc(bx - r * 0.3, by - r * 0.32, r * 0.34, 0, TAU); ctx.fill();
      ctx.globalAlpha = f.alpha * 0.2;
      ctx.strokeStyle = 'rgba(124,170,166,.8)';
      ctx.lineWidth = 0.8;
      ctx.beginPath(); ctx.arc(bx, by, r * 0.9, 0.2, Math.PI * 0.9); ctx.stroke();
    }
    ctx.globalAlpha = 1;
    ctx.restore();
  }

  function drawDrops() {
    for (var i = 0; i < G.drops.length; i++) {
      var p = G.drops[i];
      var a = clamp(p.life / 0.35, 0, 1);
      ctx.globalAlpha = a * 0.9;
      ctx.fillStyle = 'rgba(228,252,255,.92)';
      ctx.beginPath();
      ctx.ellipse(p.x, p.y, p.size * 0.7, p.size * 1.25, Math.atan2(p.vy, p.vx) + Math.PI / 2, 0, TAU);
      ctx.fill();
      ctx.globalAlpha = a * 0.55;
      ctx.fillStyle = 'rgba(255,255,255,.95)';
      ctx.beginPath(); ctx.arc(p.x - p.size * 0.18, p.y - p.size * 0.3, p.size * 0.26, 0, TAU); ctx.fill();
    }
    ctx.globalAlpha = 1;
  }

  function drawMudParticles() {
    for (var i = 0; i < G.mudParticles.length; i++) {
      var p = G.mudParticles[i];
      var a = clamp(p.life / 0.4, 0, 1);
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.rotate(p.rot);
      ctx.globalAlpha = a * 0.92;
      ctx.fillStyle = p.chunk ? 'rgba(74,46,27,.95)' : 'rgba(100,64,37,.9)';
      var s = p.size;
      ctx.beginPath();
      if (p.chunk) {
        ctx.moveTo(-s * 0.7, -s * 0.2);
        ctx.quadraticCurveTo(-s * 0.5, -s * 0.9, s * 0.1, -s * 0.6);
        ctx.quadraticCurveTo(s * 0.9, -s * 0.3, s * 0.55, s * 0.4);
        ctx.quadraticCurveTo(s * 0.1, s * 0.85, -s * 0.45, s * 0.35);
        ctx.closePath();
      } else {
        ctx.ellipse(0, 0, s, s * 0.8, 0, 0, TAU);
      }
      ctx.fill();
      ctx.globalAlpha = a * 0.6;
      ctx.fillStyle = 'rgba(160,115,74,.7)';
      ctx.beginPath(); ctx.arc(-s * 0.18, -s * 0.22, s * 0.25, 0, TAU); ctx.fill();
      ctx.restore();
    }
    ctx.globalAlpha = 1;
  }

  function drawDrips() {
    for (var i = 0; i < G.drips.length; i++) {
      var p = G.drips[i];
      var a = clamp(p.life / 0.5, 0, 1) * 0.7;
      ctx.save();
      ctx.globalAlpha = a;
      var g = ctx.createLinearGradient(p.x, p.y - p.size, p.x, p.y + p.size * 2);
      g.addColorStop(0, 'rgba(255,255,255,.9)');
      g.addColorStop(0.55, 'rgba(205,246,252,.55)');
      g.addColorStop(1, 'rgba(160,225,235,.12)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.ellipse(p.x, p.y, p.size * 0.72, p.size * 1.45, 0, 0, TAU);
      ctx.fill();
      ctx.fillStyle = 'rgba(255,255,255,.9)';
      ctx.beginPath(); ctx.arc(p.x - p.size * 0.2, p.y - p.size * 0.35, p.size * 0.28, 0, TAU); ctx.fill();
      ctx.restore();
    }
  }

  function drawSplashes() {
    for (var i = 0; i < G.splashes.length; i++) {
      var s = G.splashes[i];
      var k = 1 - s.life / s.max;
      var a = (1 - k) * (s.big ? 0.5 : 0.65);
      var r = s.size * (0.6 + k * 1.3);
      ctx.save();
      var g = ctx.createRadialGradient(s.x, s.y, 1, s.x, s.y, r);
      g.addColorStop(0, 'rgba(255,255,255,' + (a * 0.6) + ')');
      g.addColorStop(0.55, 'rgba(196,243,250,' + (a * 0.24) + ')');
      g.addColorStop(1, 'rgba(196,243,250,0)');
      ctx.fillStyle = g;
      ctx.beginPath(); ctx.arc(s.x, s.y, r, 0, TAU); ctx.fill();
      ctx.strokeStyle = 'rgba(232,255,255,' + (a * 0.55) + ')';
      ctx.lineWidth = 1.2 * L.scale;
      ctx.beginPath(); ctx.ellipse(s.x, s.y + r * 0.15, r * 0.9, r * 0.32, 0, 0, TAU); ctx.stroke();
      ctx.restore();
    }
  }

  function drawJet(t) {
    if (!G.nozzle || G.waterFade < 0.02) return;
    if (G.state !== 'playing' && G.state !== 'done') return;
    var sx = G.nozzle.x, sy = G.nozzle.y;
    var ex = G.aim.x, ey = G.aim.y;
    if (dist(sx, sy, ex, ey) < 22) { ex += 10; ey -= 10; }
    var dx = ex - sx, dy = ey - sy;
    var c1x = sx + dx * 0.22, c1y = sy + dy * 0.22 - 56 * L.scale;
    var c2x = sx + dx * 0.64, c2y = sy + dy * 0.64 - 52 * L.scale;
    var N = 24;
    var left = [], right = [], pts = [];
    for (var i = 0; i <= N; i++) {
      var u = i / N;
      var iu = 1 - u;
      var px = iu * iu * iu * sx + 3 * iu * iu * u * c1x + 3 * iu * u * u * c2x + u * u * u * ex;
      var py = iu * iu * iu * sy + 3 * iu * iu * u * c1y + 3 * iu * u * u * c2y + u * u * u * ey;
      var tx = iu * iu * (c1x - sx) * 3 + iu * u * (c2x - c1x) * 6 + u * u * (ex - c2x) * 3;
      var ty = iu * iu * (c1y - sy) * 3 + iu * u * (c2y - c1y) * 6 + u * u * (ey - c2y) * 3;
      var len = Math.sqrt(tx * tx + ty * ty) || 1;
      var nx = -ty / len, ny = tx / len;
      var wave = Math.sin(u * 17 + t * 16) * 1.6 * L.scale * (0.4 + u * 0.6);
      var width = (4.8 + u * 11.5) * L.scale;
      pts.push({ x: px, y: py, nx: nx, ny: ny, u: u });
      left.push({ x: px + nx * (width + wave), y: py + ny * (width + wave) });
      right.push({ x: px - nx * (width - wave * 0.7), y: py - ny * (width - wave * 0.7) });
    }
    var alpha = G.waterFade * (G.spraying ? 1 : 0.55);
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.strokeStyle = 'rgba(162,230,240,.10)';
    ctx.lineWidth = 24 * L.scale;
    ctx.lineCap = 'round';
    ctx.beginPath();
    for (var j = 0; j < pts.length; j++) { if (j === 0) ctx.moveTo(pts[j].x, pts[j].y); else ctx.lineTo(pts[j].x, pts[j].y); }
    ctx.stroke();
    var grad = ctx.createLinearGradient(sx, sy, ex, ey);
    grad.addColorStop(0, 'rgba(214,250,255,.16)');
    grad.addColorStop(0.55, 'rgba(204,246,252,.30)');
    grad.addColorStop(1, 'rgba(235,255,255,.46)');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.moveTo(left[0].x, left[0].y);
    for (var k = 1; k < left.length; k++) ctx.lineTo(left[k].x, left[k].y);
    for (var m = right.length - 1; m >= 0; m--) ctx.lineTo(right[m].x, right[m].y);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,.62)';
    ctx.lineWidth = 3.0 * L.scale;
    ctx.beginPath();
    for (var q = 0; q < pts.length; q++) { if (q === 0) ctx.moveTo(pts[q].x, pts[q].y); else ctx.lineTo(pts[q].x, pts[q].y); }
    ctx.stroke();
    ctx.setLineDash([7 * L.scale, 17 * L.scale]);
    ctx.lineDashOffset = -t * 240 * L.scale;
    ctx.strokeStyle = 'rgba(255,255,255,.8)';
    ctx.lineWidth = 1.2 * L.scale;
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.globalAlpha = alpha * 0.85;
    for (var d = 0; d < 9; d++) {
      var idx = Math.floor(((t * 0.55 + d * 0.17) % 1) * N);
      var pp = pts[idx];
      var rr = rand(1, 2.6) * L.scale;
      ctx.fillStyle = 'rgba(255,255,255,.9)';
      ctx.beginPath(); ctx.arc(pp.x + rand(-4, 4) * L.scale, pp.y + rand(-4, 4) * L.scale, rr, 0, TAU); ctx.fill();
    }
    ctx.globalAlpha = 1;
    ctx.restore();
    if (G.aimOnBobo) drawImpactSplash(ex, ey, alpha, t);
    else drawWallSplash(ex, ey, alpha, t);
  }

  function drawWallSplash(x, y, alpha, t) {
    ctx.save();
    var r = (12 + Math.sin(t * 21) * 2) * L.scale;
    var g = ctx.createRadialGradient(x, y, 1, x, y, r * 1.7);
    g.addColorStop(0, 'rgba(245,255,252,' + (0.22 * alpha) + ')');
    g.addColorStop(0.55, 'rgba(205,238,235,' + (0.09 * alpha) + ')');
    g.addColorStop(1, 'rgba(205,238,235,0)');
    ctx.fillStyle = g;
    ctx.beginPath(); ctx.arc(x, y, r * 1.7, 0, TAU); ctx.fill();
    ctx.strokeStyle = 'rgba(235,255,250,' + (0.28 * alpha) + ')';
    ctx.lineWidth = 1.1 * L.scale;
    ctx.beginPath(); ctx.ellipse(x, y + r * 0.35, r * 1.25, r * 0.38, 0, 0, TAU); ctx.stroke();
    ctx.restore();
  }

  function drawImpactSplash(x, y, alpha, t) {
    ctx.save();
    var r = (18 + Math.sin(t * 23) * 3) * L.scale;
    var g = ctx.createRadialGradient(x, y, 1, x, y, r * 1.6);
    g.addColorStop(0, 'rgba(255,255,255,' + (0.44 * alpha) + ')');
    g.addColorStop(0.4, 'rgba(206,248,255,' + (0.22 * alpha) + ')');
    g.addColorStop(1, 'rgba(206,248,255,0)');
    ctx.fillStyle = g;
    ctx.beginPath(); ctx.arc(x, y, r * 1.6, 0, TAU); ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,' + (0.55 * alpha) + ')';
    ctx.lineWidth = 1.2 * L.scale;
    ctx.beginPath();
    ctx.ellipse(x, y + r * 0.18, r * (0.9 + Math.sin(t * 18) * 0.05), r * 0.35, 0, 0, TAU);
    ctx.stroke();
    ctx.restore();
  }

  function drawGun(t) {
    if (window.__hideGun) return;
    if (G.gunAlpha < 0.01) return;
    var S = L.scale * 1.12;
    var px = L.gunPivotX, py = L.gunPivotY;
    var ang = G.gunAngle;
    var recoil = G.spraying ? (2.4 + Math.sin(t * 34) * 0.8) : 0;

    // hose behind the grip
    var gripX = px + 7 * S, gripY = py + 52 * S;
    ctx.save();
    ctx.globalAlpha = G.gunAlpha * 0.95;
    ctx.strokeStyle = 'rgba(169,72,46,.95)';
    ctx.lineWidth = 13 * S;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(gripX, gripY);
    ctx.bezierCurveTo(gripX + 38 * S, gripY + 24 * S, px + 60 * S, H - 2 * S, W + 44 * S, H + 22 * S);
    ctx.stroke();
    ctx.strokeStyle = 'rgba(255,190,150,.20)';
    ctx.lineWidth = 4 * S;
    ctx.stroke();
    ctx.restore();

    // contact shadow
    ctx.save();
    ctx.globalAlpha = G.gunAlpha * 0.24;
    var sg = ctx.createRadialGradient(px - 16 * S, py + 36 * S, 2, px - 16 * S, py + 36 * S, 64 * S);
    sg.addColorStop(0, 'rgba(20,18,14,.55)');
    sg.addColorStop(1, 'rgba(20,18,14,0)');
    ctx.fillStyle = sg;
    ctx.beginPath(); ctx.ellipse(px - 16 * S, py + 36 * S, 64 * S, 22 * S, 0, 0, TAU); ctx.fill();
    ctx.restore();

    // fixed grip
    ctx.save();
    ctx.globalAlpha = G.gunAlpha;
    ctx.translate(px, py);
    ctx.rotate(0.06);
    ctx.scale(S, S);
    var gg = ctx.createLinearGradient(-12, 6, 18, 60);
    gg.addColorStop(0, '#46544c');
    gg.addColorStop(0.55, '#2a352f');
    gg.addColorStop(1, '#171f1c');
    ctx.fillStyle = gg;
    roundRect(ctx, -12, 4, 28, 55, 12); ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,.13)'; ctx.lineWidth = 1.3; ctx.stroke();
    ctx.fillStyle = 'rgba(0,0,0,.22)';
    roundRect(ctx, -7, 12, 6, 34, 3); ctx.fill();
    ctx.fillStyle = 'rgba(255,255,255,.16)';
    ctx.beginPath(); ctx.arc(8, 16, 2.1, 0, TAU); ctx.fill();
    ctx.beginPath(); ctx.arc(8, 34, 2.1, 0, TAU); ctx.fill();
    // trigger guard
    ctx.strokeStyle = 'rgba(35,44,39,.92)';
    ctx.lineWidth = 3.4;
    ctx.beginPath(); ctx.arc(22, 9, 18, -0.15, Math.PI * 0.72); ctx.stroke();
    // trigger
    ctx.fillStyle = '#141a17';
    roundRect(ctx, 18, -2, 7, 15, 3.5); ctx.fill();
    // brass hose fitting
    ctx.fillStyle = '#b98b4a';
    roundRect(ctx, -2, 54, 18, 12, 5); ctx.fill();
    ctx.restore();

    // rotating sprayer body and water tank
    ctx.save();
    ctx.globalAlpha = G.gunAlpha;
    ctx.translate(px, py);
    ctx.rotate(ang);
    ctx.scale(S, S);
    ctx.translate(-recoil, 0);
    // main body
    var bodyGrad = ctx.createLinearGradient(-18, -34, 36, 10);
    bodyGrad.addColorStop(0, '#a9e4d6');
    bodyGrad.addColorStop(0.38, '#65b4a6');
    bodyGrad.addColorStop(1, '#2b6b64');
    ctx.fillStyle = bodyGrad;
    roundRect(ctx, -22, -32, 100, 40, 16); ctx.fill();
    ctx.strokeStyle = 'rgba(15,47,42,.5)'; ctx.lineWidth = 2; ctx.stroke();
    // body top highlight
    ctx.strokeStyle = 'rgba(236,255,249,.6)'; ctx.lineWidth = 2.4;
    ctx.beginPath(); ctx.moveTo(-14, -24); ctx.quadraticCurveTo(20, -29, 66, -24); ctx.stroke();
    // seam near the grip
    ctx.strokeStyle = 'rgba(20,61,55,.35)'; ctx.lineWidth = 1.6;
    ctx.beginPath(); ctx.moveTo(-10, 2); ctx.lineTo(74, 2); ctx.stroke();
    // pump cap
    ctx.fillStyle = '#1e4d47';
    roundRect(ctx, 20, -42, 30, 11, 5); ctx.fill();
    ctx.fillStyle = 'rgba(255,255,255,.22)';
    roundRect(ctx, 24, -39, 22, 3, 2); ctx.fill();
    // water tank
    var tank = ctx.createLinearGradient(12, 4, 48, 40);
    tank.addColorStop(0, 'rgba(190,241,248,.82)');
    tank.addColorStop(0.45, 'rgba(104,201,218,.72)');
    tank.addColorStop(1, 'rgba(55,144,166,.8)');
    ctx.fillStyle = tank;
    roundRect(ctx, 8, 3, 48, 36, 13); ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,.45)'; ctx.lineWidth = 1.2; ctx.stroke();
    // tank water level
    ctx.save();
    roundRect(ctx, 8, 3, 48, 36, 13);
    ctx.clip();
    ctx.fillStyle = 'rgba(72,184,205,.55)';
    ctx.fillRect(10, 20, 44, 20);
    ctx.strokeStyle = 'rgba(226,255,255,.55)'; ctx.lineWidth = 1.4;
    ctx.beginPath(); ctx.moveTo(12, 20); ctx.quadraticCurveTo(32, 17, 54, 20); ctx.stroke();
    ctx.restore();
    // tank highlight
    ctx.fillStyle = 'rgba(255,255,255,.35)';
    roundRect(ctx, 14, 8, 8, 22, 4); ctx.fill();
    // tank neck
    ctx.fillStyle = '#2b6b64';
    roundRect(ctx, 22, -2, 18, 8, 4); ctx.fill();
    // small white droplet mark
    ctx.fillStyle = 'rgba(255,252,240,.78)';
    ctx.beginPath();
    ctx.moveTo(59, -21);
    ctx.quadraticCurveTo(64, -15, 61, -12);
    ctx.quadraticCurveTo(56, -12, 56, -17);
    ctx.quadraticCurveTo(56, -19, 59, -21);
    ctx.fill();
    // metal collar
    ctx.fillStyle = '#3f7069';
    roundRect(ctx, 66, -25, 10, 31, 4); ctx.fill();
    ctx.strokeStyle = 'rgba(220,255,248,.3)'; ctx.lineWidth = 1; ctx.stroke();
    // brass barrel
    var brass = ctx.createLinearGradient(76, -22, 106, 2);
    brass.addColorStop(0, '#f2d391');
    brass.addColorStop(0.4, '#c79a4f');
    brass.addColorStop(1, '#8a5c2c');
    ctx.fillStyle = brass;
    roundRect(ctx, 76, -16, 24, 22, 8); ctx.fill();
    ctx.fillStyle = '#6b4922';
    roundRect(ctx, 98, -12, 8, 14, 4); ctx.fill();
    ctx.fillStyle = 'rgba(37,56,52,.9)';
    ctx.beginPath(); ctx.ellipse(104, -5, 3.0, 5.4, 0, 0, TAU); ctx.fill();
    // trigger guard / trigger in front of the body
    ctx.strokeStyle = 'rgba(28,38,33,.95)';
    ctx.lineWidth = 4.2;
    ctx.beginPath(); ctx.arc(23, 10, 19, 0.1, Math.PI * 0.78); ctx.stroke();
    ctx.fillStyle = '#141a17';
    roundRect(ctx, 18, -2, 8, 16, 3.5); ctx.fill();
    ctx.restore();

    // nozzle glint
    if (G.spraying) {
      ctx.save();
      ctx.globalAlpha = 0.5 + Math.sin(t * 25) * 0.15;
      var ng = ctx.createRadialGradient(G.nozzle.x, G.nozzle.y, 1, G.nozzle.x, G.nozzle.y, 22 * S);
      ng.addColorStop(0, 'rgba(224,255,255,.85)');
      ng.addColorStop(0.4, 'rgba(170,235,245,.28)');
      ng.addColorStop(1, 'rgba(170,235,245,0)');
      ctx.fillStyle = ng;
      ctx.beginPath(); ctx.arc(G.nozzle.x, G.nozzle.y, 22 * S, 0, TAU); ctx.fill();
      ctx.restore();
    }
  }

  function drawReticle() {
    if (G.state !== 'playing' || !G.aimVisible) return;
    var rig = activeRig();
    var over = false;
    if (rig) {
      var local = screenToLocal(rig, G.aim.x, G.aim.y);
      over = rig.hit(local.x, local.y);
    }
    var c = over ? 'rgba(157,240,232,.92)' : 'rgba(255,250,238,.78)';
    var r = 12 * L.scale;
    ctx.save();
    ctx.translate(G.aim.x, G.aim.y);
    ctx.strokeStyle = c;
    ctx.lineWidth = 1.5;
    ctx.globalAlpha = 0.85;
    ctx.beginPath(); ctx.arc(0, 0, r, 0, TAU); ctx.stroke();
    for (var i = 0; i < 4; i++) {
      var a = i * Math.PI / 2 + Math.PI / 4;
      ctx.beginPath();
      ctx.moveTo(Math.cos(a) * (r + 2), Math.sin(a) * (r + 2));
      ctx.lineTo(Math.cos(a) * (r + 5), Math.sin(a) * (r + 5));
      ctx.stroke();
    }
    ctx.fillStyle = c;
    ctx.beginPath(); ctx.arc(0, 0, 2.1, 0, TAU); ctx.fill();
    ctx.restore();
  }

  function drawSparkles() {
    for (var i = 0; i < G.sparkles.length; i++) {
      var p = G.sparkles[i];
      var a = clamp(p.life / 0.6, 0, 1);
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.rotate(p.rot);
      ctx.globalAlpha = a * 0.9;
      ctx.fillStyle = 'rgba(' + p.color + ',.95)';
      var s = p.size;
      ctx.beginPath();
      ctx.moveTo(0, -s * 2.2);
      ctx.quadraticCurveTo(s * 0.3, -s * 0.3, s * 2.2, 0);
      ctx.quadraticCurveTo(s * 0.3, s * 0.3, 0, s * 2.2);
      ctx.quadraticCurveTo(-s * 0.3, s * 0.3, -s * 2.2, 0);
      ctx.quadraticCurveTo(-s * 0.3, -s * 0.3, 0, -s * 2.2);
      ctx.fill();
      ctx.restore();
    }
    ctx.globalAlpha = 1;
  }

  function drawDebug() {
    if (!G.debug || !G.debugZones || !frontRig) return;
    var rig = activeRig();
    var a = bodyAnim();
    var scale = rigScale(rig);
    ctx.save();
    ctx.translate(L.tubCx, L.bodyCy + a.bob + a.hop);
    ctx.rotate(a.sway);
    ctx.scale(1, a.sy);
    ctx.strokeStyle = 'rgba(255,255,0,.8)';
    ctx.lineWidth = 2;
    ctx.strokeRect(-rig.meta.cx * scale, -rig.meta.cy * scale, rig.w * scale, rig.h * scale);
    ctx.beginPath();
    ctx.moveTo(0, -rig.meta.ry * scale);
    ctx.lineTo(0, rig.meta.ry * scale);
    ctx.moveTo(-rig.meta.rx * scale, 0);
    ctx.lineTo(rig.meta.rx * scale, 0);
    ctx.stroke();
    ctx.restore();
    DOM.debugInfo.textContent = 'F ' + Math.round(frontRig.progress * 100) + '% B ' + Math.round(backRig.progress * 100) + '% yaw ' + Math.round(normAngle(G.yaw) * 57.3) + '°';
  }

  function render(t) {
    ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
    ctx.clearRect(0, 0, W, H);
    ctx.drawImage(bgCanvas, 0, 0, W, H);
    drawWater(t);
    drawShadow();
    if (!window.__hideBobo) drawBobo();
    drawRim();
    drawFoam(t);
    drawDrips();
    drawMudParticles();
    drawDrops();
    drawSplashes();
    drawJet(t);
    drawGun(t);
    drawReticle();
    drawSparkles();
    drawDebug();
  }

  // ---------------------------------------------------------------- share card
  function drawCardBobo(c2d, cx, cy, bodyW, muddy, after) {
    var m = META.front;
    var scale = bodyW / (2 * m.rx);
    var iw = m.w * scale, ih = m.h * scale;
    var ix = cx - m.cx * scale;
    var iy = cy - m.cy * scale;
    var bodyBottom = cy + m.ry * scale;
    // soft shadow
    c2d.save();
    c2d.translate(cx, bodyBottom + 8);
    c2d.scale(1, 0.22);
    var sh = c2d.createRadialGradient(0, 0, 1, 0, 0, bodyW * 0.58);
    sh.addColorStop(0, 'rgba(57,38,22,.30)');
    sh.addColorStop(1, 'rgba(57,38,22,0)');
    c2d.fillStyle = sh;
    c2d.beginPath(); c2d.arc(0, 0, bodyW * 0.58, 0, TAU); c2d.fill();
    c2d.restore();
    c2d.drawImage(ASSETS.front, ix, iy, iw, ih);
    if (muddy && frontRig && frontRig.initialMud) {
      c2d.drawImage(frontRig.initialMud, ix, iy, iw, ih);
    }
    // foam base hides the photographed bottom edge
    c2d.save();
    var fy = bodyBottom - 4;
    var fg = c2d.createRadialGradient(cx, fy, 1, cx, fy, bodyW * 0.56);
    fg.addColorStop(0, 'rgba(255,255,255,.94)');
    fg.addColorStop(0.55, 'rgba(255,252,243,.75)');
    fg.addColorStop(1, 'rgba(255,252,243,0)');
    c2d.fillStyle = fg;
    c2d.beginPath(); c2d.ellipse(cx, fy, bodyW * 0.56, bodyW * 0.11, 0, 0, TAU); c2d.fill();
    for (var i = 0; i < 7; i++) {
      var bx = cx + (i - 3) * bodyW * 0.12 + (i % 2 ? 4 : -4);
      var by = fy - 3 + (i % 3) * 3;
      var br = bodyW * (0.025 + (i % 3) * 0.012);
      c2d.fillStyle = 'rgba(255,255,255,.9)';
      c2d.beginPath(); c2d.arc(bx, by, br, 0, TAU); c2d.fill();
    }
    c2d.restore();
    if (after) {
      for (var s = 0; s < 9; s++) {
        var a = s * 2.4 + 0.4;
        var rr = bodyW * (0.55 + (s % 3) * 0.06);
        var sx = cx + Math.cos(a) * rr;
        var sy = cy + Math.sin(a) * rr * 0.8;
        var ss = 3 + (s % 3) * 2;
        c2d.save();
        c2d.translate(sx, sy);
        c2d.rotate(a);
        c2d.fillStyle = s % 2 ? 'rgba(255,226,156,.9)' : 'rgba(195,245,248,.9)';
        c2d.beginPath();
        c2d.moveTo(0, -ss * 2.1);
        c2d.quadraticCurveTo(ss * 0.3, -ss * 0.3, ss * 2.1, 0);
        c2d.quadraticCurveTo(ss * 0.3, ss * 0.3, 0, ss * 2.1);
        c2d.quadraticCurveTo(-ss * 0.3, ss * 0.3, -ss * 2.1, 0);
        c2d.quadraticCurveTo(-ss * 0.3, -ss * 0.3, 0, -ss * 2.1);
        c2d.fill();
        c2d.restore();
      }
    }
  }

  function createShareCard() {
    var cw = 1080, ch = 1440;
    var c = document.createElement('canvas');
    c.width = cw; c.height = ch;
    var x = c.getContext('2d');
    // background
    var s = Math.max(cw / ASSETS.bath.width, ch / ASSETS.bath.height);
    var bw = ASSETS.bath.width * s, bh = ASSETS.bath.height * s;
    x.drawImage(ASSETS.bath, (cw - bw) / 2, (ch - bh) / 2 - 40, bw, bh);
    var overlay = x.createLinearGradient(0, 0, 0, ch);
    overlay.addColorStop(0, 'rgba(43,31,21,.35)');
    overlay.addColorStop(0.3, 'rgba(43,31,21,.12)');
    overlay.addColorStop(1, 'rgba(43,31,21,.42)');
    x.fillStyle = overlay;
    x.fillRect(0, 0, cw, ch);

    // cream panel
    x.save();
    x.shadowColor = 'rgba(31,23,15,.25)';
    x.shadowBlur = 34;
    x.shadowOffsetY = 14;
    roundRect(x, 54, 54, cw - 108, ch - 108, 40);
    x.fillStyle = 'rgba(255,249,238,.96)';
    x.fill();
    x.restore();
    x.save();
    roundRect(x, 54, 54, cw - 108, ch - 108, 40);
    x.strokeStyle = 'rgba(255,255,255,.8)';
    x.lineWidth = 2;
    x.stroke();
    x.restore();

    // header
    x.textAlign = 'center';
    x.fillStyle = '#b07742';
    x.font = '700 22px "Avenir Next", "PingFang SC", sans-serif';
    x.fillText('B O B O  ·  B A T H  T I M E', cw / 2, 132);
    x.fillStyle = '#3d3024';
    x.font = '900 66px "PingFang SC", "Hiragino Sans GB", sans-serif';
    x.fillText('卜卜洗澡啦！', cw / 2, 214);
    x.fillStyle = '#7e6a56';
    x.font = '600 28px "PingFang SC", "Hiragino Sans GB", sans-serif';
    x.fillText('我帮卜卜洗得干干净净～', cw / 2, 262);

    // circular portrait plates
    var plateY = 574;
    [315, 765].forEach(function (cx) {
      x.save();
      x.shadowColor = 'rgba(80,56,34,.14)';
      x.shadowBlur = 22;
      x.shadowOffsetY = 8;
      x.beginPath(); x.arc(cx, plateY, 185, 0, TAU);
      x.fillStyle = '#fff8ea'; x.fill();
      x.restore();
      x.beginPath(); x.arc(cx, plateY, 185, 0, TAU);
      x.strokeStyle = 'rgba(212,172,112,.55)'; x.lineWidth = 3; x.stroke();
      x.beginPath(); x.arc(cx, plateY, 170, 0, TAU);
      x.strokeStyle = 'rgba(223,193,147,.35)'; x.lineWidth = 1.5; x.stroke();
    });

    drawCardBobo(x, 315, 600, 250, true, false);
    drawCardBobo(x, 765, 600, 250, false, true);

    // labels
    x.textAlign = 'center';
    x.font = '800 30px "PingFang SC", "Hiragino Sans GB", sans-serif';
    x.fillStyle = '#5d4a39';
    x.fillText('洗澡前', 315, 840);
    x.fillStyle = '#2f7f78';
    x.fillText('洗澡后', 765, 840);
    x.font = '600 20px "PingFang SC", sans-serif';
    x.fillStyle = '#a18a70';
    x.fillText('泥巴糊满全身', 315, 876);
    x.fillText('香香软软亮晶晶', 765, 876);

    // badge
    var badgeW = 400, badgeH = 66, badgeX = cw / 2 - badgeW / 2, badgeY = 916;
    roundRect(x, badgeX, badgeY, badgeW, badgeH, 33);
    var bg = x.createLinearGradient(badgeX, 0, badgeX + badgeW, 0);
    bg.addColorStop(0, '#e6f8f5');
    bg.addColorStop(1, '#c9efec');
    x.fillStyle = bg; x.fill();
    x.strokeStyle = 'rgba(47,140,132,.25)'; x.lineWidth = 2; x.stroke();
    x.fillStyle = '#2f7f78';
    x.font = '800 26px "PingFang SC", sans-serif';
    x.fillText('清洁度  100%', cw / 2, badgeY + 43);

    // quote
    x.fillStyle = '#443529';
    x.font = '800 38px "PingFang SC", "Hiragino Sans GB", sans-serif';
    x.fillText('谢谢你帮卜卜洗澡～', cw / 2, 1066);
    x.fillStyle = '#8b7561';
    x.font = '500 24px "PingFang SC", sans-serif';
    x.fillText('真实卜卜照片 · 单指冲水 · 双指转动', cw / 2, 1112);

    // footer
    x.strokeStyle = 'rgba(126,104,77,.18)';
    x.lineWidth = 1.5;
    x.beginPath(); x.moveTo(150, 1170); x.lineTo(cw - 150, 1170); x.stroke();
    x.fillStyle = '#a68f76';
    x.font = '600 19px "Avenir Next", "PingFang SC", sans-serif';
    x.fillText('BOBO\'S BATH TIME  ·  MADE WITH REAL PHOTOS', cw / 2, 1214);
    x.font = '500 18px "PingFang SC", sans-serif';
    x.fillText('小红书 @五月天今天来合肥了吗  ·  卜卜', cw / 2, 1252);

    // sparkles on panel
    for (var i = 0; i < 12; i++) {
      var px = 100 + Math.random() * (cw - 200);
      var py = 100 + Math.random() * 120;
      x.globalAlpha = 0.3 + Math.random() * 0.4;
      x.fillStyle = i % 2 ? '#f3c06a' : '#9adfe3';
      x.beginPath(); x.arc(px, py, 2 + Math.random() * 3, 0, TAU); x.fill();
    }
    x.globalAlpha = 1;
    return c;
  }

  // ---------------------------------------------------------------- debug api
  window.__bobo = {
    get state() { return G.state; },
    get progress() { return G.progress; },
    get displayProgress() { return G.displayProgress; },
    start: startPlaying,
    restart: restartGame,
    finish: finishGame,
    setYaw: function (v) { G.yaw = normAngle(v); },
    getYaw: function () { return G.yaw; },
    getWeights: function () { return viewWeights().map(function (d) { return { key: d.key, w: d.w }; }); },
    getRigs: function () { return { front: frontRig, sideRight: sideRightRig, sideLeft: sideLeftRig, back: backRig }; },
    washAt: function (x, y, strength) {
      var rig = activeRig();
      if (!rig) return 0;
      var local = screenToLocal(rig, x, y);
      var scale = rigScale(rig);
      var before = rig.wash(local.x, local.y, 80 / scale, strength || 0.7);
      sampleProgress(true);
      return { before: before, progress: G.progress, local: local };
    },
    sample: function () { sampleProgress(true); return { front: frontRig.progress, sideRight: sideRightRig.progress, sideLeft: sideLeftRig.progress, back: backRig.progress, progress: G.progress }; },
    getLayout: function () { return { W: W, H: H, bodyW: L.bodyW, bodyBottom: L.bodyBottom, bodyCy: L.bodyCy, tubCx: L.tubCx, rimTop: L.rimTop, aim: G.aim, nozzle: G.nozzle }; }
  };

  // ---------------------------------------------------------------- boot
  function boot() {
    init();
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();

})();
