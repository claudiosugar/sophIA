/* SophIA — Napper-style dynamic sleep prediction & analytics engine */
(function (global) {
  'use strict';

  const MIN = 60000;
  const HOUR = 3600000;

  // Science-based age baselines (minutes)
  // wakeWindows: progressive wake windows through the day [first, ..., beforeBed]
  const AGE_BASELINES = [
    { maxMonths: 1.5, naps: 5, ww: [45, 50, 55, 60, 60, 65], napMin: 55, nightMin: 540, totalMin: 930, label: 'Recién nacido (0–6 sem)' },
    { maxMonths: 3,   naps: 4, ww: [60, 75, 80, 85, 95],     napMin: 60, nightMin: 580, totalMin: 880, label: '1,5–3 meses' },
    { maxMonths: 4.5, naps: 4, ww: [80, 95, 100, 105, 115],  napMin: 55, nightMin: 620, totalMin: 860, label: '3–4 meses' },
    { maxMonths: 6.5, naps: 3, ww: [110, 130, 140, 155],     napMin: 65, nightMin: 650, totalMin: 850, label: '5–6 meses' },
    { maxMonths: 9,   naps: 3, ww: [135, 155, 165, 185],     napMin: 65, nightMin: 660, totalMin: 840, label: '7–8 meses' },
    { maxMonths: 12,  naps: 2, ww: [175, 200, 225],          napMin: 75, nightMin: 670, totalMin: 820, label: '9–12 meses' },
    { maxMonths: 16,  naps: 2, ww: [195, 215, 240],          napMin: 75, nightMin: 675, totalMin: 810, label: '12–16 meses' },
    { maxMonths: 24,  naps: 1, ww: [290, 320],               napMin: 110, nightMin: 680, totalMin: 790, label: '16–24 meses' },
    { maxMonths: 99,  naps: 1, ww: [330, 345],               napMin: 90, nightMin: 670, totalMin: 760, label: '2+ años' }
  ];

  function getBaseline(ageMonths, napMode) {
    const m = (ageMonths === null || ageMonths === undefined) ? 5 : ageMonths;
    let base = AGE_BASELINES.find(b => m <= b.maxMonths) || AGE_BASELINES[AGE_BASELINES.length - 1];
    base = {
      naps: base.naps,
      ww: base.ww.slice(),
      napMin: base.napMin,
      nightMin: base.nightMin,
      totalMin: base.totalMin,
      label: base.label
    };

    if (napMode && napMode !== 'auto') {
      const targetNaps = Math.max(1, Math.min(4, Number(napMode)));
      if (targetNaps !== base.naps) {
        const avgW = base.ww.reduce((a, b) => a + b, 0) / base.ww.length;
        const count = targetNaps + 1;
        // Spread total awake time smoothly from shorter morning window to longer evening window
        const totalAwake = Math.max(480, 1440 - base.totalMin);
        const step = totalAwake / count;
        const custom = [];
        for (let i = 0; i < count; i++) {
          const factor = 0.88 + (0.24 * i) / Math.max(1, count - 1);
          custom.push(Math.round(Math.max(45, Math.min(390, step * factor))));
        }
        base.naps = targetNaps;
        base.ww = custom;
        base.napMin = targetNaps === 1 ? 105 : (targetNaps === 2 ? 75 : 55);
      }
    }
    return base;
  }

  function parseHM(hm, dayStartMs) {
    const parts = (hm || '07:00').split(':').map(Number);
    const h = isNaN(parts[0]) ? 7 : parts[0];
    const m = isNaN(parts[1]) ? 0 : parts[1];
    return dayStartMs + h * HOUR + m * MIN;
  }

  // Learn baby's personal wake-window & nap-duration averages from last 7 days
  function learnFromHistory(events, nowTs, baseline) {
    const cutoff = nowTs - 7 * 86400000;
    const sleeps = events
      .filter(e => e.type === 'sleep' && e.end && e.end >= cutoff)
      .sort((a, b) => a.start - b.start);

    const wakeDurations = [];
    const napDurations = [];

    for (let i = 0; i < sleeps.length; i++) {
      const s = sleeps[i];
      const durMin = (s.end - s.start) / MIN;
      if (s.kind === 'nap' && durMin >= 15 && durMin <= 210) {
        napDurations.push(durMin);
      }
      if (i > 0) {
        const prev = sleeps[i - 1];
        const gapMin = (s.start - prev.end) / MIN;
        // Only count realistic daytime wake windows (30m to 7h)
        const startHour = new Date(prev.end).getHours();
        if (gapMin >= 30 && gapMin <= 420 && startHour >= 5 && startHour <= 21) {
          wakeDurations.push(gapMin);
        }
      }
    }

    const avgBaseWW = baseline.ww.reduce((a, b) => a + b, 0) / baseline.ww.length;
    let wwScale = 1;
    if (wakeDurations.length >= 3) {
      const histAvgWW = wakeDurations.reduce((a, b) => a + b, 0) / wakeDurations.length;
      const weight = Math.min(0.65, wakeDurations.length / 18);
      const blended = avgBaseWW * (1 - weight) + histAvgWW * weight;
      wwScale = Math.max(0.75, Math.min(1.25, blended / avgBaseWW));
    }

    let napMin = baseline.napMin;
    if (napDurations.length >= 3) {
      const histNap = napDurations.reduce((a, b) => a + b, 0) / napDurations.length;
      const weight = Math.min(0.6, napDurations.length / 15);
      napMin = Math.round(baseline.napMin * (1 - weight) + histNap * weight);
    }

    return {
      ww: baseline.ww.map(w => Math.round(w * wwScale)),
      napMin: Math.max(30, Math.min(150, napMin)),
      samples: wakeDurations.length
    };
  }

  /**
   * Computes real-time sleep status, sleep pressure, next sweet spot,
   * and predicted remaining naps + bedtime for today.
   */
  function computePlan(state, nowTs) {
    const now = nowTs || Date.now();
    const profile = state.profile || {};
    const ageMonths = global.SophiaStore.getAgeMonths(profile.birthDate, now);
    const baseline = getBaseline(ageMonths, profile.napMode);
    const learned = learnFromHistory(state.events || [], now, baseline);

    const todayStart = global.SophiaStore.startOfDay(now);
    const todayEnd = todayStart + 86400000;
    const wakeDefault = parseHM(profile.wakeTarget || '07:00', todayStart);
    const bedTarget = parseHM(profile.bedTarget || '20:00', todayStart);

    // Gather completed sleep events relevant to today (including night sleep that ended this morning)
    const sleeps = (state.events || [])
      .filter(e => e.type === 'sleep' && e.end && e.end >= todayStart - 2 * HOUR && e.start < todayEnd)
      .sort((a, b) => a.start - b.start);

    // Identify morning wake-up & today's completed naps
    const morningNight = sleeps.find(s => s.kind === 'night' && s.end >= todayStart + 4 * HOUR && s.end <= todayStart + 11 * HOUR);
    const todayNaps = sleeps.filter(s => s.kind === 'nap' && s.start >= todayStart + 5 * HOUR);
    const activeSleep = state.active && state.active.sleep ? state.active.sleep : null;

    // Last wake time
    let lastSleepEnd = null;
    if (sleeps.length > 0) {
      lastSleepEnd = sleeps[sleeps.length - 1].end;
    } else if (now >= wakeDefault) {
      lastSleepEnd = wakeDefault;
    } else {
      lastSleepEnd = todayStart;
    }

    const napsDone = todayNaps.length;
    const totalNapsPlanned = baseline.naps;

    // Short nap recovery: if the most recent nap was < 35 min, shorten the next wake window by 15%
    let shortNapFactor = 1;
    if (todayNaps.length > 0) {
      const lastNap = todayNaps[todayNaps.length - 1];
      const durMin = (lastNap.end - lastNap.start) / MIN;
      if (durMin < 35) shortNapFactor = 0.85;
    }

    const predictions = [];
    let cursor = lastSleepEnd;
    let napIdx = napsDone;

    if (activeSleep) {
      // Currently sleeping: project wake-up from active sleep first
      const elapsedMin = (now - activeSleep.start) / MIN;
      const expectedEnd = activeSleep.kind === 'night'
        ? Math.max(now + 30 * MIN, activeSleep.start + baseline.nightMin * MIN)
        : Math.max(now + 10 * MIN, activeSleep.start + Math.max(learned.napMin, elapsedMin + 10) * MIN);

      if (activeSleep.kind === 'nap') {
        napIdx += 1;
        cursor = expectedEnd;
      } else {
        // Night sleep active -> no daytime predictions needed right now
        return {
          status: 'sleeping',
          activeSleep,
          ageMonths,
          baseline,
          learned,
          awakeMin: 0,
          sleepMin: Math.max(0, Math.round((now - activeSleep.start) / MIN)),
          pressure: 0,
          nextEvent: null,
          predictions: [],
          hasRealWakeToday: !!morningNight || todayNaps.length > 0
        };
      }
    }

    // Build remaining naps for today
    for (let i = napIdx; i < totalNapsPlanned; i++) {
      const wwBase = learned.ww[Math.min(i, learned.ww.length - 1)];
      const wwMin = Math.round(wwBase * (i === napIdx ? shortNapFactor : 1));
      const predStart = cursor + wwMin * MIN;
      const predEnd = predStart + learned.napMin * MIN;

      // Avoid suggesting a nap right on top of bedtime
      if (predStart >= bedTarget - 45 * MIN) break;

      predictions.push({
        kind: 'nap',
        napNumber: i + 1,
        label: 'Siesta ' + (i + 1),
        start: predStart,
        end: predEnd,
        windowStart: predStart - 10 * MIN,
        windowEnd: predStart + 10 * MIN,
        wwMin: wwMin
      });
      cursor = predEnd;
    }

    // Project bedtime after the last nap (or last wake)
    const lastWW = learned.ww[learned.ww.length - 1];
    let predBed = cursor + Math.round(lastWW * (predictions.length === 0 ? shortNapFactor : 1)) * MIN;
    // Gently pull bedtime toward realistic evening window (never before 18:15 unless extreme)
    const earliestBed = todayStart + 18 * HOUR + 15 * MIN;
    const latestBed = todayStart + 22 * HOUR + 30 * MIN;
    if (predBed < earliestBed && predictions.length === 0 && napsDone > 0) {
      predBed = Math.max(predBed, earliestBed - 30 * MIN);
    }
    if (predBed > latestBed) predBed = latestBed;

    predictions.push({
      kind: 'night',
      label: 'Hora de dormir',
      start: predBed,
      end: predBed + baseline.nightMin * MIN,
      windowStart: predBed - 15 * MIN,
      windowEnd: predBed + 15 * MIN,
      wwMin: lastWW
    });

    const nextEvent = predictions[0] || null;
    const awakeMin = activeSleep ? 0 : Math.max(0, Math.round((now - lastSleepEnd) / MIN));
    const currentWW = nextEvent ? nextEvent.wwMin : learned.ww[0];
    const pressure = activeSleep
      ? 0
      : Math.max(0, Math.min(115, Math.round((awakeMin / Math.max(30, currentWW)) * 100)));

    return {
      status: activeSleep ? 'sleeping' : 'awake',
      activeSleep,
      ageMonths,
      baseline,
      learned,
      awakeMin,
      sleepMin: activeSleep ? Math.max(0, Math.round((now - activeSleep.start) / MIN)) : 0,
      lastSleepEnd,
      currentWW,
      pressure,
      nextEvent,
      predictions,
      hasRealWakeToday: !!morningNight || todayNaps.length > 0
    };
  }

  // ---------- Statistics for Resumen tab ----------
  function computeStats(events, daysCount, nowTs) {
    const now = nowTs || Date.now();
    const todayStart = global.SophiaStore.startOfDay(now);
    const days = [];

    for (let i = daysCount - 1; i >= 0; i--) {
      const dStart = todayStart - i * 86400000;
      const dEnd = dStart + 86400000;
      let napMin = 0;
      let nightMin = 0;
      let napCount = 0;
      let feedCount = 0;
      let feedMl = 0;
      let diaperCount = 0;
      const blocks = []; // [{ startH, endH, kind }] for 24h rhythm chart

      for (let j = 0; j < events.length; j++) {
        const e = events[j];
        if (e.type === 'sleep' && e.end) {
          const overlapStart = Math.max(e.start, dStart);
          const overlapEnd = Math.min(e.end, dEnd);
          if (overlapEnd > overlapStart) {
            const mins = (overlapEnd - overlapStart) / MIN;
            if (e.kind === 'night') nightMin += mins;
            else napMin += mins;
            blocks.push({
              startH: (overlapStart - dStart) / HOUR,
              endH: (overlapEnd - dStart) / HOUR,
              kind: e.kind || 'nap'
            });
          }
          if (e.kind !== 'night' && e.start >= dStart && e.start < dEnd) {
            napCount++;
          }
        } else if (e.start >= dStart && e.start < dEnd) {
          if (e.type === 'feed') {
            feedCount++;
            if (e.ml) feedMl += Number(e.ml) || 0;
          } else if (e.type === 'diaper') {
            diaperCount++;
          }
        }
      }

      const d = new Date(dStart);
      const weekday = ['D', 'L', 'M', 'X', 'J', 'V', 'S'][d.getDay()];
      days.push({
        dayStart: dStart,
        label: weekday,
        dateNum: d.getDate(),
        napMin: Math.round(napMin),
        nightMin: Math.round(nightMin),
        totalSleepMin: Math.round(napMin + nightMin),
        napCount,
        feedCount,
        feedMl,
        diaperCount,
        blocks
      });
    }

    const activeDays = days.filter(d => d.totalSleepMin > 0);
    const denom = Math.max(1, activeDays.length);
    const totalSleepAvg = activeDays.length ? Math.round(activeDays.reduce((s, d) => s + d.totalSleepMin, 0) / denom) : 0;
    const nightAvg = activeDays.length ? Math.round(activeDays.reduce((s, d) => s + d.nightMin, 0) / denom) : 0;
    const napAvgMin = activeDays.length ? Math.round(activeDays.reduce((s, d) => s + d.napMin, 0) / denom) : 0;
    const napsPerDay = activeDays.length ? Math.round((activeDays.reduce((s, d) => s + d.napCount, 0) / denom) * 10) / 10 : 0;

    const feedDays = days.filter(d => d.feedCount > 0);
    const feedsPerDay = feedDays.length ? Math.round((feedDays.reduce((s, d) => s + d.feedCount, 0) / feedDays.length) * 10) / 10 : 0;
    const diaperDays = days.filter(d => d.diaperCount > 0);
    const diapersPerDay = diaperDays.length ? Math.round((diaperDays.reduce((s, d) => s + d.diaperCount, 0) / diaperDays.length) * 10) / 10 : 0;

    return {
      days,
      hasData: activeDays.length > 0 || feedDays.length > 0 || diaperDays.length > 0,
      summary: {
        totalSleepAvg,
        nightAvg,
        napAvgMin,
        napsPerDay,
        feedsPerDay,
        diapersPerDay
      }
    };
  }

  global.SophiaSleep = {
    getBaseline,
    computePlan,
    computeStats
  };
})(window);
