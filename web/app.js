/* SophIA — Main UI controller (Hoy, Sonidos, Resumen, Guías + Sheets + Reminders) */
(function (global) {
  'use strict';

  const Store = global.SophiaStore;
  const Sleep = global.SophiaSleep;
  const Audio = global.SophiaAudio;
  const Guides = global.SophiaGuides;

  const $ = (id) => document.getElementById(id);

  let currentTab = 'sonidos';
  let dayOffset = 0; // 0 = today, -1 = yesterday, etc.
  let statsDays = 7;
  let sheetOpen = false;
  let lastReminderKey = '';
  let webReminderTimer = null;

  // ---------- Formatters ----------
  function pad2(n) { return String(n).padStart(2, '0'); }

  function fmtTime(ts) {
    const d = new Date(ts);
    return pad2(d.getHours()) + ':' + pad2(d.getMinutes());
  }

  function fmtDurMin(mins) {
    const m = Math.max(0, Math.round(mins));
    const h = Math.floor(m / 60);
    const r = m % 60;
    if (h === 0) return r + ' min';
    if (r === 0) return h + ' h';
    return h + ' h ' + r + ' min';
  }

  function fmtClockMs(ms) {
    const s = Math.max(0, Math.floor(ms / 1000));
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    const sec = s % 60;
    if (h > 0) return h + ':' + pad2(m) + ':' + pad2(sec);
    return pad2(m) + ':' + pad2(sec);
  }

  function toDatetimeLocal(ts) {
    const d = new Date(ts);
    return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()) +
      'T' + pad2(d.getHours()) + ':' + pad2(d.getMinutes());
  }

  function fromDatetimeLocal(str) {
    const t = new Date(str).getTime();
    return isNaN(t) ? Date.now() : t;
  }

  function esc(str) {
    return String(str || '').replace(/[&<>"']/g, c => (
      { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
    ));
  }

  let toastTimer = null;
  function showToast(msg) {
    const el = $('toast');
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove('show'), 2400);
  }

  // ---------- Theme & Native Hooks ----------
  function applyTheme() {
    const night = !!Store.getState().profile.nightMode;
    document.body.classList.toggle('night', night);
    const meta = $('themeMeta');
    if (meta) meta.setAttribute('content', night ? '#131122' : '#FBF6EF');
    if (global.SophiaNative && typeof global.SophiaNative.setNightMode === 'function') {
      try { global.SophiaNative.setNightMode(night); } catch (e) {}
    }
  }

  // ---------- Reminders (Android AlarmManager + Web Notifications) ----------
  function syncNapReminder(plan) {
    const lead = Number(Store.getState().profile.reminderLead) || 0;
    const next = plan.status === 'awake' ? plan.nextEvent : null;
    if (!lead || !next) {
      if (lastReminderKey) {
        lastReminderKey = '';
        clearTimeout(webReminderTimer);
        if (global.SophiaNative && typeof global.SophiaNative.cancelReminder === 'function') {
          try { global.SophiaNative.cancelReminder(); } catch (e) {}
        }
      }
      return;
    }

    const fireAt = next.start - lead * 60000;
    const now = Date.now();
    const key = next.label + '@' + Math.round(fireAt / 60000);
    if (key === lastReminderKey) return;
    lastReminderKey = key;

    clearTimeout(webReminderTimer);
    if (fireAt <= now + 5000) return;

    const title = next.kind === 'night' ? 'Hora de dormir pronto' : next.label + ' en ' + lead + ' min';
    const body = 'Ventana ideal hacia las ' + fmtTime(next.start) + ' (' + fmtTime(next.windowStart) + '–' + fmtTime(next.windowEnd) + ').';

    if (global.SophiaNative && typeof global.SophiaNative.scheduleReminder === 'function') {
      try { global.SophiaNative.scheduleReminder(fireAt, title, body); } catch (e) {}
    } else if ('Notification' in global && Notification.permission === 'granted') {
      const delay = fireAt - now;
      if (delay < 8 * 3600000) {
        webReminderTimer = setTimeout(() => {
          try { new Notification(title, { body, icon: 'icon-192.png' }); } catch (e) {}
        }, delay);
      }
    }
  }

  // ---------- Navigation ----------
  function setTab(tab) {
    currentTab = tab;
    document.querySelectorAll('.view').forEach(v => v.classList.toggle('active', v.id === 'view-' + tab));
    document.querySelectorAll('.nav-tab').forEach(b => b.classList.toggle('active', b.dataset.tab === tab));
    renderAll();
    window.scrollTo({ top: 0, behavior: 'instant' });
  }

  // ---------- Bottom Sheet ----------
  function openSheet(title, html, onMount) {
    $('sheetTitle').textContent = title;
    $('sheetBody').innerHTML = html;
    $('sheetBackdrop').classList.add('open');
    sheetOpen = true;
    if (onMount) onMount($('sheetBody'));
  }

  function closeSheet() {
    $('sheetBackdrop').classList.remove('open');
    sheetOpen = false;
  }

  // Called by Android hardware Back button
  function handleBack() {
    if (sheetOpen) {
      closeSheet();
      return true;
    }
    if (currentTab !== 'sonidos') {
      setTab('sonidos');
      return true;
    }
    return false;
  }

  // ---------- RENDER: Header ----------
  function renderHeader() {
    const p = Store.getState().profile;
    const age = Store.formatAge(p.birthDate);
    $('profilePillText').textContent = p.birthDate ? (p.name + ' · ' + age) : (p.name + ' · Edad');
    $('ageHintBanner').classList.toggle('hidden', !!p.birthDate);
  }

  // ---------- RENDER: Tab 1 (Hoy) ----------
  function renderHoy() {
    const state = Store.getState();
    const now = Date.now();
    const plan = Sleep.computePlan(state, now);
    syncNapReminder(plan);

    // 1. Hero Sleep Card
    const heroSlot = $('heroSlot');
    if (plan.status === 'sleeping') {
      const cur = plan.activeSleep;
      const elapsedMs = Math.max(0, now - cur.start);
      const isNight = cur.kind === 'night';
      const kindLbl = isNight ? 'Sueño nocturno' : 'Siesta en curso';
      const nextToggleKind = isNight ? 'nap' : 'night';
      const nextToggleLbl = isNight ? 'Cambiar a siesta' : 'Cambiar a noche';
      const audioOn = Audio.getState().noisePlaying;

      heroSlot.innerHTML =
        '<div class="hero-card sleeping">' +
          '<div class="hero-top">' +
            '<span class="status-pill"><span class="status-dot"></span>' + kindLbl + '</span>' +
            '<span class="hero-kicker">Desde las ' + fmtTime(cur.start) + '</span>' +
          '</div>' +
          '<div class="hero-main">' +
            '<div class="hero-time">' + fmtClockMs(elapsedMs) + '</div>' +
            '<div class="hero-sub">Pulsa cuando se despierte para ajustar el resto del día</div>' +
          '</div>' +
          '<div class="hero-actions">' +
            '<button class="big" id="btnStopSleep">Se despertó</button>' +
            '<button class="hero-sound-btn" id="btnSleepSound">' + (audioOn ? '🔇 Ruido' : '🔊 Ruido') + '</button>' +
          '</div>' +
          '<div class="hero-links">' +
            '<button class="text-link" id="btnSwitchSleepKind">' + nextToggleLbl + '</button>' +
            '<button class="text-link" id="btnCancelSleep">Cancelar</button>' +
          '</div>' +
        '</div>';

      $('btnStopSleep').onclick = () => {
        const saved = Store.stopSleep();
        if (saved) showToast('Sueño guardado (' + fmtDurMin((saved.end - saved.start) / 60000) + ')');
      };
      $('btnSleepSound').onclick = () => Audio.toggleNoise();
      $('btnSwitchSleepKind').onclick = () => {
        if (Store.getState().active.sleep) {
          Store.getState().active.sleep.kind = nextToggleKind;
          Store.updateProfile({}); // trigger save
        }
      };
      $('btnCancelSleep').onclick = () => {
        Store.cancelActiveSleep();
        showToast('Temporizador cancelado');
      };
    } else {
      const next = plan.nextEvent;
      const diffMin = next ? Math.round((next.start - now) / 60000) : 0;
      let countdownText = '';
      if (!next) {
        countdownText = 'Registra su próximo sueño para ajustar el horario';
      } else if (diffMin > 10) {
        countdownText = 'En ' + fmtDurMin(diffMin) + ' · ventana ' + fmtTime(next.windowStart) + '–' + fmtTime(next.windowEnd);
      } else if (diffMin >= -10) {
        countdownText = '✨ Momento ideal ahora (' + fmtTime(next.windowStart) + '–' + fmtTime(next.windowEnd) + ')';
      } else {
        countdownText = 'Ventana pasada hace ' + fmtDurMin(-diffMin) + ' · observa sus señales';
      }

      const pPct = Math.min(100, Math.max(4, plan.pressure));
      let pClass = '';
      let pLabel = 'Descansado';
      if (plan.pressure >= 102) { pClass = 'over'; pLabel = 'Muy cansado'; }
      else if (plan.pressure >= 82) { pClass = 'ready'; pLabel = 'Momento ideal'; }
      else if (plan.pressure >= 55) { pLabel = 'Cargando sueño'; }

      const isEvening = new Date(now).getHours() >= 19 || (next && next.kind === 'night' && diffMin < 90);
      const primaryLbl = isEvening ? 'Iniciar noche' : 'Iniciar siesta';
      const defaultKind = isEvening ? 'night' : 'nap';

      heroSlot.innerHTML =
        '<div class="hero-card">' +
          '<div class="hero-top">' +
            '<span class="status-pill"><span class="status-dot"></span>Despierto · ' + fmtDurMin(plan.awakeMin) + '</span>' +
            '<span class="hero-kicker">' + esc(plan.baseline.label) + '</span>' +
          '</div>' +
          '<div class="hero-main">' +
            '<div class="hero-kicker">' + (next ? esc(next.label) + ' estimada' : 'Próximo descanso') + '</div>' +
            '<div class="hero-time">' + (next ? fmtTime(next.start) : '--:--') + '</div>' +
            '<div class="hero-sub">' + esc(countdownText) + '</div>' +
          '</div>' +
          '<div class="pressure-wrap">' +
            '<div class="pressure-head"><span>Presión de sueño</span><span>' + pLabel + '</span></div>' +
            '<div class="pressure-bar"><div class="pressure-fill ' + pClass + '" style="width:' + pPct + '%"></div></div>' +
          '</div>' +
          '<div class="hero-actions">' +
            '<button class="big" id="btnStartSleep">' + primaryLbl + '</button>' +
            '<button class="hero-sound-btn" id="btnStartSleepNoise" title="Iniciar sueño y poner ruido">+ Ruido</button>' +
          '</div>' +
        '</div>';

      $('btnStartSleep').onclick = () => {
        Store.startSleep(Date.now(), defaultKind);
        showToast(isEvening ? 'Buenas noches' : 'Siesta iniciada');
      };
      $('btnStartSleepNoise').onclick = () => {
        Store.startSleep(Date.now(), defaultKind);
        if (!Audio.getState().noisePlaying) Audio.playNoise();
        showToast('Sueño y ruido iniciados');
      };
    }

    // 2. Active Breastfeeding Banner (if running)
    const feedSlot = $('activeFeedSlot');
    const activeFeed = Store.getActiveFeedTotals(now);
    if (activeFeed) {
      feedSlot.innerHTML =
        '<div class="active-feed-card">' +
          '<div class="active-feed-row">' +
            '<div>' +
              '<div class="label">Toma de pecho en curso</div>' +
              '<div class="feed-timer-val">' + fmtClockMs(activeFeed.totalMs) + '</div>' +
            '</div>' +
            '<button class="chip sel" style="flex:0 0 auto; padding:0 16px;" id="btnSaveActiveFeed">Guardar</button>' +
          '</div>' +
          '<div class="row">' +
            '<button class="chip ' + (activeFeed.side === 'left' ? 'sel' : '') + '" id="btnSideL">Izq · ' + fmtClockMs(activeFeed.leftMs) + '</button>' +
            '<button class="chip ' + (activeFeed.side === 'right' ? 'sel' : '') + '" id="btnSideR">Der · ' + fmtClockMs(activeFeed.rightMs) + '</button>' +
          '</div>' +
        '</div>';
      $('btnSideL').onclick = () => Store.switchBreastSide('left');
      $('btnSideR').onclick = () => Store.switchBreastSide('right');
      $('btnSaveActiveFeed').onclick = () => {
        Store.stopBreastFeed();
        showToast('Toma guardada');
      };
    } else {
      feedSlot.innerHTML = '';
    }

    // 3. Day selector & Timeline
    const targetDayStart = Store.startOfDay(now) + dayOffset * 86400000;
    $('nextDayBtn').disabled = dayOffset >= 0;
    $('nextDayBtn').style.opacity = dayOffset >= 0 ? '0.35' : '1';
    if (dayOffset === 0) $('dayLabel').textContent = 'Hoy';
    else if (dayOffset === -1) $('dayLabel').textContent = 'Ayer';
    else {
      const d = new Date(targetDayStart);
      $('dayLabel').textContent = d.toLocaleDateString('es-ES', { weekday: 'short', day: 'numeric', month: 'short' });
    }

    const dayEvents = Store.getEventsForDay(targetDayStart);
    let sleepMin = 0, naps = 0, feeds = 0, diapers = 0;
    const dayEnd = targetDayStart + 86400000;
    dayEvents.forEach(e => {
      if (e.type === 'sleep' && e.end) {
        const os = Math.max(e.start, targetDayStart);
        const oe = Math.min(e.end, dayEnd);
        if (oe > os) sleepMin += (oe - os) / 60000;
        if (e.kind !== 'night' && e.start >= targetDayStart) naps++;
      } else if (e.type === 'feed') feeds++;
      else if (e.type === 'diaper') diapers++;
    });

    $('daySummaryStrip').innerHTML =
      '<span class="sum-pill">😴 ' + fmtDurMin(sleepMin) + ' (' + naps + ' siestas)</span>' +
      '<span class="sum-pill">🍼 ' + feeds + ' tomas</span>' +
      '<span class="sum-pill">💧 ' + diapers + ' pañales</span>';

    const tl = $('timelineList');
    const items = [];

    dayEvents.forEach(e => {
      items.push(renderTimelineItem(e));
    });

    // Show predicted upcoming naps & bedtime on Today
    if (dayOffset === 0 && plan.predictions.length > 0) {
      plan.predictions.forEach(pr => {
        items.push(
          '<button class="tl-item predicted" data-pred-kind="' + pr.kind + '">' +
            '<span class="tl-time">~' + fmtTime(pr.start) + '</span>' +
            '<span class="tl-dot tl-pred">' + (pr.kind === 'night' ? '🌙' : '☁️') + '</span>' +
            '<span class="tl-body">' +
              '<div class="tl-title">' + esc(pr.label) + '</div>' +
              '<div class="tl-sub">Ventana ' + fmtTime(pr.windowStart) + '–' + fmtTime(pr.windowEnd) + '</div>' +
            '</span>' +
            '<span class="tl-badge">Previsto</span>' +
          '</button>'
        );
      });
    }

    if (items.length === 0) {
      tl.innerHTML = '<div class="empty-box">Todavía no hay registros en este día. Usa los botones de arriba para empezar con un toque.</div>';
    } else {
      tl.innerHTML = items.join('');
      tl.querySelectorAll('[data-event-id]').forEach(btn => {
        btn.onclick = () => openEditEventSheet(btn.dataset.eventId);
      });
      tl.querySelectorAll('[data-pred-kind]').forEach(btn => {
        btn.onclick = () => {
          if (Store.getState().active.sleep) return;
          Store.startSleep(Date.now(), btn.dataset.predKind);
          showToast('Sueño iniciado');
        };
      });
    }
  }

  function renderTimelineItem(e) {
    let ico = '•', dotCls = 'tl-sleep', title = '', sub = '';
    if (e.type === 'sleep') {
      ico = e.kind === 'night' ? '🌙' : '😴';
      dotCls = 'tl-sleep';
      title = e.kind === 'night' ? 'Noche' : 'Siesta';
      const dur = e.end ? fmtDurMin((e.end - e.start) / 60000) : 'En curso';
      sub = fmtTime(e.start) + (e.end ? ' – ' + fmtTime(e.end) : '') + ' · ' + dur + (e.note ? ' · ' + e.note : '');
    } else if (e.type === 'feed') {
      dotCls = 'tl-feed';
      if (e.method === 'breast') {
        ico = '🤱';
        const sideMap = { left: 'Izquierdo', right: 'Derecho', both: 'Ambos lados' };
        const dur = e.end ? fmtDurMin((e.end - e.start) / 60000) : '';
        title = 'Pecho' + (sideMap[e.side] ? ' · ' + sideMap[e.side] : '');
        sub = [dur, e.note].filter(Boolean).join(' · ') || 'Registrado';
      } else if (e.method === 'bottle') {
        ico = '🍼';
        title = 'Biberón' + (e.ml ? ' · ' + e.ml + ' ml' : '');
        sub = e.note || 'Toma';
      } else if (e.method === 'solid') {
        ico = '🥣';
        title = 'Sólidos' + (e.food ? ' · ' + e.food : '');
        sub = e.note || 'Comida';
      } else {
        ico = '🥛';
        title = 'Extracción' + (e.ml ? ' · ' + e.ml + ' ml' : '');
        sub = e.note || 'Sacaleches';
      }
    } else if (e.type === 'diaper') {
      ico = '💧';
      dotCls = 'tl-diaper';
      const kMap = { wet: 'Pis', dirty: 'Caca', both: 'Pis y caca' };
      title = 'Pañal · ' + (kMap[e.kind] || 'Cambio');
      sub = e.note || 'Cambiado';
    } else {
      ico = e.kind === 'temp' ? '🌡️' : (e.kind === 'med' ? '💊' : '📝');
      dotCls = 'tl-health';
      const hMap = { temp: 'Temperatura', med: 'Medicación', note: 'Nota' };
      title = (hMap[e.kind] || 'Salud') + (e.value ? ' · ' + e.value : '');
      sub = e.note || 'Registrado';
    }

    return (
      '<button class="tl-item" data-event-id="' + esc(e.id) + '">' +
        '<span class="tl-time">' + fmtTime(e.start) + '</span>' +
        '<span class="tl-dot ' + dotCls + '">' + ico + '</span>' +
        '<span class="tl-body">' +
          '<div class="tl-title">' + esc(title) + '</div>' +
          '<div class="tl-sub">' + esc(sub) + '</div>' +
        '</span>' +
      '</button>'
    );
  }

  // ---------- RENDER: Tab 2 (Sonidos) + Mini Bar ----------
  const PLAY_PATH = 'M8 5v14l11-7z';
  const STOP_PATH = 'M8 5h8a3 3 0 0 1 3 3v8a3 3 0 0 1-3 3H8a3 3 0 0 1-3-3V8a3 3 0 0 1 3-3z';
  const TIMER_LABELS = { 0: 'Nunca', 30: '30 min', 60: '1 h', 120: '2 h' };
  const SOUND_NAMES = { white: 'Blanco', pink: 'Rosa', brown: 'Marrón', rain: 'Lluvia', womb: 'Útero' };

  function renderAudio() {
    const a = Audio.getState();

    $('routeBanner').classList.toggle('hidden', !a.routeWarning);

    $('noiseBtn').classList.toggle('on', a.noisePlaying);
    $('noiseIcon').setAttribute('d', a.noisePlaying ? STOP_PATH : PLAY_PATH);
    $('noiseSub').textContent = SOUND_NAMES[a.noiseType] || 'Rosa';

    $('songBtn').classList.toggle('on', a.songPlaying);
    $('songIcon').setAttribute('d', a.songPlaying ? STOP_PATH : PLAY_PATH);
    $('songTitle').textContent = a.songName || 'Canción';
    $('songSub').textContent = a.hasSong ? 'Nana' : 'Sin canción';

    document.querySelectorAll('#types .chip').forEach(b => {
      b.classList.toggle('sel', b.dataset.type === a.noiseType);
    });

    if (a.isNative) {
      $('levels').style.display = 'none';
      $('nativeSliders').style.display = 'flex';
      const ns = $('noiseVolSlider');
      const ss = $('songVolSlider');
      if (document.activeElement !== ns) ns.value = Math.round(Math.sqrt(a.noiseVolume) * 100);
      if (document.activeElement !== ss) ss.value = Math.round(Math.sqrt(a.songVolume) * 100);
    } else {
      $('levels').style.display = 'flex';
      $('nativeSliders').style.display = 'none';
      document.querySelectorAll('#levels .chip').forEach(b => {
        b.classList.toggle('sel', b.dataset.level === a.level);
      });
    }

    $('loop').classList.toggle('sel', a.songLoop);
    $('loop').setAttribute('aria-checked', String(a.songLoop));

    const tSel = a.timerRemainingMs > 0 ? a.timerChoice : 0;
    const sec = Math.max(0, Math.round(a.timerRemainingMs / 1000));
    document.querySelectorAll('#timers .chip').forEach(b => {
      const sel = Number(b.dataset.min) === tSel;
      b.classList.toggle('sel', sel);
      b.textContent = (sel && a.timerRemainingMs > 0)
        ? Math.floor(sec / 3600) + ':' + pad2(Math.floor(sec / 60) % 60) + ':' + pad2(sec % 60)
        : TIMER_LABELS[b.dataset.min];
    });

    // Persistent Mini Bar (shown when audio is playing and not on Sonidos tab)
    const playingAny = a.noisePlaying || a.songPlaying;
    const showMini = playingAny && currentTab !== 'sonidos';
    $('miniBar').classList.toggle('hidden', !showMini);
    $('appShell').classList.toggle('has-mini', showMini);

    if (showMini) {
      const parts = [];
      if (a.noisePlaying) parts.push('Ruido ' + (SOUND_NAMES[a.noiseType] || '').toLowerCase());
      if (a.songPlaying) parts.push(a.songName || 'Canción');
      $('miniTitle').textContent = '♫ ' + parts.join(' + ');
      $('miniSub').textContent = a.timerRemainingMs > 0
        ? 'Se apaga en ' + fmtClockMs(a.timerRemainingMs) + ' · toca para ajustar'
        : 'Toca para abrir Sonidos';
    }
  }

  // ---------- RENDER: Tab 3 (Resumen / Estadísticas) ----------
  function renderResumen() {
    if (currentTab !== 'resumen') return;
    const stats = Sleep.computeStats(Store.getState().events, statsDays, Date.now());
    const box = $('statsContent');

    if (!stats.hasData) {
      box.innerHTML =
        '<div class="card"><div class="empty-box">' +
          '<div style="font-size:32px; margin-bottom:6px;">📊</div>' +
          '<strong>Aún no hay suficientes datos</strong><br>' +
          'En cuanto registres algunas siestas, noches o tomas verás aquí tus medias y patrones diarios.' +
        '</div></div>';
      return;
    }

    const s = stats.summary;
    const barsSvg = buildSleepBarsSvg(stats.days);
    const rhythmSvg = buildRhythmSvg(stats.days.slice(-7));

    box.innerHTML =
      '<div class="stat-grid">' +
        '<div class="stat-card"><div class="stat-val">' + fmtDurMin(s.totalSleepAvg) + '</div><div class="stat-lbl">Sueño total / día</div></div>' +
        '<div class="stat-card"><div class="stat-val">' + fmtDurMin(s.nightAvg) + '</div><div class="stat-lbl">Media nocturna</div></div>' +
        '<div class="stat-card"><div class="stat-val">' + s.napsPerDay + ' · ' + fmtDurMin(s.napAvgMin) + '</div><div class="stat-lbl">Siestas / día</div></div>' +
        '<div class="stat-card"><div class="stat-val">' + s.feedsPerDay + ' · ' + s.diapersPerDay + '</div><div class="stat-lbl">Tomas y pañales / día</div></div>' +
      '</div>' +
      '<div class="card">' +
        '<div class="card-title"><span>Horas de sueño por día</span></div>' +
        '<div class="chart-legend">' +
          '<span><span class="leg-dot" style="background:var(--violet)"></span>Noche</span>' +
          '<span><span class="leg-dot" style="background:var(--lav)"></span>Siestas</span>' +
        '</div>' +
        '<div class="chart-box">' + barsSvg + '</div>' +
      '</div>' +
      '<div class="card">' +
        '<div class="card-title"><span>Patrón 24 h (últimos 7 días)</span></div>' +
        '<div class="label">Cada fila muestra cuándo durmió entre las 00h y las 24h</div>' +
        '<div class="chart-box">' + rhythmSvg + '</div>' +
      '</div>';
  }

  function buildSleepBarsSvg(days) {
    const W = 320, H = 148, padL = 24, padB = 24, padT = 10, padR = 6;
    const innerW = W - padL - padR;
    const innerH = H - padT - padB;
    const maxH = Math.max(14, ...days.map(d => Math.ceil(d.totalSleepMin / 60)));
    const step = innerW / days.length;
    const barW = Math.max(8, Math.min(24, step * 0.58));

    let grid = '';
    [0, Math.round(maxH / 2), maxH].forEach(hVal => {
      const y = padT + innerH - (hVal / maxH) * innerH;
      grid += '<line x1="' + padL + '" y1="' + y + '" x2="' + (W - padR) + '" y2="' + y + '" stroke="var(--line)" stroke-width="1"/>';
      grid += '<text x="' + (padL - 4) + '" y="' + (y + 3) + '" text-anchor="end" font-size="9" fill="var(--muted)">' + hVal + 'h</text>';
    });

    let bars = '';
    days.forEach((d, i) => {
      const x = padL + i * step + (step - barW) / 2;
      const nightH = (d.nightMin / 60 / maxH) * innerH;
      const napH = (d.napMin / 60 / maxH) * innerH;
      const yNight = padT + innerH - nightH;
      const yNap = yNight - napH;

      if (nightH > 0) {
        bars += '<rect x="' + x.toFixed(1) + '" y="' + yNight.toFixed(1) + '" width="' + barW.toFixed(1) + '" height="' + nightH.toFixed(1) + '" rx="4" fill="var(--violet)"/>';
      }
      if (napH > 0) {
        bars += '<rect x="' + x.toFixed(1) + '" y="' + yNap.toFixed(1) + '" width="' + barW.toFixed(1) + '" height="' + napH.toFixed(1) + '" rx="4" fill="var(--lav)"/>';
      }
      const lbl = days.length <= 7 ? d.label + ' ' + d.dateNum : (i % 2 === 0 ? String(d.dateNum) : '');
      bars += '<text x="' + (x + barW / 2).toFixed(1) + '" y="' + (H - 6) + '" text-anchor="middle" font-size="9" fill="var(--muted)">' + lbl + '</text>';
    });

    return '<svg viewBox="0 0 ' + W + ' ' + H + '" width="100%" height="auto">' + grid + bars + '</svg>';
  }

  function buildRhythmSvg(days) {
    const W = 320, rowH = 20, padL = 34, padR = 8, padT = 16;
    const H = padT + days.length * rowH + 6;
    const trackW = W - padL - padR;

    let out = '';
    [0, 6, 12, 18, 24].forEach(h => {
      const x = padL + (h / 24) * trackW;
      out += '<line x1="' + x.toFixed(1) + '" y1="' + (padT - 2) + '" x2="' + x.toFixed(1) + '" y2="' + (H - 4) + '" stroke="var(--line)" stroke-width="1"/>';
      out += '<text x="' + x.toFixed(1) + '" y="10" text-anchor="middle" font-size="9" fill="var(--muted)">' + pad2(h) + 'h</text>';
    });

    days.forEach((d, idx) => {
      const y = padT + idx * rowH;
      out += '<text x="' + (padL - 5) + '" y="' + (y + 12) + '" text-anchor="end" font-size="9" fill="var(--muted)">' + d.label + ' ' + d.dateNum + '</text>';
      out += '<rect x="' + padL + '" y="' + (y + 3) + '" width="' + trackW + '" height="11" rx="5" fill="var(--chip)"/>';
      d.blocks.forEach(b => {
        const bx = padL + (b.startH / 24) * trackW;
        const bw = Math.max(3, ((b.endH - b.startH) / 24) * trackW);
        const fill = b.kind === 'night' ? 'var(--violet)' : '#9C8BF0';
        out += '<rect x="' + bx.toFixed(1) + '" y="' + (y + 3) + '" width="' + bw.toFixed(1) + '" height="11" rx="4" fill="' + fill + '"/>';
      });
    });

    return '<svg viewBox="0 0 ' + W + ' ' + H + '" width="100%" height="auto">' + out + '</svg>';
  }

  // ---------- RENDER: Tab 4 (Guías) ----------
  function renderGuias() {
    if (currentTab !== 'guias') return;
    const profile = Store.getState().profile;
    const ageM = Store.getAgeMonths(profile.birthDate);
    const currentGuide = Guides.getAgeGuide(ageM);

    let html =
      '<div class="guide-hero">' +
        '<span class="guide-badge">Etapa actual · ' + esc(currentGuide.badge) + '</span>' +
        '<div style="font-size:18px; font-weight:800;">' + esc(currentGuide.title) + '</div>' +
        '<div style="font-size:13px; color:var(--ink-soft); font-weight:600;">' + esc(currentGuide.summary) + '</div>' +
        '<ul style="margin:4px 0 0; padding-left:18px; font-size:14px; display:flex; flex-direction:column; gap:6px;">' +
          currentGuide.points.map(pt => '<li>' + esc(pt) + '</li>').join('') +
        '</ul>' +
      '</div>';

    html += '<div class="label" style="padding:4px 2px 0;">Guías prácticas</div>';
    Guides.TOPIC_GUIDES.forEach(g => {
      html += renderGuideAccordion(g.category, g.title, g.summary, g.points);
    });

    html += '<div class="label" style="padding:6px 2px 0;">Ventanas de sueño por edad</div>';
    Guides.AGE_GUIDES.forEach(g => {
      html += renderGuideAccordion(g.badge, g.title, g.summary, g.points);
    });

    const container = $('guidesContent');
    container.innerHTML = html;
    container.querySelectorAll('.guide-head').forEach(btn => {
      btn.onclick = () => btn.closest('.guide-card').classList.toggle('open');
    });
  }

  function renderGuideAccordion(cat, title, summary, points) {
    return (
      '<div class="guide-card">' +
        '<button class="guide-head">' +
          '<div class="guide-head-text">' +
            '<div class="guide-cat">' + esc(cat) + '</div>' +
            '<div class="guide-title">' + esc(title) + '</div>' +
            '<div class="guide-sum">' + esc(summary) + '</div>' +
          '</div>' +
          '<span class="guide-chev">⌄</span>' +
        '</button>' +
        '<div class="guide-body"><ul>' +
          points.map(p => '<li>' + esc(p) + '</li>').join('') +
        '</ul></div>' +
      '</div>'
    );
  }

  // ---------- QUICK LOG SHEETS ----------
  function openBreastSheet() {
    const active = Store.getActiveFeedTotals();
    if (active) {
      openSheet('Toma de pecho en curso',
        '<div style="text-align:center; padding:8px 0;">' +
          '<div class="label">Duración total</div>' +
          '<div style="font-size:34px; font-weight:800; font-variant-numeric:tabular-nums;" id="shFeedClock">' + fmtClockMs(active.totalMs) + '</div>' +
        '</div>' +
        '<div class="row">' +
          '<button class="chip ' + (active.side === 'left' ? 'sel' : '') + '" id="shLeft">Izquierdo</button>' +
          '<button class="chip ' + (active.side === 'right' ? 'sel' : '') + '" id="shRight">Derecho</button>' +
        '</div>' +
        '<div class="field"><label>Nota (opcional)</label><input class="input" id="shFeedNote" placeholder="Ej. se durmió al pecho"></div>' +
        '<button class="big" id="shFinishFeed">Terminar y guardar</button>' +
        '<button class="big danger" id="shCancelFeed">Descartar</button>',
        (root) => {
          root.querySelector('#shLeft').onclick = () => { Store.switchBreastSide('left'); closeSheet(); };
          root.querySelector('#shRight').onclick = () => { Store.switchBreastSide('right'); closeSheet(); };
          root.querySelector('#shFinishFeed').onclick = () => {
            Store.stopBreastFeed(root.querySelector('#shFeedNote').value.trim());
            closeSheet();
            showToast('Toma guardada');
          };
          root.querySelector('#shCancelFeed').onclick = () => {
            Store.cancelActiveFeed();
            closeSheet();
            showToast('Toma descartada');
          };
        }
      );
      return;
    }

    openSheet('Registrar pecho',
      '<div class="label">Cronómetro en vivo (1 toque)</div>' +
      '<div class="row">' +
        '<button class="big" style="flex:1" id="shStartL">▶ Izquierdo</button>' +
        '<button class="big" style="flex:1" id="shStartR">▶ Derecho</button>' +
      '</div>' +
      '<div style="border-top:1px solid var(--line); padding-top:12px; display:flex; flex-direction:column; gap:10px;">' +
        '<div class="label">O añade una toma ya terminada</div>' +
        '<div class="row" id="shManSide">' +
          '<button class="chip sel" data-side="left">Izq</button>' +
          '<button class="chip" data-side="right">Der</button>' +
          '<button class="chip" data-side="both">Ambos</button>' +
        '</div>' +
        '<div class="field-row">' +
          '<div class="field"><label>Minutos</label><input class="input" type="number" id="shManMin" value="15" min="1" max="120"></div>' +
          '<div class="field"><label>Hora</label><input class="input" type="datetime-local" id="shManTime" value="' + toDatetimeLocal(Date.now()) + '"></div>' +
        '</div>' +
        '<button class="big secondary" id="shSaveMan">Guardar toma pasada</button>' +
      '</div>',
      (root) => {
        let side = 'left';
        root.querySelector('#shStartL').onclick = () => { Store.startBreastFeed('left'); closeSheet(); showToast('Pecho izquierdo iniciado'); };
        root.querySelector('#shStartR').onclick = () => { Store.startBreastFeed('right'); closeSheet(); showToast('Pecho derecho iniciado'); };
        root.querySelectorAll('#shManSide .chip').forEach(b => {
          b.onclick = () => {
            side = b.dataset.side;
            root.querySelectorAll('#shManSide .chip').forEach(x => x.classList.toggle('sel', x === b));
          };
        });
        root.querySelector('#shSaveMan').onclick = () => {
          const mins = Math.max(1, Number(root.querySelector('#shManMin').value) || 15);
          const start = fromDatetimeLocal(root.querySelector('#shManTime').value);
          Store.addEvent({ type: 'feed', method: 'breast', side, start, end: start + mins * 60000 });
          closeSheet();
          showToast('Toma guardada');
        };
      }
    );
  }

  function openBottleSheet() {
    openSheet('Registrar biberón',
      '<div class="label">Toca la cantidad para guardar al instante</div>' +
      '<div class="row">' +
        [60, 90, 120, 150, 180, 210].map(ml => '<button class="chip" data-ml="' + ml + '">' + ml + ' ml</button>').join('') +
      '</div>' +
      '<div class="field-row">' +
        '<div class="field"><label>Otra cantidad (ml)</label><input class="input" type="number" id="shBotMl" value="120" min="5" max="400"></div>' +
        '<div class="field"><label>Hora</label><input class="input" type="datetime-local" id="shBotTime" value="' + toDatetimeLocal(Date.now()) + '"></div>' +
      '</div>' +
      '<div class="field"><label>Nota (opcional)</label><input class="input" id="shBotNote" placeholder="Leche materna / fórmula"></div>' +
      '<button class="big" id="shSaveBot">Guardar biberón</button>',
      (root) => {
        root.querySelectorAll('[data-ml]').forEach(b => {
          b.onclick = () => {
            Store.addEvent({ type: 'feed', method: 'bottle', ml: Number(b.dataset.ml), start: Date.now() });
            closeSheet();
            showToast('Biberón · ' + b.dataset.ml + ' ml guardado');
          };
        });
        root.querySelector('#shSaveBot').onclick = () => {
          const ml = Math.max(5, Number(root.querySelector('#shBotMl').value) || 120);
          const start = fromDatetimeLocal(root.querySelector('#shBotTime').value);
          const note = root.querySelector('#shBotNote').value.trim();
          Store.addEvent({ type: 'feed', method: 'bottle', ml, start, note });
          closeSheet();
          showToast('Biberón guardado');
        };
      }
    );
  }

  function openDiaperSheet() {
    openSheet('Registrar pañal',
      '<div class="label">Guarda en 1 toque</div>' +
      '<div class="row">' +
        '<button class="big" style="flex:1" data-dk="wet">💧 Pis</button>' +
        '<button class="big" style="flex:1" data-dk="dirty">💩 Caca</button>' +
      '</div>' +
      '<button class="big secondary" data-dk="both">💧💩 Pis y caca</button>',
      (root) => {
        root.querySelectorAll('[data-dk]').forEach(b => {
          b.onclick = () => {
            Store.addEvent({ type: 'diaper', kind: b.dataset.dk, start: Date.now() });
            closeSheet();
            showToast('Pañal guardado');
          };
        });
      }
    );
  }

  function openMoreSheet() {
    openSheet('Más registros',
      '<div class="row">' +
        '<button class="big secondary" style="flex:1" id="mSolid">🥣 Sólidos</button>' +
        '<button class="big secondary" style="flex:1" id="mPump">🥛 Extracción</button>' +
      '</div>' +
      '<div class="row">' +
        '<button class="big secondary" style="flex:1" id="mTemp">🌡️ Temp</button>' +
        '<button class="big secondary" style="flex:1" id="mMed">💊 Meds</button>' +
      '</div>' +
      '<div class="row">' +
        '<button class="big secondary" style="flex:1" id="mSleep">😴 Sueño pasado</button>' +
        '<button class="big secondary" style="flex:1" id="mNote">📝 Nota</button>' +
      '</div>',
      (root) => {
        root.querySelector('#mSolid').onclick = () => openQuickDetailSheet('Sólidos', 'Alimento', 'Ej. puré de manzana', (val, note, ts) => {
          Store.addEvent({ type: 'feed', method: 'solid', food: val, note, start: ts });
        });
        root.querySelector('#mPump').onclick = () => openQuickDetailSheet('Extracción', 'Cantidad (ml)', 'Ej. 90', (val, note, ts) => {
          Store.addEvent({ type: 'feed', method: 'pump', ml: Number(val) || 0, note, start: ts });
        }, 'number');
        root.querySelector('#mTemp').onclick = () => openQuickDetailSheet('Temperatura', 'Grados (°C)', 'Ej. 36.8', (val, note, ts) => {
          Store.addEvent({ type: 'health', kind: 'temp', value: val ? val + ' °C' : '', note, start: ts });
        });
        root.querySelector('#mMed').onclick = () => openQuickDetailSheet('Medicación', 'Nombre / dosis', 'Ej. Vitamina D', (val, note, ts) => {
          Store.addEvent({ type: 'health', kind: 'med', value: val, note, start: ts });
        });
        root.querySelector('#mNote').onclick = () => openQuickDetailSheet('Nota rápida', 'Título', 'Ej. primer diente', (val, note, ts) => {
          Store.addEvent({ type: 'health', kind: 'note', value: val, note, start: ts });
        });
        root.querySelector('#mSleep').onclick = () => openManualSleepSheet();
      }
    );
  }

  function openQuickDetailSheet(title, valLabel, placeholder, onSave, inputType) {
    openSheet(title,
      '<div class="field"><label>' + esc(valLabel) + '</label><input class="input" type="' + (inputType || 'text') + '" id="qdVal" placeholder="' + esc(placeholder) + '"></div>' +
      '<div class="field"><label>Hora</label><input class="input" type="datetime-local" id="qdTime" value="' + toDatetimeLocal(Date.now()) + '"></div>' +
      '<div class="field"><label>Nota (opcional)</label><input class="input" id="qdNote" placeholder="Detalles..."></div>' +
      '<button class="big" id="qdSave">Guardar</button>',
      (root) => {
        root.querySelector('#qdSave').onclick = () => {
          onSave(root.querySelector('#qdVal').value.trim(), root.querySelector('#qdNote').value.trim(), fromDatetimeLocal(root.querySelector('#qdTime').value));
          closeSheet();
          showToast('Guardado');
        };
      }
    );
  }

  function openManualSleepSheet() {
    const endTs = Date.now();
    const startTs = endTs - 45 * 60000;
    openSheet('Añadir sueño pasado',
      '<div class="row" id="msKindRow">' +
        '<button class="chip sel" data-kind="nap">Siesta</button>' +
        '<button class="chip" data-kind="night">Noche</button>' +
      '</div>' +
      '<div class="field"><label>Inicio</label><input class="input" type="datetime-local" id="msStart" value="' + toDatetimeLocal(startTs) + '"></div>' +
      '<div class="field"><label>Despertó</label><input class="input" type="datetime-local" id="msEnd" value="' + toDatetimeLocal(endTs) + '"></div>' +
      '<div class="field"><label>Nota (opcional)</label><input class="input" id="msNote" placeholder="Ej. en carrito"></div>' +
      '<button class="big" id="msSave">Guardar sueño</button>',
      (root) => {
        let kind = 'nap';
        root.querySelectorAll('#msKindRow .chip').forEach(b => {
          b.onclick = () => {
            kind = b.dataset.kind;
            root.querySelectorAll('#msKindRow .chip').forEach(x => x.classList.toggle('sel', x === b));
          };
        });
        root.querySelector('#msSave').onclick = () => {
          const s = fromDatetimeLocal(root.querySelector('#msStart').value);
          const e = fromDatetimeLocal(root.querySelector('#msEnd').value);
          if (e <= s) { showToast('La hora de fin debe ser posterior'); return; }
          Store.addEvent({ type: 'sleep', kind, start: s, end: e, note: root.querySelector('#msNote').value.trim() });
          closeSheet();
          showToast('Sueño añadido');
        };
      }
    );
  }

  function openEditEventSheet(id) {
    const ev = Store.getState().events.find(x => x.id === id);
    if (!ev) return;

    let extraFields = '';
    if (ev.type === 'sleep') {
      extraFields =
        '<div class="row" id="edKind">' +
          '<button class="chip ' + (ev.kind !== 'night' ? 'sel' : '') + '" data-k="nap">Siesta</button>' +
          '<button class="chip ' + (ev.kind === 'night' ? 'sel' : '') + '" data-k="night">Noche</button>' +
        '</div>' +
        '<div class="field"><label>Inicio</label><input class="input" type="datetime-local" id="edStart" value="' + toDatetimeLocal(ev.start) + '"></div>' +
        '<div class="field"><label>Fin</label><input class="input" type="datetime-local" id="edEnd" value="' + toDatetimeLocal(ev.end || ev.start + 1800000) + '"></div>';
    } else {
      extraFields =
        '<div class="field"><label>Hora</label><input class="input" type="datetime-local" id="edStart" value="' + toDatetimeLocal(ev.start) + '"></div>';
      if (ev.type === 'feed' && (ev.method === 'bottle' || ev.method === 'pump')) {
        extraFields += '<div class="field"><label>Cantidad (ml)</label><input class="input" type="number" id="edMl" value="' + (ev.ml || 0) + '"></div>';
      }
    }

    openSheet('Editar registro',
      extraFields +
      '<div class="field"><label>Nota</label><input class="input" id="edNote" value="' + esc(ev.note || '') + '"></div>' +
      '<button class="big" id="edSave">Guardar cambios</button>' +
      '<button class="big danger" id="edDel">Eliminar registro</button>',
      (root) => {
        let kind = ev.kind;
        root.querySelectorAll('#edKind .chip').forEach(b => {
          b.onclick = () => {
            kind = b.dataset.k;
            root.querySelectorAll('#edKind .chip').forEach(x => x.classList.toggle('sel', x === b));
          };
        });
        root.querySelector('#edSave').onclick = () => {
          const patch = {
            start: fromDatetimeLocal(root.querySelector('#edStart').value),
            note: root.querySelector('#edNote').value.trim()
          };
          if (ev.type === 'sleep') {
            patch.kind = kind;
            patch.end = fromDatetimeLocal(root.querySelector('#edEnd').value);
            if (patch.end <= patch.start) { showToast('El fin debe ser posterior al inicio'); return; }
          }
          const mlEl = root.querySelector('#edMl');
          if (mlEl) patch.ml = Number(mlEl.value) || 0;
          Store.updateEvent(id, patch);
          closeSheet();
          showToast('Actualizado');
        };
        root.querySelector('#edDel').onclick = () => {
          Store.deleteEvent(id);
          closeSheet();
          showToast('Registro eliminado');
        };
      }
    );
  }

  // ---------- PROFILE & DATA SHEET ----------
  function openProfileSheet() {
    const p = Store.getState().profile;
    openSheet('Perfil y datos',
      '<div class="field"><label>Nombre del bebé</label><input class="input" id="pfName" value="' + esc(p.name) + '"></div>' +
      '<div class="field"><label>Fecha de nacimiento</label><input class="input" type="date" id="pfBirth" value="' + esc(p.birthDate) + '"></div>' +
      '<div class="field"><label>Siestas al día</label>' +
        '<div class="row" id="pfNapMode">' +
          ['auto', 1, 2, 3, 4].map(v => '<button class="chip ' + (String(p.napMode) === String(v) ? 'sel' : '') + '" data-nm="' + v + '">' + (v === 'auto' ? 'Auto' : v) + '</button>').join('') +
        '</div>' +
      '</div>' +
      '<div class="field-row">' +
        '<div class="field"><label>Despertar habitual</label><input class="input" type="time" id="pfWake" value="' + esc(p.wakeTarget || '07:00') + '"></div>' +
        '<div class="field"><label>Noche habitual</label><input class="input" type="time" id="pfBed" value="' + esc(p.bedTarget || '20:00') + '"></div>' +
      '</div>' +
      '<div class="field"><label>Aviso antes de la siesta</label>' +
        '<div class="row" id="pfRem">' +
          [0, 10, 15, 30].map(m => '<button class="chip ' + (Number(p.reminderLead) === m ? 'sel' : '') + '" data-rm="' + m + '">' + (m === 0 ? 'No' : m + ' min') + '</button>').join('') +
        '</div>' +
      '</div>' +
      '<button class="big" id="pfSave">Guardar perfil</button>' +
      '<div style="border-top:1px solid var(--line); padding-top:12px; display:flex; flex-direction:column; gap:8px;">' +
        '<div class="label">Compartir y copia de seguridad (sin servidor)</div>' +
        '<button class="big secondary" id="pfShareToday">📤 Compartir resumen de hoy</button>' +
        '<div class="row">' +
          '<button class="chip" id="pfExport">⬇ Exportar copia</button>' +
          '<button class="chip" id="pfImport">⬆ Importar copia</button>' +
        '</div>' +
        '<input type="file" id="pfImportFile" accept="application/json" style="display:none">' +
      '</div>',
      (root) => {
        let napMode = p.napMode || 'auto';
        let reminderLead = Number(p.reminderLead) || 0;

        root.querySelectorAll('#pfNapMode .chip').forEach(b => {
          b.onclick = () => {
            napMode = b.dataset.nm === 'auto' ? 'auto' : Number(b.dataset.nm);
            root.querySelectorAll('#pfNapMode .chip').forEach(x => x.classList.toggle('sel', x === b));
          };
        });
        root.querySelectorAll('#pfRem .chip').forEach(b => {
          b.onclick = () => {
            reminderLead = Number(b.dataset.rm);
            root.querySelectorAll('#pfRem .chip').forEach(x => x.classList.toggle('sel', x === b));
            if (reminderLead > 0 && !Audio.hasNative() && 'Notification' in global && Notification.permission === 'default') {
              Notification.requestPermission().catch(() => {});
            }
          };
        });

        root.querySelector('#pfSave').onclick = () => {
          Store.updateProfile({
            name: root.querySelector('#pfName').value.trim() || 'Bebé',
            birthDate: root.querySelector('#pfBirth').value,
            napMode,
            wakeTarget: root.querySelector('#pfWake').value || '07:00',
            bedTarget: root.querySelector('#pfBed').value || '20:00',
            reminderLead
          });
          lastReminderKey = ''; // Force reminder reschedule
          closeSheet();
          showToast('Perfil guardado');
        };

        root.querySelector('#pfShareToday').onclick = () => shareTodaySummary();
        root.querySelector('#pfExport').onclick = () => exportBackup();
        const fileIn = root.querySelector('#pfImportFile');
        root.querySelector('#pfImport').onclick = () => fileIn.click();
        fileIn.onchange = () => {
          const f = fileIn.files && fileIn.files[0];
          if (!f) return;
          const reader = new FileReader();
          reader.onload = () => {
            try {
              Store.importJSON(reader.result);
              closeSheet();
              showToast('Copia restaurada');
            } catch (err) {
              showToast('Archivo no válido');
            }
          };
          reader.readAsText(f);
        };
      }
    );
  }

  function shareTodaySummary() {
    const state = Store.getState();
    const todayStart = Store.startOfDay(Date.now());
    const evs = Store.getEventsForDay(todayStart);
    const plan = Sleep.computePlan(state, Date.now());
    const lines = ['🌙 Resumen de ' + state.profile.name + ' (SophÍA)'];
    if (plan.status === 'sleeping') lines.push('Ahora: durmiendo desde las ' + fmtTime(plan.activeSleep.start));
    else if (plan.nextEvent) lines.push('Próxima ' + plan.nextEvent.label.toLowerCase() + ': ~' + fmtTime(plan.nextEvent.start));

    evs.forEach(e => {
      if (e.type === 'sleep' && e.end) {
        lines.push('• ' + fmtTime(e.start) + '–' + fmtTime(e.end) + ' ' + (e.kind === 'night' ? 'Noche' : 'Siesta') + ' (' + fmtDurMin((e.end - e.start) / 60000) + ')');
      } else if (e.type === 'feed') {
        const det = e.method === 'bottle' ? 'Biberón ' + (e.ml || '') + ' ml' : (e.method === 'breast' ? 'Pecho' : e.method);
        lines.push('• ' + fmtTime(e.start) + ' ' + det);
      } else if (e.type === 'diaper') {
        lines.push('• ' + fmtTime(e.start) + ' Pañal (' + e.kind + ')');
      }
    });
    const text = lines.join('\n');

    if (global.SophiaNative && typeof global.SophiaNative.shareText === 'function') {
      global.SophiaNative.shareText('Resumen de ' + state.profile.name, text);
    } else if (navigator.share) {
      navigator.share({ title: 'SophÍA', text }).catch(() => {});
    } else if (navigator.clipboard) {
      navigator.clipboard.writeText(text).then(() => showToast('Resumen copiado'));
    } else {
      showToast('Resumen listo');
    }
  }

  function exportBackup() {
    const json = Store.exportJSON();
    if (global.SophiaNative && typeof global.SophiaNative.shareText === 'function') {
      global.SophiaNative.shareText('Copia de seguridad SophÍA', json);
      return;
    }
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'sophia-copia-' + new Date().toISOString().slice(0, 10) + '.json';
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
    showToast('Copia descargada');
  }

  // ---------- Android Native Update Banner ----------
  function onUpdateAvailable() {
    const b = $('updateBanner');
    b.classList.remove('hidden');
    b.disabled = false;
    b.textContent = '⬆ Nueva versión · toca para actualizar';
  }

  function onUpdateFailed() {
    const b = $('updateBanner');
    b.disabled = false;
    b.textContent = '⬆ Falló la actualización · toca para reintentar';
  }

  // ---------- Master Render ----------
  function renderAll() {
    applyTheme();
    renderHeader();
    if (currentTab === 'hoy') renderHoy();
    else syncNapReminder(Sleep.computePlan(Store.getState(), Date.now()));
    renderAudio();
    if (currentTab === 'resumen') renderResumen();
    if (currentTab === 'guias') renderGuias();
  }

  // ---------- Wire Events & Boot ----------
  function boot() {
    Audio.init();

    // Bottom tabs
    document.querySelectorAll('.nav-tab').forEach(b => {
      b.onclick = () => setTab(b.dataset.tab);
    });

    // Header actions
    $('profileBtn').onclick = openProfileSheet;
    $('ageHintBanner').onclick = openProfileSheet;
    $('nightBtn').onclick = () => {
      const cur = !!Store.getState().profile.nightMode;
      Store.updateProfile({ nightMode: !cur });
    };

    // Quick log buttons
    $('qBreast').onclick = openBreastSheet;
    $('qBottle').onclick = openBottleSheet;
    $('qDiaper').onclick = openDiaperSheet;
    $('qMore').onclick = openMoreSheet;
    $('addPastSleepBtn').onclick = openManualSleepSheet;

    // Day nav
    $('prevDayBtn').onclick = () => { dayOffset--; renderHoy(); };
    $('nextDayBtn').onclick = () => { if (dayOffset < 0) { dayOffset++; renderHoy(); } };

    // Audio controls
    $('noiseBtn').onclick = () => Audio.toggleNoise();
    $('songBtn').onclick = () => Audio.toggleSong();
    document.querySelectorAll('#types .chip').forEach(b => {
      b.onclick = () => Audio.setNoiseType(b.dataset.type);
    });
    document.querySelectorAll('#levels .chip').forEach(b => {
      b.onclick = () => Audio.setWebLevel(b.dataset.level);
    });
    $('noiseVolSlider').oninput = (e) => {
      const p = Number(e.target.value) / 100;
      Audio.setNoiseVolume(p * p);
    };
    $('songVolSlider').oninput = (e) => {
      const p = Number(e.target.value) / 100;
      Audio.setSongVolume(p * p);
    };
    $('loop').onclick = () => Audio.setSongLoop(!Audio.getState().songLoop);
    document.querySelectorAll('#timers .chip').forEach(b => {
      b.onclick = () => Audio.setTimer(Number(b.dataset.min));
    });
    $('stopAll').onclick = () => Audio.stopAll();

    // Mini audio bar
    $('miniJumpBtn').onclick = () => setTab('sonidos');
    $('miniStopBtn').onclick = () => Audio.stopAll();

    // Stats range
    document.querySelectorAll('#statsRangeRow .chip').forEach(b => {
      b.onclick = () => {
        statsDays = Number(b.dataset.days) || 7;
        document.querySelectorAll('#statsRangeRow .chip').forEach(x => x.classList.toggle('sel', x === b));
        renderResumen();
      };
    });

    // Sheet close
    $('sheetClose').onclick = closeSheet;
    $('sheetBackdrop').onclick = (e) => { if (e.target === $('sheetBackdrop')) closeSheet(); };

    // Android update button
    $('updateBanner').onclick = () => {
      if (global.SophiaNative && typeof global.SophiaNative.installUpdate === 'function') {
        const started = global.SophiaNative.installUpdate();
        if (started) {
          $('updateBanner').disabled = true;
          $('updateBanner').textContent = 'Descargando actualización…';
        }
      }
    };

    // Subscriptions
    Store.subscribe(renderAll);
    Audio.subscribe(renderAudio);

    // Live 1-second tick for active timers (sleep / breastfeeding) & 30s wake refresh
    let tickCount = 0;
    setInterval(() => {
      tickCount++;
      const st = Store.getState();
      if (currentTab === 'hoy' && (st.active.sleep || st.active.feed || tickCount % 20 === 0)) {
        renderHoy();
      }
      if (sheetOpen && st.active.feed) {
        const clk = $('shFeedClock');
        if (clk) clk.textContent = fmtClockMs(Store.getActiveFeedTotals().totalMs);
      }
    }, 1000);

    // Check if Android already found an update before page finished loading
    if (global.SophiaNative && typeof global.SophiaNative.hasUpdate === 'function') {
      try { if (global.SophiaNative.hasUpdate()) onUpdateAvailable(); } catch (e) {}
    }

    renderAll();

    // Register Service Worker on HTTPS/HTTP (skip on file:// in Android WebView)
    if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
      navigator.serviceWorker.register('sw.js').catch(() => {});
    }
  }

  global.SophiaApp = {
    handleBack,
    onUpdateAvailable,
    onUpdateFailed,
    setInsets: (topPx, bottomPx) => {
      document.documentElement.style.setProperty('--sat', topPx + 'px');
      document.documentElement.style.setProperty('--sab', bottomPx + 'px');
    }
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})(window);
