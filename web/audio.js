/* SophIA — Unified Audio Engine (Web/iOS seamless WAV loops + Android PlaybackService bridge) */
(function (global) {
  'use strict';

  const SOUND_TYPES = [
    { id: 'white', idx: 0, label: 'Blanco' },
    { id: 'pink',  idx: 1, label: 'Rosa' },
    { id: 'brown', idx: 2, label: 'Marrón' },
    { id: 'rain',  idx: 3, label: 'Lluvia' },
    { id: 'womb',  idx: 4, label: 'Útero' }
  ];

  const TYPE_TO_IDX = { white: 0, pink: 1, brown: 2, rain: 3, womb: 4 };
  const IDX_TO_TYPE = ['white', 'pink', 'brown', 'rain', 'womb'];

  function hasNative() {
    return !!(global.SophiaNative && typeof global.SophiaNative.getAudioState === 'function');
  }

  let noiseEl = null;
  let songEl = null;
  let noiseUrl = null;
  let noiseKey = '';
  let songUrl = null;
  let songName = null;
  let timerEndsAt = 0;
  let nativeState = null;
  const listeners = new Set();

  function notify() {
    const st = getState();
    listeners.forEach(fn => {
      try { fn(st); } catch (e) {}
    });
  }

  function subscribe(fn) {
    listeners.add(fn);
    return () => listeners.delete(fn);
  }

  // ---------- Procedural seamless WAV loop generator (works on iOS lock screen!) ----------
  const RATE = 32000;
  const SECONDS = 36;
  const FADE = RATE; // 1 s equal-power crossfade at loop seam

  function renderNoiseWav(type, level) {
    const n = RATE * SECONDS;
    const total = n + FADE;
    const raw = new Float32Array(total);
    let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
    let brown = 0, lp1 = 0, lp2 = 0, dropEnv = 0;

    // Womb heartbeat timing: 66 BPM -> period ~0.909s
    const beatPeriod = Math.round(RATE * 0.91);
    const secondBeatOffset = Math.round(RATE * 0.24);
    const beatLen = Math.round(RATE * 0.11);

    for (let i = 0; i < total; i++) {
      const w = Math.random() * 2 - 1;
      let s = 0;

      if (type === 'pink') {
        b0 = 0.99886 * b0 + w * 0.0555179;
        b1 = 0.99332 * b1 + w * 0.0750759;
        b2 = 0.96900 * b2 + w * 0.1538520;
        b3 = 0.86650 * b3 + w * 0.3104856;
        b4 = 0.55000 * b4 + w * 0.5329522;
        b5 = -0.7616 * b5 - w * 0.0168980;
        s = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + w * 0.5362) * 0.11;
        b6 = w * 0.115926;
      } else if (type === 'brown') {
        brown = (brown + 0.02 * w) / 1.02;
        s = brown * 3.5;
      } else if (type === 'rain') {
        // Soft filtered pink bed + gentle organic raindrop shimmer
        b0 = 0.99886 * b0 + w * 0.0555179;
        b1 = 0.99332 * b1 + w * 0.0750759;
        b2 = 0.96900 * b2 + w * 0.1538520;
        b3 = 0.86650 * b3 + w * 0.3104856;
        const pink = (b0 + b1 + b2 + b3 + w * 0.25) * 0.12;
        // Slow subtle rain intensity swell
        const swell = 0.86 + 0.14 * Math.sin((2 * Math.PI * i) / (RATE * 9));
        // Occasional soft droplet micro-burst
        if (Math.random() < 0.0018) dropEnv = 0.22 + Math.random() * 0.25;
        dropEnv *= 0.992;
        lp1 = lp1 * 0.72 + (w * dropEnv) * 0.28;
        s = (pink * swell * 0.9 + lp1 * 0.55);
      } else if (type === 'womb') {
        // Warm deep whoosh (heavily low-passed noise) + muted lub-dub heartbeat
        brown = (brown + 0.016 * w) / 1.016;
        lp1 = lp1 * 0.965 + brown * 0.035;
        lp2 = lp2 * 0.94 + lp1 * 0.06;
        const phase = i % beatPeriod;
        let pulse = 0;
        if (phase < beatLen) {
          const env = Math.sin((Math.PI * phase) / beatLen);
          pulse = env * env * Math.sin((2 * Math.PI * 52 * phase) / RATE) * 0.32;
        } else if (phase >= secondBeatOffset && phase < secondBeatOffset + beatLen) {
          const p2 = phase - secondBeatOffset;
          const env = Math.sin((Math.PI * p2) / beatLen);
          pulse = env * env * Math.sin((2 * Math.PI * 44 * p2) / RATE) * 0.20;
        }
        s = lp2 * 6.5 + pulse;
      } else {
        s = w * 0.35;
      }

      raw[i] = s * level;
    }

    // Equal-power crossfade tail into start for a seamless loop
    for (let i = 0; i < FADE; i++) {
      const t = i / FADE;
      raw[i] = raw[i] * Math.sqrt(t) + raw[n + i] * Math.sqrt(1 - t);
    }

    const buf = new ArrayBuffer(44 + n * 2);
    const v = new DataView(buf);
    const str = (o, s) => { for (let k = 0; k < s.length; k++) v.setUint8(o + k, s.charCodeAt(k)); };
    str(0, 'RIFF'); v.setUint32(4, 36 + n * 2, true); str(8, 'WAVE'); str(12, 'fmt ');
    v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
    v.setUint32(24, RATE, true); v.setUint32(28, RATE * 2, true);
    v.setUint16(32, 2, true); v.setUint16(34, 16, true);
    str(36, 'data'); v.setUint32(40, n * 2, true);

    for (let i = 0; i < n; i++) {
      const x = Math.max(-1, Math.min(1, raw[i]));
      v.setInt16(44 + i * 2, x * 32767, true);
    }
    return URL.createObjectURL(new Blob([buf], { type: 'audio/wav' }));
  }

  function audioPrefs() {
    return global.SophiaStore.getState().audio;
  }

  function prepareWebNoise() {
    if (hasNative() || !noiseEl) return;
    const prefs = audioPrefs();
    const key = prefs.type + '|' + prefs.level;
    if (key === noiseKey) return;
    const wasPlaying = !noiseEl.paused;
    if (noiseUrl) URL.revokeObjectURL(noiseUrl);
    noiseUrl = renderNoiseWav(prefs.type, parseFloat(prefs.level) || 0.5);
    noiseKey = key;
    noiseEl.src = noiseUrl;
    if (wasPlaying) noiseEl.play().catch(() => {});
  }

  function updateMediaSession() {
    if (hasNative() || !('mediaSession' in navigator)) return;
    try {
      navigator.mediaSession.metadata = new MediaMetadata({
        title: 'SophÍA',
        artist: 'Sonidos para dormir',
        artwork: [{ src: 'icon-512.png', sizes: '512x512', type: 'image/png' }]
      });
      navigator.mediaSession.setActionHandler('pause', stopAll);
      navigator.mediaSession.setActionHandler('stop', stopAll);
    } catch (e) {}
  }

  // ---------- Unified Controls ----------
  function playNoise() {
    if (hasNative()) {
      global.SophiaNative.playNoise();
      return;
    }
    prepareWebNoise();
    if (noiseEl) noiseEl.play().catch(() => {});
    updateMediaSession();
    notify();
  }

  function stopNoise() {
    if (hasNative()) {
      global.SophiaNative.stopNoise();
      return;
    }
    if (noiseEl) noiseEl.pause();
    notify();
  }

  function toggleNoise() {
    if (getState().noisePlaying) stopNoise();
    else playNoise();
  }

  function setNoiseType(type) {
    if (!(type in TYPE_TO_IDX)) return;
    global.SophiaStore.updateAudio({ type });
    if (hasNative()) {
      global.SophiaNative.setNoiseType(TYPE_TO_IDX[type]);
      return;
    }
    prepareWebNoise();
    notify();
  }

  function setWebLevel(level) {
    global.SophiaStore.updateAudio({ level: String(level) });
    if (!hasNative()) {
      prepareWebNoise();
      notify();
    }
  }

  function setNoiseVolume(vol01) {
    if (hasNative()) {
      global.SophiaNative.setNoiseVolume(Math.max(0, Math.min(1, vol01)));
    }
  }

  function setSongVolume(vol01) {
    if (hasNative()) {
      global.SophiaNative.setSongVolume(Math.max(0, Math.min(1, vol01)));
    }
  }

  function playSong() {
    if (hasNative()) {
      global.SophiaNative.playSong();
      return;
    }
    if (!songUrl || !songEl) return;
    songEl.loop = !!audioPrefs().loop;
    songEl.play().catch(() => {});
    updateMediaSession();
    notify();
  }

  function stopSong() {
    if (hasNative()) {
      global.SophiaNative.stopSong();
      return;
    }
    if (songEl) {
      songEl.pause();
      songEl.currentTime = 0;
    }
    notify();
  }

  function toggleSong() {
    if (getState().songPlaying) stopSong();
    else playSong();
  }

  function setSongLoop(loop) {
    global.SophiaStore.updateAudio({ loop: !!loop });
    if (hasNative()) {
      global.SophiaNative.setSongLoop(!!loop);
      return;
    }
    if (songEl) songEl.loop = !!loop;
    notify();
  }

  function setTimer(min) {
    const minutes = Math.max(0, Number(min) || 0);
    global.SophiaStore.updateAudio({ timer: minutes });
    if (hasNative()) {
      global.SophiaNative.setTimer(minutes);
      return;
    }
    timerEndsAt = minutes > 0 ? Date.now() + minutes * 60000 : 0;
    notify();
  }

  function stopAll() {
    if (hasNative()) {
      global.SophiaNative.stopAll();
      return;
    }
    stopNoise();
    stopSong();
    timerEndsAt = 0;
    notify();
  }

  function getState() {
    if (hasNative()) {
      if (!nativeState) {
        try {
          nativeState = JSON.parse(global.SophiaNative.getAudioState());
        } catch (e) {
          nativeState = {};
        }
      }
      const s = nativeState || {};
      const typeIdx = typeof s.noiseType === 'number' ? s.noiseType : 1;
      return {
        isNative: true,
        noisePlaying: !!s.noisePlaying,
        songPlaying: !!s.songPlaying,
        noiseType: IDX_TO_TYPE[typeIdx] || 'pink',
        noiseVolume: typeof s.noiseVolume === 'number' ? s.noiseVolume : 0.6,
        songVolume: typeof s.songVolume === 'number' ? s.songVolume : 0.7,
        level: audioPrefs().level,
        songLoop: s.songLoop !== undefined ? !!s.songLoop : true,
        songName: s.songName || 'Canción',
        hasSong: s.hasSong !== undefined ? !!s.hasSong : true,
        timerChoice: typeof s.timerChoice === 'number' ? s.timerChoice : 0,
        timerRemainingMs: typeof s.timerRemainingMs === 'number' ? s.timerRemainingMs : 0,
        routeWarning: !!s.routeWarning
      };
    }

    const prefs = audioPrefs();
    const remaining = timerEndsAt ? Math.max(0, timerEndsAt - Date.now()) : 0;
    return {
      isNative: false,
      noisePlaying: !!(noiseEl && !noiseEl.paused),
      songPlaying: !!(songEl && !songEl.paused),
      noiseType: prefs.type || 'pink',
      noiseVolume: parseFloat(prefs.level) || 0.5,
      songVolume: 0.7,
      level: prefs.level || '0.5',
      songLoop: prefs.loop !== undefined ? !!prefs.loop : true,
      songName: songName || 'Canción',
      hasSong: !!songUrl,
      timerChoice: remaining > 0 ? (prefs.timer || 0) : 0,
      timerRemainingMs: remaining,
      routeWarning: false
    };
  }

  function onNativeState(jsonStr) {
    try {
      nativeState = typeof jsonStr === 'string' ? JSON.parse(jsonStr) : jsonStr;
      notify();
    } catch (e) {}
  }

  function init() {
    noiseEl = document.getElementById('noise');
    songEl = document.getElementById('song');

    if (hasNative()) {
      try {
        nativeState = JSON.parse(global.SophiaNative.getAudioState());
      } catch (e) {}
      notify();
      return;
    }

    if (noiseEl && songEl) {
      ['play', 'pause', 'ended'].forEach(ev => {
        noiseEl.addEventListener(ev, notify);
        songEl.addEventListener(ev, notify);
      });
    }

    // Load bundled song metadata (built by GitHub Pages workflow or dev preview)
    fetch('song.json', { cache: 'no-store' })
      .then(r => (r.ok ? r.json() : null))
      .catch(() => null)
      .then(builtIn => {
        if (builtIn && builtIn.file && songEl) {
          songUrl = builtIn.file;
          songEl.src = songUrl;
          songName = builtIn.name || 'Canción';
          notify();
        }
      });

    setInterval(() => {
      if (timerEndsAt) {
        if (Date.now() >= timerEndsAt) {
          timerEndsAt = 0;
          stopAll();
        } else {
          notify();
        }
      }
    }, 1000);
  }

  global.SophiaAudio = {
    SOUND_TYPES,
    init,
    hasNative,
    subscribe,
    getState,
    playNoise,
    stopNoise,
    toggleNoise,
    setNoiseType,
    setWebLevel,
    setNoiseVolume,
    setSongVolume,
    playSong,
    stopSong,
    toggleSong,
    setSongLoop,
    setTimer,
    stopAll,
    onNativeState
  };
})(window);
