(function () {
  const YT_URL = 'https://youtube.com/@ayman-2021?si=dUaCf-yge_TH6K94';
  const STORAGE_KEY = 'diy_gd_settings_v1';
  const DISMISSED_MSG_KEY = 'diy_gd_dismissed_msg_id';
  const PENDING_STATS_KEY = 'diy_gd_pending_stats_v1';
  const SEEN_EVENTS_KEY = 'diy_gd_seen_events_v1';

  const state = {
    mode: 'classic', // 'classic' | 'visual' | 'tracking'
    isRunning: false,
    referenceFreq: null,
    smoothedDiff: 0,
    lastValidFreq: null,
    holdCounter: 0,
    maxHoldUpdates: 4,

    // إعدادات النظام الأول والثاني
    toleranceHz: 0.5,
    spanHz: 50,
    smoothing: 0.3,
    soundEnabled: false,
    vibrationEnabled: false,

    // مؤشرات الكاشف المرئي الإضافية (المسار والذروة التقديرية والنبض وعدد الأقواس المتحركة)
    visualPeakAbsDiff: 0,
    visualPulsePhase: false,
    visualArcCount: 2,

    // إعدادات النظام الثالث (التتبع الترددي)
    trackToleranceHz: 0.5,
    trackSpanHz: 50,
    companionFreq: null,
    activeJumpUntil: 0,
    lastJumpDiff: 0,
    lastJumpClass: 'تتبع مستقر',

    // نطاق التردد المشترك
    band: {
      enabled: false,
      minHz: 14500,
      maxHz: 15000
    },

    // إعدادات وحالة وضع البلوتوث (استقبال فقط بدون إرسال صوت للبلوتوث ومنع السقوط على المايك الداخلي)
    bt: {
      enabled: false,
      receiveOnly: true,
      preventOutputToBt: true,
      preventInternalMicFallback: true,
      externalSpeakerDiffAlert: true,
      connected: false,
      deviceName: '',
      status: 'disconnected' // 'disconnected' | 'connecting' | 'connected' | 'error'
    },

    // إعدادات وحالة حارس التدرج والاستقرار (يفعّل فقط عند تفعيل وربط البلوتوث)
    stepGuard: {
      enabled: true,
      maxJumpHz: 300,           // رفض القفزات الفجائية المباشرة التي تتجاوز 300 Hz
      maxRateHzPerSec: 50,      // رفض التنقل الذي يتجاوز 50 Hz/ثانية دون استقرار
      stabilityWindowMs: 400,   // نافذة زمنية (مللي ثانية) للتحقق من استقرار الإشارة
      stabilityMaxDeltaHz: 8,   // أقصى تغير مسموح أثناء فترة التحقق لاعتبار القراءة مستقرة
      lastAcceptedFreq: null,
      lastAcceptedTs: null,
      candidateFreq: null,
      candidateStartTs: null,
      rejectedJumpCount: 0
    },

    // سلوك التردد المعتمد (الضربات المتتابعة + شبه ثابت / زيادة تدريجية / نقصان تدريجي)
    pulseBehavior: {
      enabled: true,
      minConsecutivePulses: 2,  // مرونة أعلى لتجاوب الأقواس دون تأخير طويل
      maxGapMs: 2500,           // فجوة زمنية أوسع بين القراءات
      steadyDeltaHz: 15,        // هامش التغير الذي يُعدّ شبه ثابت
      maxStepHz: 500,           // خطوة تدرج أوسع لتجنب حجب القراءات الحقيقية
      history: [],              // [{ freq, ts }]
      confirmedTrend: 'none',   // 'none' | 'steady' | 'rising' | 'falling'
      lastConfirmedFreq: null,
      lastPulseTs: null
    }
  };

  const engine = new AudioFrequencyEngine();
  let cameraStream = null;
  let jumpResetTimer = null;
  let lastVibTs = 0;
  let btAlertAudioEl = null;
  let btAlertStreamDest = null;

  const $ = (id) => document.getElementById(id);

  function loadSettings() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return;
      const saved = JSON.parse(raw);
      if (typeof saved.toleranceHz === 'number') state.toleranceHz = clamp(saved.toleranceHz, 0, 50);
      if (typeof saved.spanHz === 'number') state.spanHz = clamp(saved.spanHz, 1, 1000);
      if (typeof saved.smoothing === 'number') state.smoothing = clamp(saved.smoothing, 0.05, 1);
      if (typeof saved.soundEnabled === 'boolean') state.soundEnabled = saved.soundEnabled;
      if (typeof saved.vibrationEnabled === 'boolean') state.vibrationEnabled = saved.vibrationEnabled;
      if (typeof saved.trackToleranceHz === 'number') state.trackToleranceHz = clamp(saved.trackToleranceHz, 0, 50);
      if (typeof saved.trackSpanHz === 'number') state.trackSpanHz = clamp(saved.trackSpanHz, 1, 1000);
      if (saved.band && typeof saved.band === 'object') {
        state.band.enabled = Boolean(saved.band.enabled);
        state.band.minHz = Math.max(1, Number(saved.band.minHz) || 14500);
        state.band.maxHz = Math.max(state.band.minHz + 1, Number(saved.band.maxHz) || 15000);
      }

      if (saved.bt && typeof saved.bt === 'object') {
        state.bt.enabled = Boolean(saved.bt.enabled);
        state.bt.receiveOnly = true;
        state.bt.preventOutputToBt = true;
        state.bt.preventInternalMicFallback =
          typeof saved.bt.preventInternalMicFallback === 'boolean'
            ? saved.bt.preventInternalMicFallback
            : true;
        state.bt.externalSpeakerDiffAlert =
          typeof saved.bt.externalSpeakerDiffAlert === 'boolean'
            ? saved.bt.externalSpeakerDiffAlert
            : true;
        if (typeof saved.bt.deviceName === 'string') {
          state.bt.deviceName = saved.bt.deviceName.slice(0, 80);
        }
      }

      if (saved.stepGuard && typeof saved.stepGuard === 'object') {
        state.stepGuard.enabled =
          typeof saved.stepGuard.enabled === 'boolean' ? saved.stepGuard.enabled : true;
        if (typeof saved.stepGuard.maxJumpHz === 'number') {
          state.stepGuard.maxJumpHz = clamp(saved.stepGuard.maxJumpHz, 1, 10000);
        }
        if (typeof saved.stepGuard.maxRateHzPerSec === 'number') {
          state.stepGuard.maxRateHzPerSec = clamp(saved.stepGuard.maxRateHzPerSec, 1, 5000);
        }
        if (typeof saved.stepGuard.stabilityWindowMs === 'number') {
          state.stepGuard.stabilityWindowMs = clamp(saved.stepGuard.stabilityWindowMs, 50, 5000);
        }
        if (typeof saved.stepGuard.stabilityMaxDeltaHz === 'number') {
          state.stepGuard.stabilityMaxDeltaHz = clamp(saved.stepGuard.stabilityMaxDeltaHz, 0.1, 500);
        }
      }

      if (saved.pulseBehavior && typeof saved.pulseBehavior === 'object') {
        state.pulseBehavior.enabled =
          typeof saved.pulseBehavior.enabled === 'boolean' ? saved.pulseBehavior.enabled : true;
        if (typeof saved.pulseBehavior.minConsecutivePulses === 'number') {
          state.pulseBehavior.minConsecutivePulses = clamp(
            Math.round(saved.pulseBehavior.minConsecutivePulses),
            2,
            20
          );
        }
      }
    } catch (_) {}
  }

  function saveSettings() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify({
        toleranceHz: state.toleranceHz,
        spanHz: state.spanHz,
        smoothing: state.smoothing,
        soundEnabled: state.soundEnabled,
        vibrationEnabled: state.vibrationEnabled,
        trackToleranceHz: state.trackToleranceHz,
        trackSpanHz: state.trackSpanHz,
        band: state.band,
        bt: {
          enabled: state.bt.enabled,
          receiveOnly: true,
          preventOutputToBt: true,
          preventInternalMicFallback: state.bt.preventInternalMicFallback,
          externalSpeakerDiffAlert: state.bt.externalSpeakerDiffAlert,
          deviceName: state.bt.deviceName
        },
        stepGuard: {
          enabled: state.stepGuard.enabled,
          maxJumpHz: state.stepGuard.maxJumpHz,
          maxRateHzPerSec: state.stepGuard.maxRateHzPerSec,
          stabilityWindowMs: state.stepGuard.stabilityWindowMs,
          stabilityMaxDeltaHz: state.stepGuard.stabilityMaxDeltaHz
        },
        pulseBehavior: {
          enabled: state.pulseBehavior.enabled,
          minConsecutivePulses: state.pulseBehavior.minConsecutivePulses
        }
      }));
    } catch (_) {}
  }

  function clamp(val, min, max) {
    return Math.min(max, Math.max(min, val));
  }

  function resetStepGuardState() {
    state.stepGuard.lastAcceptedFreq = null;
    state.stepGuard.lastAcceptedTs = null;
    state.stepGuard.candidateFreq = null;
    state.stepGuard.candidateStartTs = null;
    state.stepGuard.rejectedJumpCount = 0;
  }

  function resetPulseBehaviorState() {
    state.pulseBehavior.history = [];
    state.pulseBehavior.confirmedTrend = 'none';
    state.pulseBehavior.lastConfirmedFreq = null;
    state.pulseBehavior.lastPulseTs = null;
  }

  function applyArcsVisual(arcCount, color, showGroup = true, strengthPct = 0) {
    const activeColor = color || '#22c55e';
    const ratio = clamp(strengthPct / 100, 0, 1);
    const count = showGroup
      ? clamp(Math.max(Math.round(arcCount), Math.round(2 + ratio * 5)), 2, 7)
      : 2;

    const arcs = [
      { id: 'domeArc1', minCount: 1, baseOp: 1, baseWidth: 3.0, rx: 32, ry: 22 },
      { id: 'domeArc2', minCount: 2, baseOp: 0.96, baseWidth: 2.8, rx: 39, ry: 27 },
      { id: 'domeArc3', minCount: 3, baseOp: 0.92, baseWidth: 2.6, rx: 46, ry: 32 },
      { id: 'domeArc4', minCount: 4, baseOp: 0.88, baseWidth: 2.4, rx: 53, ry: 37 },
      { id: 'domeArc5', minCount: 5, baseOp: 0.84, baseWidth: 2.2, rx: 60, ry: 42 },
      { id: 'domeArc6', minCount: 6, baseOp: 0.8, baseWidth: 2.0, rx: 67, ry: 47 },
      { id: 'domeArc7', minCount: 7, baseOp: 0.76, baseWidth: 1.9, rx: 74, ry: 52 }
    ];

    const expandFactor = 1 + ratio * 0.28;

    arcs.forEach((arc, idx) => {
      const el = $(arc.id);
      if (!el) return;
      const isVisible = showGroup && count >= arc.minCount;
      el.setAttribute('stroke', activeColor);
      el.setAttribute('opacity', isVisible ? String(arc.baseOp) : '0');
      el.style.opacity = isVisible ? String(arc.baseOp) : '0';

      if (isVisible) {
        const curRx = (arc.rx * expandFactor).toFixed(1);
        const curRy = (arc.ry * expandFactor).toFixed(1);
        const startX = (110 - parseFloat(curRx)).toFixed(1);
        const endX = (110 + parseFloat(curRx)).toFixed(1);
        el.setAttribute('d', `M ${startX} 96 A ${curRx} ${curRy} 0 0 1 ${endX} 96`);
        el.setAttribute('stroke-width', (arc.baseWidth + ratio * (1.2 + idx * 0.15)).toFixed(2));
        el.removeAttribute('transform');
      } else {
        el.setAttribute('d', `M ${110 - arc.rx} 96 A ${arc.rx} ${arc.ry} 0 0 1 ${110 + arc.rx} 96`);
        el.setAttribute('stroke-width', String(arc.baseWidth));
        el.removeAttribute('transform');
      }
    });

    const ring = $('domeRing');
    if (ring) {
      ring.setAttribute('stroke', activeColor);
      ring.setAttribute('opacity', showGroup ? '0.95' : '0');
      ring.style.opacity = showGroup ? '0.95' : '0';
      ring.setAttribute('rx', (34 * expandFactor).toFixed(1));
      ring.setAttribute('ry', (8 * expandFactor).toFixed(1));
    }
  }

  function resetVisualIndicators(resetPeak = true) {
    if (resetPeak) {
      state.visualPeakAbsDiff = 0;
    }
    state.visualPulsePhase = false;
    state.visualArcCount = 2;
    applyArcsVisual(2, '#22c55e', false, 0);

    const domeGroup = $('targetDomeGroup');
    if (domeGroup) {
      domeGroup.setAttribute('opacity', '0');
      domeGroup.style.opacity = '0';
      domeGroup.setAttribute('transform', '');
      domeGroup.style.transform = '';
    }

    const trendBadge = $('visTrendBadge');
    if (trendBadge) {
      trendBadge.textContent = `المسار: -- • الذروة: ${state.visualPeakAbsDiff.toFixed(2)}`;
    }

    const pulseCore = $('visPulseCore');
    if (pulseCore) {
      pulseCore.setAttribute('r', '7');
      pulseCore.setAttribute('opacity', '0.25');
      pulseCore.setAttribute('stroke', '#38bdf8');
    }

    const peakMarker = $('visPeakMarker');
    if (peakMarker) {
      peakMarker.setAttribute('opacity', '0');
    }
  }

  function getTrendLabelAr(trend) {
    if (trend === 'rising') return 'تزايد تدريجي';
    if (trend === 'falling') return 'تناقص تدريجي';
    if (trend === 'steady') return 'شبه ثابت';
    return '--';
  }

  function updateVisualExtraIndicators(absDiff, isLocked, toneType, strengthPct = 0) {
    if (absDiff > state.visualPeakAbsDiff) {
      state.visualPeakAbsDiff = absDiff;
    }

    state.visualPulsePhase = !state.visualPulsePhase;
    const trendLabel = getTrendLabelAr(state.pulseBehavior.confirmedTrend);
    const trendBadge = $('visTrendBadge');
    if (trendBadge) {
      trendBadge.textContent = `المسار: ${trendLabel} • الذروة: ${state.visualPeakAbsDiff.toFixed(2)}`;
    }

    const activeColor = toneType === 'positive' ? '#22c55e' : toneType === 'negative' ? '#eab308' : '#38bdf8';
    const pulseCore = $('visPulseCore');
    if (pulseCore) {
      const rVal = state.visualPulsePhase ? (isLocked ? '14' : '9.5') : (isLocked ? '9' : '7');
      const opVal = isLocked ? (state.visualPulsePhase ? '1' : '0.6') : (state.visualPulsePhase ? '0.45' : '0.2');
      pulseCore.setAttribute('r', rVal);
      pulseCore.setAttribute('opacity', opVal);
      pulseCore.setAttribute('stroke', activeColor);
    }

    if (isLocked) {
      const effectivePct = Math.max(strengthPct, 15);
      const computedArcs = Math.round(2 + (clamp(effectivePct, 0, 100) / 100) * 5);
      state.visualArcCount = clamp(computedArcs, 2, 7);
    } else {
      state.visualArcCount = 2;
    }
    applyArcsVisual(state.visualArcCount, activeColor, isLocked, strengthPct);

    const peakMarker = $('visPeakMarker');
    if (peakMarker) {
      if (isLocked && state.visualPeakAbsDiff > 0) {
        const ratio = clamp(state.visualPeakAbsDiff / Math.max(1, state.spanHz), 0, 1);
        const cy = (88 - ratio * 28).toFixed(1);
        peakMarker.setAttribute('cy', cy);
        peakMarker.setAttribute('fill', activeColor);
        peakMarker.setAttribute('opacity', '0.95');
      } else {
        peakMarker.setAttribute('opacity', '0');
      }
    }
  }

  function isBluetoothGuardActive() {
    return Boolean(
      state.bt &&
      state.bt.enabled &&
      state.bt.connected &&
      state.stepGuard &&
      state.stepGuard.enabled
    );
  }

  function updateBluetoothStatusUI() {
    const statusEl = $('btStatusText');
    const badgeEl = $('btConnectedBadge');
    const nameEl = $('btConnectedName');

    if (badgeEl && nameEl) {
      if (state.bt.enabled && state.bt.connected) {
        nameEl.textContent = state.bt.deviceName || 'جهاز بلوتوث';
        badgeEl.classList.remove('hidden');
      } else {
        nameEl.textContent = '';
        badgeEl.classList.add('hidden');
      }
    }

    if (!statusEl) return;

    if (!state.bt.enabled) {
      statusEl.textContent = 'معطّل (الوضع الأصلي — حارس التدرج متوقف)';
      return;
    }

    const guardLabel = isBluetoothGuardActive()
      ? 'حارس التدرج نشط'
      : state.stepGuard.enabled
        ? 'حارس التدرج بانتظار ربط البلوتوث'
        : 'حارس التدرج متوقف';

    if (state.bt.connected) {
      const devText = state.bt.deviceName ? ` (${state.bt.deviceName})` : '';
      statusEl.textContent = `متصل${devText} — استقبال فقط • ${guardLabel}`;
    } else if (state.bt.status === 'connecting') {
      statusEl.textContent = `جاري التحقق من البلوتوث... • ${guardLabel}`;
    } else if (state.bt.status === 'error') {
      statusEl.textContent = `تعذر ربط البلوتوث (تم منع الميكروفون الداخلي) • ${guardLabel}`;
    } else {
      statusEl.textContent = `مفعّل بانتظار التشغيل والربط • ${guardLabel}`;
    }
  }

  function applyStepGuard(freq, nowMs = performance.now()) {
    if (typeof freq !== 'number' || !Number.isFinite(freq)) {
      return freq;
    }

    if (!isBluetoothGuardActive()) {
      resetStepGuardState();
      return freq;
    }

    const sg = state.stepGuard;

    if (sg.lastAcceptedFreq === null || sg.lastAcceptedTs === null) {
      sg.lastAcceptedFreq = freq;
      sg.lastAcceptedTs = nowMs;
      sg.candidateFreq = null;
      sg.candidateStartTs = null;
      return freq;
    }

    const dtSec = Math.max(0.016, (nowMs - sg.lastAcceptedTs) / 1000);
    const deltaFreq = Math.abs(freq - sg.lastAcceptedFreq);
    const rateHzPerSec = deltaFreq / dtSec;

    const exceedsDirectJump = deltaFreq > sg.maxJumpHz;
    const exceedsRate = rateHzPerSec > sg.maxRateHzPerSec;

    if (!exceedsDirectJump && !exceedsRate) {
      sg.lastAcceptedFreq = freq;
      sg.lastAcceptedTs = nowMs;
      sg.candidateFreq = null;
      sg.candidateStartTs = null;
      return freq;
    }

    if (
      sg.candidateFreq === null ||
      sg.candidateStartTs === null ||
      Math.abs(freq - sg.candidateFreq) > sg.stabilityMaxDeltaHz
    ) {
      sg.candidateFreq = freq;
      sg.candidateStartTs = nowMs;
      sg.rejectedJumpCount++;
      return sg.lastAcceptedFreq;
    }

    const elapsedCandidateMs = nowMs - sg.candidateStartTs;
    if (elapsedCandidateMs >= sg.stabilityWindowMs) {
      sg.lastAcceptedFreq = freq;
      sg.lastAcceptedTs = nowMs;
      sg.candidateFreq = null;
      sg.candidateStartTs = null;
      return freq;
    }

    sg.rejectedJumpCount++;
    return sg.lastAcceptedFreq;
  }

  function applyPulseBehaviorFilter(freq, nowMs = performance.now()) {
    const pb = state.pulseBehavior;
    if (!pb.enabled) {
      return { accepted: true, freq, trend: 'none' };
    }

    if (typeof freq !== 'number' || !Number.isFinite(freq)) {
      return { accepted: false, freq: pb.lastConfirmedFreq, trend: pb.confirmedTrend };
    }

    if (pb.lastPulseTs !== null && (nowMs - pb.lastPulseTs) > pb.maxGapMs) {
      pb.history = [];
    }

    pb.lastPulseTs = nowMs;
    const prev = pb.history.length ? pb.history[pb.history.length - 1] : null;

    if (prev && Math.abs(freq - prev.freq) > pb.maxStepHz) {
      return { accepted: false, freq: pb.lastConfirmedFreq, trend: pb.confirmedTrend };
    }

    pb.history.push({ freq, ts: nowMs });
    const maxKeep = Math.max(pb.minConsecutivePulses, 6);
    if (pb.history.length > maxKeep) {
      pb.history.shift();
    }

    if (pb.history.length < pb.minConsecutivePulses) {
      return { accepted: false, freq: pb.lastConfirmedFreq, trend: 'none' };
    }

    let risingSteps = 0;
    let fallingSteps = 0;
    let steadySteps = 0;

    for (let i = 1; i < pb.history.length; i++) {
      const diff = pb.history[i].freq - pb.history[i - 1].freq;
      if (Math.abs(diff) <= pb.steadyDeltaHz) {
        steadySteps++;
      } else if (diff > 0) {
        risingSteps++;
      } else {
        fallingSteps++;
      }
    }

    const totalSteps = pb.history.length - 1;
    let trend = 'none';

    if (steadySteps === totalSteps || (risingSteps === 0 && fallingSteps === 0)) {
      trend = 'steady';
    } else if (fallingSteps === 0 && risingSteps >= 1) {
      trend = 'rising';
    } else if (risingSteps === 0 && fallingSteps >= 1) {
      trend = 'falling';
    } else {
      return { accepted: false, freq: pb.lastConfirmedFreq, trend: pb.confirmedTrend };
    }

    pb.confirmedTrend = trend;
    pb.lastConfirmedFreq = freq;
    return { accepted: true, freq, trend };
  }

  async function verifyBluetoothInputReady() {
    state.bt.receiveOnly = true;
    state.bt.preventOutputToBt = true;

    if (!state.bt.enabled) {
      state.bt.connected = false;
      state.bt.status = 'disconnected';
      updateBluetoothStatusUI();
      return { ok: true };
    }

    state.bt.status = 'connecting';
    updateBluetoothStatusUI();

    if (!navigator.mediaDevices || typeof navigator.mediaDevices.enumerateDevices !== 'function') {
      state.bt.connected = false;
      state.bt.status = 'error';
      updateBluetoothStatusUI();
      return {
        ok: false,
        error: 'وضع البلوتوث مفعّل لكن المتصفح لا يدعم فحص أجهزة الإدخال؛ تم منع السقوط على الميكروفون الداخلي.'
      };
    }

    try {
      const devices = await navigator.mediaDevices.enumerateDevices();
      const audioInputs = devices.filter((d) => d.kind === 'audioinput');
      const btInput = audioInputs.find((d) => {
        const label = (d.label || '').toLowerCase();
        return (
          label.includes('bluetooth') ||
          label.includes('bt') ||
          label.includes('airpods') ||
          label.includes('buds') ||
          label.includes('headset') ||
          label.includes('hands-free') ||
          label.includes('a2dp') ||
          label.includes('hfp')
        );
      });

      const hasExternalCandidate = audioInputs.some((d) => {
        const label = (d.label || '').toLowerCase();
        const isInternal =
          label.includes('internal') ||
          label.includes('built-in') ||
          label.includes('default') ||
          label.includes('ميكروفون داخلي');
        return Boolean(d.deviceId) && !isInternal;
      });

      if (btInput) {
        state.bt.connected = true;
        state.bt.status = 'connected';
        state.bt.deviceName = btInput.label || state.bt.deviceName || 'جهاز بلوتوث';
        updateBluetoothStatusUI();
        return { ok: true, device: btInput };
      }

      if (state.bt.preventInternalMicFallback && !hasExternalCandidate) {
        state.bt.connected = false;
        state.bt.status = 'disconnected';
        updateBluetoothStatusUI();
        return {
          ok: false,
          error: 'وضع البلوتوث مفعّل ولا يوجد جهاز استقبال بلوتوث متصل؛ تم منع السقوط على الميكروفون الداخلي.'
        };
      }

      state.bt.connected = Boolean(hasExternalCandidate);
      state.bt.status = state.bt.connected ? 'connected' : 'disconnected';
      updateBluetoothStatusUI();
      return { ok: state.bt.connected };
    } catch (_) {
      state.bt.connected = false;
      state.bt.status = 'error';
      updateBluetoothStatusUI();
      return {
        ok: false,
        error: 'تعذر التحقق من اتصال البلوتوث؛ تم منع استخدام الميكروفون الداخلي تلقائياً.'
      };
    }
  }

  async function routeAlertToExternalSpeakerIfPossible() {
    if (!state.bt.enabled || !state.bt.externalSpeakerDiffAlert) return;
    if (typeof navigator.mediaDevices?.enumerateDevices !== 'function') return;

    try {
      const devices = await navigator.mediaDevices.enumerateDevices();
      const speaker = devices.find((d) => {
        if (d.kind !== 'audiooutput') return false;
        const label = (d.label || '').toLowerCase();
        const isBtOut =
          label.includes('bluetooth') ||
          label.includes('airpods') ||
          label.includes('buds') ||
          label.includes('hands-free') ||
          label.includes('headset');
        if (isBtOut) return false;
        return (
          label.includes('speaker') ||
          label.includes('external') ||
          label.includes('loudspeaker') ||
          label.includes('سماعة') ||
          d.deviceId === 'default'
        );
      });

      if (!btAlertAudioEl && typeof Audio !== 'undefined') {
        btAlertAudioEl = new Audio();
        btAlertAudioEl.autoplay = true;
        btAlertAudioEl.playsInline = true;
      }

      if (btAlertAudioEl && speaker && typeof btAlertAudioEl.setSinkId === 'function' && speaker.deviceId) {
        await btAlertAudioEl.setSinkId(speaker.deviceId).catch(() => {});
      }

      const ctx = engine && engine.audioCtx ? engine.audioCtx : null;
      if (ctx && typeof ctx.createMediaStreamDestination === 'function' && btAlertAudioEl) {
        if (!btAlertStreamDest) {
          btAlertStreamDest = ctx.createMediaStreamDestination();
        }
        if (btAlertAudioEl.srcObject !== btAlertStreamDest.stream) {
          btAlertAudioEl.srcObject = btAlertStreamDest.stream;
        }
      }
    } catch (_) {}
  }

  function emitAlertToneWithBtRules(enabled, diffValue, spanValue, isBalanced) {
    if (!enabled) {
      engine.silenceTone();
      return;
    }

    if (state.bt.enabled) {
      state.bt.preventOutputToBt = true;
      state.bt.receiveOnly = true;

      if (isBalanced || !state.bt.externalSpeakerDiffAlert) {
        engine.silenceTone();
        return;
      }

      routeAlertToExternalSpeakerIfPossible();
      engine.playAlertTone(true, diffValue, spanValue, false);
      return;
    }

    engine.playAlertTone(true, diffValue, spanValue, isBalanced);
  }

  function syncControlsFromState(applyBandToEngine = true) {
    $('tolSlider').value = state.toleranceHz;
    $('tolVisSlider').value = state.toleranceHz;
    $('tolValText').textContent = `${state.toleranceHz.toFixed(2)} Hz`;
    $('tolVisText').textContent = `${state.toleranceHz.toFixed(2)} Hz`;

    $('spanSlider').value = state.spanHz;
    $('spanValText').textContent = `${Math.round(state.spanHz)} Hz`;

    $('smoothSlider').value = state.smoothing;
    $('smoothValText').textContent = state.smoothing.toFixed(2);

    $('soundToggle1').checked = state.soundEnabled;
    $('soundToggle3').checked = state.soundEnabled;
    $('vibToggle1').checked = state.vibrationEnabled;
    $('vibToggle3').checked = state.vibrationEnabled;

    $('trackTolSlider').value = state.trackToleranceHz;
    $('trackTolInput').value = state.trackToleranceHz.toFixed(3);
    $('trackTolLabel').textContent = `${state.trackToleranceHz.toFixed(3)} Hz`;

    $('trackSpanSlider').value = state.trackSpanHz;
    $('trackSpanLabel').textContent = `${Math.round(state.trackSpanHz)} Hz`;

    $('bandEnabledInput').checked = state.band.enabled;
    $('bandMinInput').value = state.band.minHz;
    $('bandMaxInput').value = state.band.maxHz;

    if ($('btEnabledInput')) $('btEnabledInput').checked = state.bt.enabled;
    if ($('btExternalSpeakerAlertInput')) $('btExternalSpeakerAlertInput').checked = state.bt.externalSpeakerDiffAlert;
    if ($('stepGuardEnabledInput')) $('stepGuardEnabledInput').checked = state.stepGuard.enabled;
    if ($('pulseBehaviorEnabledInput')) $('pulseBehaviorEnabledInput').checked = state.pulseBehavior.enabled;
    if ($('pulseMinCountInput')) $('pulseMinCountInput').value = state.pulseBehavior.minConsecutivePulses;
    if ($('btMaxJumpInput')) $('btMaxJumpInput').value = state.stepGuard.maxJumpHz;
    if ($('btMaxRateInput')) $('btMaxRateInput').value = state.stepGuard.maxRateHzPerSec;
    if ($('btStabilityWindowInput')) $('btStabilityWindowInput').value = state.stepGuard.stabilityWindowMs;
    if ($('btStabilityDeltaInput')) $('btStabilityDeltaInput').value = state.stepGuard.stabilityMaxDeltaHz;

    updateBluetoothStatusUI();

    if (typeof engine.setBluetoothConfig === 'function') {
      engine.setBluetoothConfig(state.bt);
    }

    if (applyBandToEngine) {
      engine.setBandConfig(state.band);
    }
    updateToleranceZoneVisual();
  }

  function setErrorMessage(msg) {
    const banners = [$('errorBanner1'), $('errorBanner2'), $('errorBanner3')];
    banners.forEach((b) => {
      if (!b) return;
      if (msg) {
        b.textContent = msg;
        b.classList.remove('hidden');
      } else {
        b.textContent = '';
        b.classList.add('hidden');
      }
    });
  }

  function updateModeUI() {
    const isClassic = state.mode === 'classic';
    const isVisual = state.mode === 'visual';
    const isTracking = state.mode === 'tracking';

    $('systemTitle').textContent = isClassic
      ? 'كاشف المعادن'
      : isVisual
        ? 'الكاشف المرئي'
        : 'التتبع الترددي';

    $('systemTitle').classList.toggle('class-positive', isTracking);
    $('liveBadge').classList.toggle('hidden', !(isVisual && state.isRunning));

    $('navSystem1').classList.toggle('hidden', !isClassic);
    $('controlsSystem1').classList.toggle('hidden', !isClassic);
    $('navSystem2').classList.toggle('hidden', !isVisual);
    $('navSystem3').classList.toggle('hidden', !isTracking);

    $('hudTopClassic').classList.toggle('hidden', !isClassic);
    $('hudTopVisual').classList.toggle('hidden', !isVisual);
    $('hudTopTracking').classList.toggle('hidden', !isTracking);

    $('visualOverlay').classList.toggle('hidden', !isVisual);
    $('trackingOverlay').classList.toggle('hidden', !isTracking);

    $('hudBottomClassic').classList.toggle('hidden', !isClassic);
    $('hudBottomVisual').classList.toggle('hidden', !isVisual);
    $('hudBottomTracking').classList.toggle('hidden', !isTracking);

    $('toolsSystem1').classList.toggle('hidden', !isClassic);
    $('toolsSystem2').classList.toggle('hidden', !isVisual);
    $('toolsSystem3').classList.toggle('hidden', !isTracking);

    const label = state.isRunning ? 'إيقاف' : 'تشغيل';
    $('toggleClassicBtn').textContent = label;
    $('toggleVisualBtn').textContent = label;
    $('toggleTrackingBtn').textContent = label;

    [$('toggleClassicBtn'), $('toggleVisualBtn'), $('toggleTrackingBtn')].forEach((btn) => {
      btn.classList.toggle('is-running', state.isRunning);
    });

    if (!state.isRunning) {
      $('zeroClassicBtn').disabled = true;
      $('zeroVisualBtn').disabled = true;
      $('cameraStatusText').textContent = 'متوقفة';
      $('cameraFallback').classList.remove('hidden');
      if (isClassic) {
        $('classicState').textContent = 'متوقف';
        $('classicClass').textContent = 'متوقف';
        $('classicClass').className = 'class-tag';
      } else if (isVisual) {
        $('visClass').textContent = 'متوقف';
        $('visClass').className = 'class-tag';
        $('lockBadge').textContent = 'بحث';
        $('visLockText').classList.add('hidden');
        $('targetDomeGroup').setAttribute('opacity', '0');
        $('targetDomeGroup').style.opacity = '0';
        resetVisualIndicators(true);
      } else if (isTracking) {
        $('trackClass').textContent = 'متوقف';
        $('trackClass').className = 'class-tag';
        $('jumpShape').classList.add('hidden');
      }
    }
  }

  async function switchMode(newMode) {
    if (newMode === state.mode) return;
    await stopSession();
    state.mode = newMode;
    state.smoothedDiff = 0;
    state.lastValidFreq = null;
    state.holdCounter = 0;
    state.companionFreq = null;
    state.activeJumpUntil = 0;
    resetStepGuardState();
    resetPulseBehaviorState();
    resetVisualIndicators(true);
    updateModeUI();
  }

  async function startSession() {
    if (state.isRunning) return;
    setErrorMessage('');

    if (typeof engine.setBluetoothConfig === 'function') {
      engine.setBluetoothConfig(state.bt);
    }

    if (state.bt.enabled) {
      const btCheck = await verifyBluetoothInputReady();
      if (!btCheck.ok) {
        state.isRunning = false;
        updateModeUI();
        setErrorMessage(btCheck.error);
        return;
      }
      await routeAlertToExternalSpeakerIfPossible();
    } else {
      state.bt.connected = false;
      state.bt.status = 'disconnected';
      updateBluetoothStatusUI();
      resetStepGuardState();
    }

    state.isRunning = true;
    state.smoothedDiff = 0;
    state.lastValidFreq = null;
    state.holdCounter = 0;
    state.companionFreq = null;
    state.activeJumpUntil = 0;
    resetStepGuardState();
    resetPulseBehaviorState();
    resetVisualIndicators(true);
    updateModeUI();

    recordStatEvent('measure_start', { system: state.mode, btEnabled: state.bt.enabled });

    await startCamera();

    await engine.start(
      (analysis) => handleAudioAnalysis(analysis),
      (errMsg) => {
        if (state.bt.enabled && state.bt.preventInternalMicFallback) {
          state.bt.connected = false;
          state.bt.status = 'error';
          updateBluetoothStatusUI();
          stopSession();
          setErrorMessage(errMsg || 'تعذر استقبال إشارة البلوتوث؛ تم منع السقوط على الميكروفون الداخلي.');
          return;
        }
        setErrorMessage(errMsg);
      },
      { bluetooth: { ...state.bt } }
    );

    if (state.bt.enabled && !state.isRunning) {
      return;
    }

    if (state.bt.enabled && engine.isRunning) {
      state.bt.connected = true;
      state.bt.status = 'connected';
      updateBluetoothStatusUI();
    }

    if (engine.sampleRate > 0) {
      const nyq = (engine.sampleRate / 2).toFixed(0);
      $('sampleRateInfo1').textContent = `SR: ${engine.sampleRate} | Nyq: ${nyq} Hz`;
      $('sampleRateInfo3').textContent = `معدل العينات: ${engine.sampleRate} Hz (الحد النظري: ${nyq} Hz)`;
    }
  }

  async function stopSession() {
    state.isRunning = false;
    resetStepGuardState();
    resetPulseBehaviorState();
    resetVisualIndicators(true);
    state.bt.connected = false;
    state.bt.status = 'disconnected';
    updateBluetoothStatusUI();
    engine.stop();
    stopCamera();
    if (jumpResetTimer) {
      clearTimeout(jumpResetTimer);
      jumpResetTimer = null;
    }
    updateModeUI();
  }

  async function startCamera() {
    const videoEl = $('cameraVideo');
    $('cameraFallback').classList.remove('hidden');
    $('cameraStatusText').textContent = 'جاري فتح الكاميرا...';

    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      $('cameraStatusText').textContent = 'الكاميرا غير متاحة (القياس الصوتي مستمر)';
      return;
    }

    try {
      cameraStream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: 'environment' } },
        audio: false
      });
      videoEl.srcObject = cameraStream;
      await videoEl.play().catch(() => {});
      $('cameraFallback').classList.add('hidden');
    } catch (_) {
      $('cameraStatusText').textContent = 'تعذر فتح الكاميرا — القياس الصوتي مستمر';
      setErrorMessage('تعذر الوصول إلى الكاميرا الخلفية أو رُفض الإذن؛ يستمر القياس الصوتي بشكل طبيعي.');
    }
  }

  function stopCamera() {
    const videoEl = $('cameraVideo');
    if (cameraStream) {
      cameraStream.getTracks().forEach((t) => t.stop());
      cameraStream = null;
    }
    if (videoEl) {
      videoEl.srcObject = null;
    }
    $('cameraFallback').classList.remove('hidden');
    $('cameraStatusText').textContent = 'متوقفة';
  }

  function handleAudioAnalysis(analysis) {
    if (!state.isRunning) return;

    if (analysis.outOfNyquist) {
      setErrorMessage('نطاق التردد المحدد يتجاوز قدرة معدل العينات الحالي للجهاز.');
    }

    if (state.mode === 'tracking') {
      processTrackingMode(analysis);
      return;
    }

    let activeFreq = null;
    if (analysis.hasSignal && typeof analysis.frequency === 'number') {
      const guardedFreq = applyStepGuard(analysis.frequency);
      const pulseCheck = applyPulseBehaviorFilter(guardedFreq);

      if (pulseCheck.accepted && typeof pulseCheck.freq === 'number') {
        activeFreq = pulseCheck.freq;
        state.lastValidFreq = activeFreq;
        state.holdCounter = 0;
      } else if (state.lastValidFreq !== null && state.holdCounter < state.maxHoldUpdates) {
        activeFreq = state.lastValidFreq;
        state.holdCounter++;
      } else {
        activeFreq = null;
      }
    } else if (state.lastValidFreq !== null && state.holdCounter < state.maxHoldUpdates) {
      activeFreq = state.lastValidFreq;
      state.holdCounter++;
    } else {
      state.lastValidFreq = null;
    }

    const canZero = typeof activeFreq === 'number';
    $('zeroClassicBtn').disabled = !canZero;
    $('zeroVisualBtn').disabled = !canZero;

    if (activeFreq === null) {
      engine.silenceTone();
      if (state.mode === 'classic') {
        $('classicFreq').textContent = '0.00';
        $('classicState').textContent = state.pulseBehavior.enabled ? 'جاري التحقق من التتابع' : 'لا توجد إشارة';
        $('classicClass').textContent = 'لا توجد إشارة';
        $('classicClass').className = 'class-tag';
        $('classicDiff').textContent = '0.00';
        $('classicSign').textContent = '--';
        setBarFill($('classicBarFill'), 0, state.spanHz);
      } else {
        $('visFreq').textContent = '0.00';
        $('visConfidence').textContent = '0%';
        $('visStrength').textContent = '0%';
        $('visDepth').textContent = '0.0m';
        $('visDepthSub').textContent = '0.0m';
        $('visDiff').textContent = '0.00';
        $('visClass').textContent = 'لا يوجد هدف';
        $('visClass').className = 'class-tag';
        $('lockBadge').textContent = 'بحث';
        $('visLockText').classList.add('hidden');
        $('targetDomeGroup').setAttribute('opacity', '0');
        $('targetDomeGroup').style.opacity = '0';
        resetVisualIndicators(false);
      }
      return;
    }

    if (state.mode === 'classic') {
      $('classicFreq').textContent = activeFreq.toFixed(2);
      const t = state.pulseBehavior.confirmedTrend;
      const trendText = t === 'rising' ? ' (تزايد)' : t === 'falling' ? ' (تناقص)' : t === 'steady' ? ' (شبه ثابت)' : '';
      $('classicState').textContent = `يعمل${trendText}`;
    } else {
      $('visFreq').textContent = activeFreq.toFixed(2);
      $('visConfidence').textContent = '100%';
    }

    if (state.referenceFreq === null) {
      if (state.mode === 'classic') {
        $('classicRef').textContent = 'غير محدد';
        $('classicClass').textContent = 'اعتمد المرجع';
        $('classicClass').className = 'class-tag';
        $('classicDiff').textContent = '0.00';
        $('classicSign').textContent = '--';
        setBarFill($('classicBarFill'), 0, state.spanHz);
      } else {
        $('visRef').textContent = '--';
        $('visClass').textContent = 'لا يوجد هدف';
        $('visClass').className = 'class-tag';
        $('visStrength').textContent = '0%';
        $('visDepth').textContent = '0.0m';
        $('visDepthSub').textContent = '0.0m';
        $('visDiff').textContent = '0.00';
        $('targetDomeGroup').setAttribute('opacity', '0');
        $('targetDomeGroup').style.opacity = '0';
        updateVisualExtraIndicators(0, false, 'neutral', 0);
      }
      engine.silenceTone();
      return;
    }

    const rawDiff = activeFreq - state.referenceFreq;
    state.smoothedDiff = state.smoothedDiff + state.smoothing * (rawDiff - state.smoothedDiff);
    const diff = state.smoothedDiff;
    const absDiff = Math.abs(diff);

    let classification = 'متوازن (ضمن السماحية)';
    let toneType = 'neutral';
    const inTolerance = absDiff <= state.toleranceHz;

    if (diff > state.toleranceHz) {
      classification = 'معدن ثمين (+Δf)';
      toneType = 'positive';
    } else if (diff < -state.toleranceHz) {
      classification = 'معادن حديدية (-Δf)';
      toneType = 'negative';
    }

    if (state.mode === 'classic') {
      $('classicRef').textContent = state.referenceFreq.toFixed(2);
      $('classicDiff').textContent = absDiff.toFixed(2);
      $('classicSign').textContent = diff > 0.005 ? '+' : diff < -0.005 ? '-' : '±';
      const classEl = $('classicClass');
      classEl.textContent = classification;
      classEl.className = 'class-tag ' + (toneType === 'positive' ? 'class-positive' : toneType === 'negative' ? 'class-negative' : '');
      updateToleranceZoneVisual();
      setBarFill($('classicBarFill'), diff, state.spanHz);
    } else {
      $('visRef').textContent = state.referenceFreq.toFixed(2);
      const strengthPct = Math.round(clamp((absDiff / Math.max(1, state.spanHz)) * 100, 0, 100));
      const approxDepth = (1.2 * Math.max(0, 100 - strengthPct)) / 100;

      $('visStrength').textContent = `${strengthPct}%`;
      $('visDepth').textContent = `${approxDepth.toFixed(1)}m`;
      $('visDepthSub').textContent = `${approxDepth.toFixed(1)}m`;
      $('visDiff').textContent = `${diff >= 0 ? '+' : ''}${diff.toFixed(2)}`;

      const isLocked = toneType !== 'neutral';
      $('lockBadge').textContent = isLocked ? 'هدف مثبت' : inTolerance ? 'متوازن' : 'بحث';
      $('visLockText').classList.toggle('hidden', !isLocked);

      const visClassEl = $('visClass');
      const domeGroup = $('targetDomeGroup');
      if (!isLocked) {
        visClassEl.textContent = inTolerance ? 'متوازن' : 'لا يوجد هدف';
        visClassEl.className = 'class-tag';
        if (domeGroup) {
          domeGroup.setAttribute('opacity', '0');
          domeGroup.style.opacity = '0';
        }
        updateVisualExtraIndicators(absDiff, false, 'neutral', 0);
      } else {
        visClassEl.textContent = classification;
        visClassEl.className = 'class-tag ' + (toneType === 'positive' ? 'class-positive' : toneType === 'negative' ? 'class-negative' : '');
        const opacity = clamp(0.75 + (strengthPct / 100) * 0.25, 0.75, 1);
        if (domeGroup) {
          domeGroup.setAttribute('opacity', opacity.toFixed(2));
          domeGroup.style.opacity = opacity.toFixed(2);
        }
        updateVisualExtraIndicators(absDiff, true, toneType, strengthPct);
      }
    }

    if (inTolerance) {
      emitAlertToneWithBtRules(state.soundEnabled, 0, state.spanHz, true);
    } else if (toneType !== 'neutral') {
      emitAlertToneWithBtRules(state.soundEnabled, diff, state.spanHz, false);
      triggerVibration(state.vibrationEnabled);
    } else {
      engine.silenceTone();
    }
  }

  function processTrackingMode(analysis) {
    if (!analysis.hasSignal || typeof analysis.rawSpectralFreq !== 'number') {
      state.companionFreq = null;
      state.activeJumpUntil = 0;
      $('trackFreq').textContent = '0.000';
      $('trackCompanion').textContent = '--';
      $('trackJumpVal').textContent = '0.000 Hz';
      $('trackClass').textContent = 'لا توجد إشارة';
      $('trackClass').className = 'class-tag';
      $('jumpShape').classList.add('hidden');
      setBarFill($('trackBarFill'), 0, state.trackSpanHz);
      engine.silenceTone();
      return;
    }

    const guardedFreq = applyStepGuard(analysis.rawSpectralFreq);
    const pulseCheck = applyPulseBehaviorFilter(guardedFreq);
    if (!pulseCheck.accepted || typeof pulseCheck.freq !== 'number') {
      return;
    }

    const currentFreq = pulseCheck.freq;
    $('trackFreq').textContent = currentFreq.toFixed(3);

    if (state.companionFreq === null) {
      state.companionFreq = currentFreq;
      $('trackCompanion').textContent = `${state.companionFreq.toFixed(3)} Hz`;
      $('trackJumpVal').textContent = '0.000 Hz';
      $('trackClass').textContent = 'تتبع مستقر';
      $('trackClass').className = 'class-tag';
      engine.silenceTone();
      return;
    }

    const delta = currentFreq - state.companionFreq;
    state.companionFreq = currentFreq;
    $('trackCompanion').textContent = `${state.companionFreq.toFixed(3)} Hz`;

    const absDelta = Math.abs(delta);
    const exceededTolerance = absDelta > state.trackToleranceHz && state.trackToleranceHz >= 0;

    if (exceededTolerance && Math.abs(absDelta - state.trackToleranceHz) > 1e-9) {
      const jumpClass = delta > 0 ? 'معدن ثمين' : 'معادن حديدية';
      state.lastJumpDiff = delta;
      state.lastJumpClass = jumpClass;
      state.activeJumpUntil = performance.now() + 600;

      if (jumpResetTimer) clearTimeout(jumpResetTimer);
      jumpResetTimer = setTimeout(() => {
        if (!state.isRunning || state.mode !== 'tracking') return;
        if (performance.now() >= state.activeJumpUntil) {
          renderTrackingSteady();
        }
      }, 620);

      renderTrackingJump(delta, jumpClass);
      emitAlertToneWithBtRules(state.soundEnabled, delta, state.trackSpanHz, false);
      triggerVibration(state.vibrationEnabled);
    } else if (performance.now() < state.activeJumpUntil) {
      renderTrackingJump(state.lastJumpDiff, state.lastJumpClass);
    } else {
      renderTrackingSteady();
      engine.silenceTone();
    }
  }

  function renderTrackingJump(delta, jumpClass) {
    const isPos = delta > 0;
    const color = isPos ? '#22c55e' : '#eab308';
    $('trackJumpVal').textContent = `${delta >= 0 ? '+' : ''}${delta.toFixed(3)} Hz`;
    const clsEl = $('trackClass');
    clsEl.textContent = jumpClass;
    clsEl.className = 'class-tag ' + (isPos ? 'class-positive' : 'class-negative');

    setBarFill($('trackBarFill'), delta, state.trackSpanHz);

    const norm = clamp(Math.abs(delta) / Math.max(1, state.trackSpanHz), 0.15, 1.4);
    const shape = $('jumpShape');
    shape.classList.remove('hidden');
    shape.style.transform = `translate(-50%, -50%) scale(${(0.75 + norm * 0.85).toFixed(2)})`;
    shape.querySelector('.jump-ring').style.borderColor = color;
    shape.querySelector('.jump-center').style.backgroundColor = color;
  }

  function renderTrackingSteady() {
    $('trackJumpVal').textContent = '0.000 Hz';
    $('trackClass').textContent = 'تتبع مستقر';
    $('trackClass').className = 'class-tag';
    $('jumpShape').classList.add('hidden');
    setBarFill($('trackBarFill'), 0, state.trackSpanHz);
  }

  function setBarFill(el, value, span) {
    if (!el) return;
    const clamped = clamp(value, -span, span);
    const pct = (Math.abs(clamped) / Math.max(1, span)) * 50;
    if (Math.abs(clamped) < 1e-4) {
      el.style.left = '50%';
      el.style.width = '0%';
      return;
    }
    if (clamped > 0) {
      el.style.left = '50%';
      el.style.width = `${pct.toFixed(2)}%`;
      el.style.backgroundColor = '#22c55e';
    } else {
      el.style.left = `${(50 - pct).toFixed(2)}%`;
      el.style.width = `${pct.toFixed(2)}%`;
      el.style.backgroundColor = '#eab308';
    }
  }

  function updateToleranceZoneVisual() {
    const zone = $('classicToleranceZone');
    if (!zone) return;
    const widthPct = clamp((state.toleranceHz / Math.max(1, state.spanHz)) * 100, 0, 90);
    zone.style.width = `${widthPct.toFixed(2)}%`;
  }

  function triggerVibration(enabled) {
    if (!enabled) return;
    const now = performance.now();
    if (now - lastVibTs < 350) return;
    lastVibTs = now;
    if (typeof navigator.vibrate === 'function') {
      try { navigator.vibrate(45); } catch (_) {}
    }
  }

  function setReferenceZero() {
    if (state.lastValidFreq === null) return;
    state.referenceFreq = state.lastValidFreq;
    state.smoothedDiff = 0;
    resetVisualIndicators(true);
    $('classicRef').textContent = state.referenceFreq.toFixed(2);
    $('visRef').textContent = state.referenceFreq.toFixed(2);
    $('classicDiff').textContent = '0.00';
    $('classicSign').textContent = '±';
    setBarFill($('classicBarFill'), 0, state.spanHz);
  }

  function recordStatEvent(type, meta = {}) {
    const eventId = `${type}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    const payload = {
      id: eventId,
      type,
      meta,
      ts: new Date().toISOString()
    };

    try {
      const seen = JSON.parse(localStorage.getItem(SEEN_EVENTS_KEY) || '[]');
      if (seen.includes(eventId)) return;
      seen.push(eventId);
      localStorage.setItem(SEEN_EVENTS_KEY, JSON.stringify(seen.slice(-200)));

      const pending = JSON.parse(localStorage.getItem(PENDING_STATS_KEY) || '[]');
      pending.push(payload);
      localStorage.setItem(PENDING_STATS_KEY, JSON.stringify(pending));
    } catch (_) {}

    flushPendingStats();
  }

  async function flushPendingStats() {
    if (!navigator.onLine) return;
    try {
      const pending = JSON.parse(localStorage.getItem(PENDING_STATS_KEY) || '[]');
      if (!pending.length) return;

      const res = await fetch('/api/stats', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ events: pending })
      });

      if (res.ok) {
        localStorage.setItem(PENDING_STATS_KEY, '[]');
      }
    } catch (_) {}
  }

  async function loadFloatingAnnouncement() {
    if (!navigator.onLine) return;
    try {
      const res = await fetch('/api/announcement', { cache: 'no-store' });
      if (!res.ok) return;
      const data = await res.json();
      if (!data || !data.enabled || !data.id || !data.text) return;

      const dismissedId = localStorage.getItem(DISMISSED_MSG_KEY);
      if (dismissedId === String(data.id)) return;

      $('announcementText').textContent = data.text;
      const linkEl = $('announcementLink');
      if (data.url) {
        linkEl.href = data.url;
        linkEl.classList.remove('disabled-link');
      } else {
        linkEl.removeAttribute('href');
      }

      const thumbEl = $('announcementThumb');
      if (data.imageUrl) {
        thumbEl.src = data.imageUrl;
        thumbEl.classList.remove('hidden');
      } else {
        thumbEl.src = '';
        thumbEl.classList.add('hidden');
      }

      const banner = $('floatingAnnouncement');
      banner.dataset.msgId = String(data.id);
      banner.classList.remove('hidden');
    } catch (_) {}
  }

  function bindEvents() {
    document.querySelectorAll('[data-switch-mode]').forEach((btn) => {
      btn.addEventListener('click', () => switchMode(btn.dataset.switchMode));
    });

    $('toggleClassicBtn').addEventListener('click', () => {
      state.isRunning ? stopSession() : startSession();
    });
    $('toggleVisualBtn').addEventListener('click', () => {
      state.isRunning ? stopSession() : startSession();
    });
    $('toggleTrackingBtn').addEventListener('click', () => {
      state.isRunning ? stopSession() : startSession();
    });

    $('zeroClassicBtn').addEventListener('click', setReferenceZero);
    $('zeroVisualBtn').addEventListener('click', setReferenceZero);

    $('tolSlider').addEventListener('input', (e) => {
      state.toleranceHz = clamp(parseFloat(e.target.value) || 0, 0, 50);
      saveSettings();
      syncControlsFromState(false);
    });

    $('tolVisSlider').addEventListener('input', (e) => {
      state.toleranceHz = clamp(parseFloat(e.target.value) || 0, 0, 50);
      saveSettings();
      syncControlsFromState(false);
    });

    $('spanSlider').addEventListener('input', (e) => {
      state.spanHz = clamp(parseFloat(e.target.value) || 50, 1, 1000);
      saveSettings();
      syncControlsFromState(false);
    });

    $('smoothSlider').addEventListener('input', (e) => {
      state.smoothing = clamp(parseFloat(e.target.value) || 0.3, 0.05, 1);
      saveSettings();
      syncControlsFromState(false);
    });

    $('trackTolSlider').addEventListener('input', (e) => {
      state.trackToleranceHz = clamp(parseFloat(e.target.value) || 0, 0, 50);
      saveSettings();
      syncControlsFromState(false);
    });

    $('trackTolInput').addEventListener('change', (e) => {
      state.trackToleranceHz = clamp(parseFloat(e.target.value) || 0, 0, 50);
      saveSettings();
      syncControlsFromState(false);
    });

    $('trackSpanSlider').addEventListener('input', (e) => {
      state.trackSpanHz = clamp(parseFloat(e.target.value) || 50, 1, 1000);
      saveSettings();
      syncControlsFromState(false);
    });

    const syncSound = (checked) => {
      state.soundEnabled = Boolean(checked);
      if (!state.soundEnabled) engine.silenceTone();
      saveSettings();
      syncControlsFromState(false);
    };
    const syncVib = (checked) => {
      state.vibrationEnabled = Boolean(checked);
      saveSettings();
      syncControlsFromState(false);
    };

    $('soundToggle1').addEventListener('change', (e) => syncSound(e.target.checked));
    $('soundToggle3').addEventListener('change', (e) => syncSound(e.target.checked));
    $('vibToggle1').addEventListener('change', (e) => syncVib(e.target.checked));
    $('vibToggle3').addEventListener('change', (e) => syncVib(e.target.checked));

    document.querySelectorAll('.open-bt-modal').forEach((btn) => {
      btn.addEventListener('click', () => {
        if ($('btWarning')) $('btWarning').classList.add('hidden');
        syncControlsFromState(false);
        if ($('btModal')) $('btModal').classList.remove('hidden');
      });
    });

    if ($('closeBtModal')) {
      $('closeBtModal').addEventListener('click', () => {
        if ($('btModal')) $('btModal').classList.add('hidden');
      });
    }

    if ($('saveBtBtn')) {
      $('saveBtBtn').addEventListener('click', async () => {
        const btEnabled = Boolean($('btEnabledInput') && $('btEnabledInput').checked);
        const extAlert = Boolean($('btExternalSpeakerAlertInput') && $('btExternalSpeakerAlertInput').checked);
        const sgEnabled = Boolean($('stepGuardEnabledInput') && $('stepGuardEnabledInput').checked);
        const pbEnabled = Boolean($('pulseBehaviorEnabledInput') && $('pulseBehaviorEnabledInput').checked);

        const pbMinCount = parseInt($('pulseMinCountInput') && $('pulseMinCountInput').value, 10);
        const maxJump = parseFloat($('btMaxJumpInput') && $('btMaxJumpInput').value);
        const maxRate = parseFloat($('btMaxRateInput') && $('btMaxRateInput').value);
        const stabWin = parseFloat($('btStabilityWindowInput') && $('btStabilityWindowInput').value);
        const stabDelta = parseFloat($('btStabilityDeltaInput') && $('btStabilityDeltaInput').value);

        if (
          !Number.isFinite(pbMinCount) || pbMinCount < 2 || pbMinCount > 20 ||
          !Number.isFinite(maxJump) || maxJump <= 0 ||
          !Number.isFinite(maxRate) || maxRate <= 0 ||
          !Number.isFinite(stabWin) || stabWin < 50 ||
          !Number.isFinite(stabDelta) || stabDelta <= 0
        ) {
          if ($('btWarning')) {
            $('btWarning').textContent = 'يرجى إدخال قيم صحيحة وموجبة لإعدادات حارس التدرج وسلوك الضربات المتتابعة.';
            $('btWarning').classList.remove('hidden');
          }
          return;
        }

        if ($('btWarning')) $('btWarning').classList.add('hidden');

        const btChanged = state.bt.enabled !== btEnabled;
        state.bt.enabled = btEnabled;
        state.bt.receiveOnly = true;
        state.bt.preventOutputToBt = true;
        state.bt.preventInternalMicFallback = true;
        state.bt.externalSpeakerDiffAlert = extAlert;

        state.stepGuard.enabled = sgEnabled;
        state.stepGuard.maxJumpHz = clamp(maxJump, 1, 10000);
        state.stepGuard.maxRateHzPerSec = clamp(maxRate, 1, 5000);
        state.stepGuard.stabilityWindowMs = clamp(stabWin, 50, 5000);
        state.stepGuard.stabilityMaxDeltaHz = clamp(stabDelta, 0.1, 500);

        state.pulseBehavior.enabled = pbEnabled;
        state.pulseBehavior.minConsecutivePulses = clamp(pbMinCount, 2, 20);

        resetStepGuardState();
        resetPulseBehaviorState();

        saveSettings();
        syncControlsFromState(false);
        if ($('btModal')) $('btModal').classList.add('hidden');

        if (btChanged && state.isRunning) {
          await stopSession();
        }
      });
    }

    document.querySelectorAll('.open-band-modal').forEach((btn) => {
      btn.addEventListener('click', () => {
        $('bandWarning').classList.add('hidden');
        $('bandModal').classList.remove('hidden');
      });
    });

    $('closeBandModal').addEventListener('click', () => {
      $('bandModal').classList.add('hidden');
    });

    $('saveBandBtn').addEventListener('click', () => {
      const enabled = $('bandEnabledInput').checked;
      const minHz = parseFloat($('bandMinInput').value);
      const maxHz = parseFloat($('bandMaxInput').value);

      if (!Number.isFinite(minHz) || minHz <= 0 || !Number.isFinite(maxHz) || maxHz <= minHz) {
        $('bandWarning').textContent = 'يجب أن يكون الحد الأدنى موجباً والحد الأعلى أكبر منه.';
        $('bandWarning').classList.remove('hidden');
        return;
      }

      if (engine.nyquist > 0 && maxHz > engine.nyquist) {
        $('bandWarning').textContent = `تنبيه: الحد الأعلى يتجاوز نصف معدل العينات الحالي (${Math.round(engine.nyquist)} Hz).`;
        $('bandWarning').classList.remove('hidden');
      } else {
        $('bandWarning').classList.add('hidden');
      }

      state.band = { enabled, minHz, maxHz };
      state.companionFreq = null;
      state.smoothedDiff = 0;
      resetPulseBehaviorState();
      saveSettings();
      syncControlsFromState(true);
      $('bandModal').classList.add('hidden');
    });

    document.querySelectorAll('.open-yt-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        recordStatEvent('youtube_click', { mode: state.mode });
        if (!navigator.onLine) {
          $('infoModalTitle').textContent = 'قناة DIY GOLD DETECTOR';
          $('infoModalBody').textContent = 'لا يوجد اتصال بالإنترنت حالياً؛ يسعدني زيارتك للقناة عندما يعود الاتصال.';
          $('infoModal').classList.remove('hidden');
          return;
        }
        window.open(YT_URL, '_blank', 'noopener,noreferrer');
      });
    });

    $('helpBtn').addEventListener('click', () => {
      $('infoModalTitle').textContent = 'إرشادات سريعة';
      $('infoModalBody').textContent = 'التطبيق يقيس التردد الصوتي القادم من الدارة أو الميكروفون ويحلل تغيره. في النظام الأول والثاني اعتمد التردد المرجعي أولاً، وفي التتبع الترددي يتابع التطبيق القفزات تلقائياً دون مرجع ثابت.';
      $('infoModal').classList.remove('hidden');
    });

    $('closeInfoModal').addEventListener('click', () => {
      $('infoModal').classList.add('hidden');
    });

    $('dismissAnnouncementBtn').addEventListener('click', () => {
      const banner = $('floatingAnnouncement');
      const msgId = banner.dataset.msgId;
      if (msgId) {
        try { localStorage.setItem(DISMISSED_MSG_KEY, msgId); } catch (_) {}
      }
      banner.classList.add('hidden');
    });

    window.addEventListener('online', () => {
      flushPendingStats();
      loadFloatingAnnouncement();
    });

    window.addEventListener('appinstalled', () => {
      recordStatEvent('app_installed', {});
    });
  }

  loadSettings();
  syncControlsFromState(true);
  bindEvents();
  updateModeUI();
  recordStatEvent('app_open', {});
  loadFloatingAnnouncement();
})();
