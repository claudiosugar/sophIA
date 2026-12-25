/* SophIA — Offline-first data store (localStorage + export/import) */
(function (global) {
  'use strict';

  const STORAGE_KEY = 'sophia_v2';
  const LEGACY_KEY = 'sophia';

  const DEFAULT_DATA = {
    version: 2,
    profile: {
      name: 'Bebé',
      birthDate: '', // YYYY-MM-DD
      napMode: 'auto', // 'auto' | 1 | 2 | 3 | 4
      wakeTarget: '07:00',
      bedTarget: '20:00',
      reminderLead: 15, // minutes before sweet spot (0 = off)
      nightMode: false
    },
    audio: {
      type: 'pink', // white | pink | brown | rain | womb
      level: '0.5', // web volume chip
      loop: true,
      timer: 0
    },
    active: {
      sleep: null, // { id, start, kind: 'nap'|'night' }
      feed: null   // { id, start, method: 'breast', side: 'left'|'right', leftMs: 0, rightMs: 0, lastSwitch: ts }
    },
    events: [] // { id, type: 'sleep'|'feed'|'diaper'|'health', start, end?, ... }
  };

  function clone(obj) {
    return JSON.parse(JSON.stringify(obj));
  }

  function uid() {
    return Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 7);
  }

  function load() {
    let data = clone(DEFAULT_DATA);
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        data.profile = Object.assign({}, data.profile, parsed.profile || {});
        data.audio = Object.assign({}, data.audio, parsed.audio || {});
        data.active = Object.assign({}, data.active, parsed.active || {});
        data.events = Array.isArray(parsed.events) ? parsed.events : [];
      } else {
        // Migrate legacy v1 audio settings
        const legacy = localStorage.getItem(LEGACY_KEY);
        if (legacy) {
          const lp = JSON.parse(legacy);
          data.audio = Object.assign({}, data.audio, lp || {});
        }
      }
    } catch (e) {
      // Fallback to defaults if storage is corrupted
    }
    return data;
  }

  let state = load();
  const listeners = new Set();

  function save() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
      // Keep legacy key synced for backward compatibility
      localStorage.setItem(LEGACY_KEY, JSON.stringify(state.audio));
    } catch (e) {
      // Ignore quota errors
    }
    listeners.forEach(fn => {
      try { fn(state); } catch (err) {}
    });
  }

  function subscribe(fn) {
    listeners.add(fn);
    return () => listeners.delete(fn);
  }

  function getState() {
    return state;
  }

  function updateProfile(patch) {
    state.profile = Object.assign({}, state.profile, patch);
    save();
  }

  function updateAudio(patch) {
    state.audio = Object.assign({}, state.audio, patch);
    save();
  }

  function sortEvents() {
    state.events.sort((a, b) => (b.start || 0) - (a.start || 0));
  }

  function addEvent(ev) {
    const item = Object.assign({ id: uid(), start: Date.now() }, ev);
    state.events.push(item);
    sortEvents();
    save();
    return item;
  }

  function updateEvent(id, patch) {
    const idx = state.events.findIndex(e => e.id === id);
    if (idx === -1) return null;
    state.events[idx] = Object.assign({}, state.events[idx], patch);
    sortEvents();
    save();
    return state.events[idx];
  }

  function deleteEvent(id) {
    state.events = state.events.filter(e => e.id !== id);
    save();
  }

  // ---------- Active sleep timer ----------
  function guessSleepKind(ts) {
    const h = new Date(ts).getHours();
    return (h >= 19 || h < 6) ? 'night' : 'nap';
  }

  function startSleep(startTs, kind) {
    const now = startTs || Date.now();
    state.active.sleep = {
      id: uid(),
      start: now,
      kind: kind || guessSleepKind(now),
      note: ''
    };
    save();
    return state.active.sleep;
  }

  function stopSleep(endTs, note) {
    const cur = state.active.sleep;
    if (!cur) return null;
    const end = Math.max(cur.start + 60000, endTs || Date.now());
    const saved = {
      id: cur.id,
      type: 'sleep',
      start: cur.start,
      end: end,
      kind: cur.kind || guessSleepKind(cur.start),
      note: note !== undefined ? note : (cur.note || '')
    };
    state.active.sleep = null;
    state.events.push(saved);
    sortEvents();
    save();
    return saved;
  }

  function cancelActiveSleep() {
    state.active.sleep = null;
    save();
  }

  // ---------- Active breastfeeding timer ----------
  function startBreastFeed(side) {
    const now = Date.now();
    state.active.feed = {
      id: uid(),
      start: now,
      method: 'breast',
      side: side || 'left',
      leftMs: 0,
      rightMs: 0,
      lastSwitch: now,
      paused: false
    };
    save();
    return state.active.feed;
  }

  function switchBreastSide(newSide) {
    const f = state.active.feed;
    if (!f) return startBreastFeed(newSide);
    const now = Date.now();
    if (!f.paused) {
      const elapsed = Math.max(0, now - f.lastSwitch);
      if (f.side === 'left') f.leftMs += elapsed;
      else f.rightMs += elapsed;
    }
    f.side = newSide;
    f.lastSwitch = now;
    f.paused = false;
    save();
    return f;
  }

  function getActiveFeedTotals(nowTs) {
    const f = state.active.feed;
    if (!f) return null;
    const now = nowTs || Date.now();
    const extra = f.paused ? 0 : Math.max(0, now - f.lastSwitch);
    const leftMs = f.leftMs + (f.side === 'left' ? extra : 0);
    const rightMs = f.rightMs + (f.side === 'right' ? extra : 0);
    return { leftMs, rightMs, totalMs: leftMs + rightMs, side: f.side, start: f.start };
  }

  function stopBreastFeed(note) {
    const f = state.active.feed;
    if (!f) return null;
    const now = Date.now();
    const totals = getActiveFeedTotals(now);
    let sideSummary = f.side;
    if (totals.leftMs > 5000 && totals.rightMs > 5000) sideSummary = 'both';
    else if (totals.leftMs >= totals.rightMs) sideSummary = 'left';
    else sideSummary = 'right';

    const saved = {
      id: f.id,
      type: 'feed',
      method: 'breast',
      start: f.start,
      end: Math.max(f.start + 10000, now),
      side: sideSummary,
      leftMin: Math.round(totals.leftMs / 60000),
      rightMin: Math.round(totals.rightMs / 60000),
      note: note || ''
    };
    state.active.feed = null;
    state.events.push(saved);
    sortEvents();
    save();
    return saved;
  }

  function cancelActiveFeed() {
    state.active.feed = null;
    save();
  }

  // ---------- Query helpers ----------
  function startOfDay(date) {
    const d = new Date(date);
    d.setHours(0, 0, 0, 0);
    return d.getTime();
  }

  function getEventsForDay(dayStartMs) {
    const dayEndMs = dayStartMs + 86400000;
    return state.events.filter(e => {
      const s = e.start || 0;
      const en = e.end || s;
      return (s < dayEndMs && en >= dayStartMs);
    }).sort((a, b) => (a.start || 0) - (b.start || 0));
  }

  function getAgeMonths(birthDateStr, nowTs) {
    if (!birthDateStr) return null;
    const parts = birthDateStr.split('-').map(Number);
    if (parts.length !== 3 || parts.some(isNaN)) return null;
    const birth = new Date(parts[0], parts[1] - 1, parts[2]);
    const now = new Date(nowTs || Date.now());
    const diffDays = (now - birth) / 86400000;
    if (diffDays < 0) return 0;
    return Math.round((diffDays / 30.4375) * 10) / 10;
  }

  function formatAge(birthDateStr, nowTs) {
    if (!birthDateStr) return 'Configurar edad';
    const months = getAgeMonths(birthDateStr, nowTs);
    if (months === null) return 'Configurar edad';
    if (months < 2) {
      const parts = birthDateStr.split('-').map(Number);
      const birth = new Date(parts[0], parts[1] - 1, parts[2]);
      const weeks = Math.max(0, Math.floor(((nowTs || Date.now()) - birth) / (7 * 86400000)));
      return weeks === 1 ? '1 semana' : weeks + ' semanas';
    }
    if (months < 24) {
      const m = Math.floor(months);
      return m === 1 ? '1 mes' : m + ' meses';
    }
    const years = Math.floor(months / 12);
    const rem = Math.floor(months % 12);
    return rem > 0 ? years + ' a ' + rem + ' m' : years + (years === 1 ? ' año' : ' años');
  }

  // ---------- Backup / Share ----------
  function exportJSON() {
    return JSON.stringify({
      app: 'SophIA',
      exportedAt: new Date().toISOString(),
      data: state
    }, null, 2);
  }

  function importJSON(jsonText) {
    const parsed = JSON.parse(jsonText);
    const payload = parsed.data ? parsed.data : parsed;
    if (!payload || !Array.isArray(payload.events)) {
      throw new Error('Formato de copia no válido');
    }
    state = Object.assign(clone(DEFAULT_DATA), payload);
    state.profile = Object.assign({}, DEFAULT_DATA.profile, payload.profile || {});
    state.audio = Object.assign({}, DEFAULT_DATA.audio, payload.audio || {});
    state.active = Object.assign({}, DEFAULT_DATA.active, payload.active || {});
    sortEvents();
    save();
    return state;
  }

  function clearAllEvents() {
    state.events = [];
    state.active = { sleep: null, feed: null };
    save();
  }

  global.SophiaStore = {
    getState,
    subscribe,
    updateProfile,
    updateAudio,
    addEvent,
    updateEvent,
    deleteEvent,
    startSleep,
    stopSleep,
    cancelActiveSleep,
    startBreastFeed,
    switchBreastSide,
    getActiveFeedTotals,
    stopBreastFeed,
    cancelActiveFeed,
    startOfDay,
    getEventsForDay,
    getAgeMonths,
    formatAge,
    exportJSON,
    importJSON,
    clearAllEvents
  };
})(window);
