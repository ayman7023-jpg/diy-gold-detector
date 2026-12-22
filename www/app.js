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

    // مؤشرات الكاشف المرئي الإضافية
    visualPeakAbsDiff: 0,
    visualPulsePhase: false,
    visualArcCount: 2,

    // إعدادات النظام الثالث (التتبع الترددي)
    trackToleranceHz: 0.5,
    trackSpanHz: 50,
    companionFreq: null,
    activeJumpUntil: 0,
    lastJumpDiff: 0,
    lastJumpClass: 'تتبع مباشر',

    // نطاق التردد المشترك
    band: {
      enabled: false,
      minHz: 14500,
      maxHz: 15000
    },

    // إعدادات وحالة وضع البلوتوث (استقبال فقط)
    bt: {
      enabled: false,
      receiveOnly: true,
      preventOutputToBt: true,
      preventInternalMicFallback: true,
      externalSpeakerDiffAlert: true,
      connected: false,
      deviceName: '',
      status: 'disconnected'
    }
  };

  // بيئة التردد المعزولة: تصطاد التردد وتصنف شكل النغمة دون حجب أو تأخير
  const frequencyEnv = {
    enabled: true,
    samples: [],
    peaksTs: [],
    lastFreq: null,
    lastTs: 0,
    lastDirection: 'none',
    pulseCount: 0,
    behavior: 'idle',
    labelAr: 'بانتظار إشارة',

    reset() {
      this.samples = [];
      this.peaksTs = [];
      this.lastFreq = null;
      this.lastTs = 0;
      this.lastDirection = 'none';
      this.pulseCount = 0;
      this.behavior = this.enabled ? 'idle' : 'off';
      this.labelAr = this.enabled ? 'بانتظار إشارة' : 'بيئة التردد متوقفة';
    },

    setEnabled(on) {
      this.enabled = Boolean(on);
      this.reset();
    },

    capture(freq, nowMs = performance.now()) {
      if (!this.enabled || typeof freq !== 'number' || !Number.isFinite(freq)) {
        return {
          enabled: this.enabled,
          freq,
          behavior: this.enabled ? 'idle' : 'off',
          labelAr: this.enabled ? 'بانتظار إشارة' : 'بيئة التردد متوقفة',
          pulseCount: this.pulseCount
        };
      }

      const prevFreq = this.lastFreq;
      const prevTs = this.lastTs;

      this.samples.push({ freq, ts: nowMs });
      if (this.samples.length > 12) this.samples.shift();

      this.peaksTs = this.peaksTs.filter((t) => nowMs - t <= 1800);

      let stepDiff = 0;
      if (prevFreq !== null) {
        stepDiff = freq - prevFreq;
        const dtMs = Math.max(1, nowMs - prevTs);
        const absDiff = Math.abs(stepDiff);

        if (absDiff >= 12 && dtMs <= 900) {
          this.peaksTs.push(nowMs);
        }

        if (absDiff <= 6) {
          this.lastDirection = 'steady';
        } else if (stepDiff > 0) {
          this.lastDirection = 'rising';
        } else {
          this.lastDirection = 'falling';
        }
      }

      this.lastFreq = freq;
      this.lastTs = nowMs;
      this.pulseCount = this.peaksTs.length;

      if (this.pulseCount >= 3) {
        this.behavior = 'pulses';
        this.labelAr = `ضربات متتالية (${this.pulseCount})`;
      } else if (this.lastDirection === 'rising') {
        this.behavior = 'rising';
        this.labelAr = 'نغمة متصاعدة';
      } else if (this.lastDirection === 'falling') {
        this.behavior = 'falling';
        this.labelAr = 'نغمة متناقصة';
      } else if (this.lastDirection === 'steady') {
        this.behavior = 'steady';
        this.labelAr = 'شبه ثابتة';
      } else {
        this.behavior = 'idle';
        this.labelAr = 'اصطياد مباشر';
      }

      return {
        enabled: true,
        freq,
        stepDiff,
        behavior: this.behavior,
        labelAr: this.labelAr,
        pulseCount: this.pulseCount
      };
    }
  };

  const engine = new AudioFrequencyEngine();
  let cameraStream = null;
  let jumpResetTimer = null;
  let lastVibTs = 0;
  let btAlertAudioEl = null;
  let btAlertStreamDest = null;

  const $ = (id) => document.getElementById(id);

  function clamp(val, min, max) {
    return Math.min(max, Math.max(min, val));
  }

  function loadSettings() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return;
      const saved = JSON.parse(raw);
      if (typeof saved.toleranceHz === 'number') state.toleranceHz = clamp(saved.toleranceHz, 0, 250);
      if (typeof saved.spanHz === 'number') state.spanHz = clamp(saved.spanHz, 0, 250);
      if (typeof saved.smoothing === 'number') state.smoothing = clamp(saved.smoothing, 0.05, 1);
      if (typeof saved.soundEnabled === 'boolean') state.soundEnabled = saved.soundEnabled;
      if (typeof saved.vibrationEnabled === 'boolean') state.vibrationEnabled = saved.vibrationEnabled;
      state.trackToleranceHz = state.toleranceHz;
      state.trackSpanHz = state.spanHz;
      if (typeof saved.freqEnvEnabled === 'boolean') frequencyEnv.setEnabled(saved.freqEnvEnabled);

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
        freqEnvEnabled: frequencyEnv.enabled,
        band: state.band,
        bt: {
          enabled: state.bt.enabled,
          receiveOnly: true,
          preventOutputToBt: true,
          preventInternalMicFallback: state.bt.preventInternalMicFallback,
          externalSpeakerDiffAlert: state.bt.externalSpeakerDiffAlert,
          deviceName: state.bt.deviceName
        }
      }));
    } catch (_) {}
  }

  function syncFreqEnvButtonUI() {
    const btn = $('toggleFreqEnvBtn');
    const badge = $('freqEnvBadge');
    if (btn) {
      btn.textContent = frequencyEnv.enabled ? 'بيئة التردد: تشغيل' : 'بيئة التردد: إيقاف';
      btn.classList.toggle('is-active', frequencyEnv.enabled);
    }
    if (badge) {
      badge.textContent = frequencyEnv.labelAr;
    }
  }

  function applyArcCountVisual(arcCount, color) {
    const extraArcs = [
      { id: 'domeArc3', minCount: 3, op: '0.78' },
      { id: 'domeArc4', minCount: 4, op: '0.72' },
      { id: 'domeArc5', minCount: 5, op: '0.66' },
      { id: 'domeArc6', minCount: 6, op: '0.60' },
      { id: 'domeArc7', minCount: 7, op: '0.55' }
    ];

    extraArcs.forEach((arc) => {
      const el = $(arc.id);
      if (!el) return;
      const active = arcCount >= arc.minCount;
      if (color) el.setAttribute('stroke', color);
      el.setAttribute('opacity', active ? arc.op : '0');
    });
  }

  function resetVisualIndicators(resetPeak = true) {
    if (resetPeak) state.visualPeakAbsDiff = 0;
    state.visualPulsePhase = false;
    state.visualArcCount = 2;
    applyArcCountVisual(2, '#22c55e');

    const trendBadge = $('visTrendBadge');
    if (trendBadge) {
      trendBadge.textContent = `المسار: ${frequencyEnv.labelAr} • الذروة: ${state.visualPeakAbsDiff.toFixed(2)}`;
    }

    const pulseCore = $('visPulseCore');
    if (pulseCore) {
      pulseCore.setAttribute('r', '7');
      pulseCore.setAttribute('opacity', '0.22');
      pulseCore.setAttribute('stroke', '#38bdf8');
    }

    const peakMarker = $('visPeakMarker');
    if (peakMarker) peakMarker.setAttribute('opacity', '0');
  }

  function updateVisualExtraIndicators(absDiff, isLocked, toneType, strengthPct = 0) {
    if (absDiff > state.visualPeakAbsDiff) state.visualPeakAbsDiff = absDiff;
    state.visualPulsePhase = !state.visualPulsePhase;

    const trendBadge = $('visTrendBadge');
    if (trendBadge) {
      trendBadge.textContent = `المسار: ${frequencyEnv.labelAr} • الذروة: ${state.visualPeakAbsDiff.toFixed(2)}`;
    }

    const activeColor = toneType === 'positive' ? '#22c55e' : toneType === 'negative' ? '#eab308' : '#38bdf8';
    const pulseCore = $('visPulseCore');
    if (pulseCore) {
      const rVal = state.visualPulsePhase ? (isLocked ? '12' : '9.5') : (isLocked ? '8' : '7');
      const opVal = isLocked ? (state.visualPulsePhase ? '0.9' : '0.45') : (state.visualPulsePhase ? '0.45' : '0.2');
      pulseCore.setAttribute('r', rVal);
      pulseCore.setAttribute('opacity', opVal);
      pulseCore.setAttribute('stroke', activeColor);
    }

    state.visualArcCount = isLocked
      ? clamp(Math.round(2 + (clamp(strengthPct, 0, 100) / 100) * 5), 2, 7)
      : 2;
    applyArcCountVisual(state.visualArcCount, activeColor);

    const peakMarker = $('visPeakMarker');
    if (peakMarker) {
      if (state.visualPeakAbsDiff > 0) {
        const ratio = clamp(state.visualPeakAbsDiff / Math.max(1, state.spanHz), 0, 1);
        peakMarker.setAttribute('cy', (88 - ratio * 28).toFixed(1));
        peakMarker.setAttribute('fill', activeColor);
        peakMarker.setAttribute('opacity', '0.9');
      } else {
        peakMarker.setAttribute('opacity', '0');
      }
    }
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
      statusEl.textContent = 'معطّل (الوضع المباشر — الحارس متوقف)';
      return;
    }
    if (state.bt.connected) {
      const devText = state.bt.deviceName ? ` (${state.bt.deviceName})` : '';
      statusEl.textContent = `متصل${devText} — استقبال فقط`;
    } else if (state.bt.status === 'connecting') {
      statusEl.textContent = 'جاري التحقق من البلوتوث...';
    } else if (state.bt.status === 'error') {
      statusEl.textContent = 'تعذر ربط البلوتوث (تم منع الميكروفون الداخلي)';
    } else {
      statusEl.textContent = 'مفعّل بانتظار التشغيل والربط';
    }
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
      return { ok: false, error: 'المتصفح لا يدعم فحص أجهزة الإدخال؛ تم منع السقوط على الميكروفون الداخلي.' };
    }

    try {
      const devices = await navigator.mediaDevices.enumerateDevices();
      const audioInputs = devices.filter((d) => d.kind === 'audioinput');
      const btInput = audioInputs.find((d) => {
        const label = (d.label || '').toLowerCase();
        return ['bluetooth', 'bt', 'airpods', 'buds', 'headset', 'hands-free', 'a2dp', 'hfp'].some((k) => label.includes(k));
      });

      if (btInput) {
        state.bt.connected = true;
        state.bt.status = 'connected';
        state.bt.deviceName = btInput.label || state.bt.deviceName || 'جهاز بلوتوث';
        updateBluetoothStatusUI();
        return { ok: true, device: btInput };
      }

      if (state.bt.preventInternalMicFallback) {
        state.bt.connected = false;
        state.bt.status = 'disconnected';
        updateBluetoothStatusUI();
        return { ok: false, error: 'لا يوجد جهاز استقبال بلوتوث متصل؛ تم منع السقوط على الميكروفون الداخلي.' };
      }

      state.bt.connected = false;
      state.bt.status = 'disconnected';
      updateBluetoothStatusUI();
      return { ok: true };
    } catch (_) {
      state.bt.connected = false;
      state.bt.status = 'error';
      updateBluetoothStatusUI();
      return { ok: false, error: 'تعذر التحقق من اتصال البلوتوث.' };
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
        const isBtOut = ['bluetooth', 'airpods', 'buds', 'hands-free', 'headset'].some((k) => label.includes(k));
        if (isBtOut) return false;
        return ['speaker', 'external', 'loudspeaker', 'سماعة'].some((k) => label.includes(k)) || d.deviceId === 'default';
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
        if (!btAlertStreamDest) btAlertStreamDest = ctx.createMediaStreamDestination();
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
      if (isBalanced || !state.bt.externalSpeakerDiffAlert) {
        engine.silenceTone();
        return;
      }
      engine.playAlertTone(true, diffValue, spanValue, false);
      return;
    }
    engine.playAlertTone(true, diffValue, spanValue, isBalanced);
  }

  function syncControlsFromState(applyBandToEngine = true) {
    if ($('tolSlider')) $('tolSlider').value = state.toleranceHz;
    if ($('tolVisSlider')) $('tolVisSlider').value = state.toleranceHz;
    if ($('tolValText')) $('tolValText').textContent = `${state.toleranceHz.toFixed(2)} Hz`;
    if ($('tolVisText')) $('tolVisText').textContent = `${state.toleranceHz.toFixed(2)} Hz`;

    if ($('spanSlider')) $('spanSlider').value = state.spanHz;
    if ($('spanValText')) $('spanValText').textContent = `${Math.round(state.spanHz)} Hz`;

    if ($('smoothSlider')) $('smoothSlider').value = state.smoothing;
    if ($('smoothValText')) $('smoothValText').textContent = state.smoothing.toFixed(2);

    if ($('soundToggle1')) $('soundToggle1').checked = state.soundEnabled;
    if ($('soundToggle3')) $('soundToggle3').checked = state.soundEnabled;
    if ($('vibToggle1')) $('vibToggle1').checked = state.vibrationEnabled;
    if ($('vibToggle3')) $('vibToggle3').checked = state.vibrationEnabled;

    if ($('trackTolSlider')) $('trackTolSlider').value = state.toleranceHz;
    if ($('trackTolInput')) $('trackTolInput').value = state.toleranceHz.toFixed(2);
    if ($('trackTolLabel')) $('trackTolLabel').textContent = `${state.toleranceHz.toFixed(2)} Hz`;

    if ($('trackSpanSlider')) $('trackSpanSlider').value = state.spanHz;
    if ($('trackSpanLabel')) $('trackSpanLabel').textContent = `${Math.round(state.spanHz)} Hz`;

    if ($('bandEnabledInput')) $('bandEnabledInput').checked = state.band.enabled;
    if ($('bandMinInput')) $('bandMinInput').value = state.band.minHz;
    if ($('bandMaxInput')) $('bandMaxInput').value = state.band.maxHz;

    if ($('btEnabledInput')) $('btEnabledInput').checked = state.bt.enabled;
    if ($('btExternalSpeakerAlertInput')) $('btExternalSpeakerAlertInput').checked = state.bt.externalSpeakerDiffAlert;

    syncFreqEnvButtonUI();
    updateBluetoothStatusUI();

    if (typeof engine.setBluetoothConfig === 'function') engine.setBluetoothConfig(state.bt);
    if (applyBandToEngine) engine.setBandConfig(state.band);
    updateToleranceZoneVisual();
  }

  function setErrorMessage(msg) {
    [$('errorBanner1'), $('errorBanner2'), $('errorBanner3')].forEach((b) => {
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

    if ($('systemTitle')) {
      $('systemTitle').textContent = isClassic ? 'كاشف المعادن' : isVisual ? 'الكاشف المرئي' : 'التتبع الترددي';
      $('systemTitle').classList.toggle('class-positive', isTracking);
    }
    if ($('liveBadge')) $('liveBadge').classList.toggle('hidden', !(isVisual && state.isRunning));

    if ($('navSystem1')) $('navSystem1').classList.toggle('hidden', !isClassic);
    if ($('controlsSystem1')) $('controlsSystem1').classList.remove('hidden');
    if ($('navSystem2')) $('navSystem2').classList.toggle('hidden', !isVisual);
    if ($('navSystem3')) $('navSystem3').classList.toggle('hidden', !isTracking);

    if ($('hudTopClassic')) $('hudTopClassic').classList.toggle('hidden', !isClassic);
    if ($('hudTopVisual')) $('hudTopVisual').classList.toggle('hidden', !isVisual);
    if ($('hudTopTracking')) $('hudTopTracking').classList.toggle('hidden', !isTracking);

    if ($('visualOverlay')) $('visualOverlay').classList.toggle('hidden', !isVisual);
    if ($('trackingOverlay')) $('trackingOverlay').classList.toggle('hidden', !isTracking);

    if ($('hudBottomClassic')) $('hudBottomClassic').classList.toggle('hidden', !isClassic);
    if ($('hudBottomVisual')) $('hudBottomVisual').classList.toggle('hidden', !isVisual);
    if ($('hudBottomTracking')) $('hudBottomTracking').classList.toggle('hidden', !isTracking);

    if ($('toolsSystem1')) $('toolsSystem1').classList.toggle('hidden', !isClassic);
    if ($('toolsSystem2')) $('toolsSystem2').classList.toggle('hidden', !isVisual);
    if ($('toolsSystem3')) $('toolsSystem3').classList.toggle('hidden', !isTracking);

    const label = state.isRunning ? 'إيقاف' : 'تشغيل';
    [$('toggleClassicBtn'), $('toggleVisualBtn'), $('toggleTrackingBtn')].forEach((btn) => {
      if (!btn) return;
      btn.textContent = label;
      btn.classList.toggle('is-running', state.isRunning);
    });

    if (!state.isRunning) {
      if ($('zeroClassicBtn')) $('zeroClassicBtn').disabled = true;
      if ($('zeroVisualBtn')) $('zeroVisualBtn').disabled = true;
      if ($('zeroTrackingBtn')) $('zeroTrackingBtn').disabled = true;
      if ($('cameraStatusText')) $('cameraStatusText').textContent = 'متوقفة';
      if ($('cameraFallback')) $('cameraFallback').classList.remove('hidden');

      if (isClassic) {
        if ($('classicState')) $('classicState').textContent = 'متوقف';
        if ($('classicClass')) {
          $('classicClass').textContent = 'متوقف';
          $('classicClass').className = 'class-tag';
        }
      } else if (isVisual) {
        if ($('visClass')) {
          $('visClass').textContent = 'متوقف';
          $('visClass').className = 'class-tag';
        }
        if ($('lockBadge')) $('lockBadge').textContent = 'بحث';
        if ($('visLockText')) $('visLockText').classList.add('hidden');
        if ($('targetDomeGroup')) $('targetDomeGroup').setAttribute('opacity', '0');
        resetVisualIndicators(true);
      } else if (isTracking) {
        if ($('trackClass')) {
          $('trackClass').textContent = 'متوقف';
          $('trackClass').className = 'class-tag';
        }
        if ($('jumpShape')) $('jumpShape').classList.add('hidden');
      }
    }
    syncFreqEnvButtonUI();
  }

  async function switchMode(newMode) {
    if (newMode === state.mode) return;
    stopSession();
    state.mode = newMode;
    state.smoothedDiff = 0;
    state.lastValidFreq = null;
    state.holdCounter = 0;
    state.companionFreq = null;
    state.activeJumpUntil = 0;
    frequencyEnv.reset();
    resetVisualIndicators(true);
    updateModeUI();
  }

  async function startSession() {
    if (state.isRunning) return;
    setErrorMessage('');

    if (typeof engine.setBluetoothConfig === 'function') engine.setBluetoothConfig(state.bt);

    if (state.bt.enabled) {
      const btCheck = await verifyBluetoothInputReady();
      if (!btCheck.ok) {
        state.isRunning = false;
        updateModeUI();
        setErrorMessage(btCheck.error);
        return;
      }
      routeAlertToExternalSpeakerIfPossible();
    } else {
      state.bt.connected = false;
      state.bt.status = 'disconnected';
      updateBluetoothStatusUI();
    }

    state.isRunning = true;
    state.smoothedDiff = 0;
    state.lastValidFreq = null;
    state.holdCounter = 0;
    state.companionFreq = null;
    state.activeJumpUntil = 0;
    frequencyEnv.reset();
    resetVisualIndicators(true);
    updateModeUI();

    recordStatEvent('measure_start', { system: state.mode, btEnabled: state.bt.enabled });
    startCamera();

    await engine.start(
      (analysis) => handleAudioAnalysis(analysis),
      (errMsg) => {
        if (state.bt.enabled && state.bt.preventInternalMicFallback) {
          state.bt.connected = false;
          state.bt.status = 'error';
          updateBluetoothStatusUI();
          stopSession();
          setErrorMessage(errMsg || 'تعذر استقبال إشارة البلوتوث.');
          return;
        }
        setErrorMessage(errMsg);
      },
      { bluetooth: { ...state.bt } }
    );

    if (state.bt.enabled && engine.isRunning) {
      state.bt.connected = true;
      state.bt.status = 'connected';
      updateBluetoothStatusUI();
    }

    if (engine.sampleRate > 0) {
      const nyq = (engine.sampleRate / 2).toFixed(0);
      const windowMs = ((engine.windowSize / engine.sampleRate) * 1000).toFixed(0);
      const minHz = Number(engine.effectiveMinHz || 0).toFixed(2);
      const info = `SR: ${engine.sampleRate} | نافذة: ${windowMs} ms | أدنى تردد مضبوط: ${minHz} Hz`;
      if ($('sampleRateInfo1')) $('sampleRateInfo1').textContent = info;
      if ($('sampleRateInfo3')) $('sampleRateInfo3').textContent = info;
    }
  }

  function stopSession() {
    state.isRunning = false;
    engine.stop();
    frequencyEnv.reset();
    stopCamera();
    if (jumpResetTimer) {
      clearTimeout(jumpResetTimer);
      jumpResetTimer = null;
    }
    state.bt.connected = false;
    state.bt.status = 'disconnected';
    updateBluetoothStatusUI();
    resetVisualIndicators(true);
    updateModeUI();
  }

  async function startCamera() {
    const videoEl = $('cameraVideo');
    if ($('cameraFallback')) $('cameraFallback').classList.remove('hidden');
    if ($('cameraStatusText')) $('cameraStatusText').textContent = 'جاري فتح الكاميرا...';

    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      if ($('cameraStatusText')) $('cameraStatusText').textContent = 'الكاميرا غير متاحة (القياس الصوتي مستمر)';
      return;
    }

    try {
      cameraStream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: 'environment' } },
        audio: false
      });
      if (videoEl) {
        videoEl.srcObject = cameraStream;
        await videoEl.play().catch(() => {});
      }
      if ($('cameraFallback')) $('cameraFallback').classList.add('hidden');
    } catch (_) {
      if ($('cameraStatusText')) $('cameraStatusText').textContent = 'تعذر فتح الكاميرا — القياس الصوتي مستمر';
    }
  }

  function stopCamera() {
    const videoEl = $('cameraVideo');
    if (cameraStream) {
      cameraStream.getTracks().forEach((t) => t.stop());
      cameraStream = null;
    }
    if (videoEl) videoEl.srcObject = null;
    if ($('cameraFallback')) $('cameraFallback').classList.remove('hidden');
    if ($('cameraStatusText')) $('cameraStatusText').textContent = 'متوقفة';
  }

  function handleAudioAnalysis(analysis) {
    if (!state.isRunning) return;

    const rawFreq = analysis &&
      analysis.hasSignal &&
      typeof analysis.frequency === 'number' &&
      Number.isFinite(analysis.frequency)
        ? analysis.frequency
        : null;

    if (rawFreq === null) {
      // An invalid frame must never be displayed as a live measurement.
      state.lastValidFreq = null;
      state.smoothedDiff = 0;
      frequencyEnv.reset();
      syncFreqEnvButtonUI();

      if ($('classicFreq')) $('classicFreq').textContent = '--';
      if ($('classicReference')) $('classicReference').textContent =
        state.referenceFreq === null ? '--' : `${state.referenceFreq.toFixed(2)} Hz`;
      if ($('classicDiff')) $('classicDiff').textContent = '--';
      if ($('classicState')) $('classicState').textContent =
        analysis && analysis.reason === 'reacquiring'
          ? 'التحقق من التردد الجديد'
          : 'لا توجد إشارة صالحة';
      if ($('classicClass')) {
        $('classicClass').textContent = state.referenceFreq === null ? 'حدد المرجع' : 'بانتظار الإشارة';
        $('classicClass').className = 'class-tag';
      }
      updateClassicBar(0);

      if ($('visCurrentFreq')) $('visCurrentFreq').textContent = '--';
      if ($('visReferenceFreq')) $('visReferenceFreq').textContent =
        state.referenceFreq === null ? '--' : `${state.referenceFreq.toFixed(2)} Hz`;
      if ($('visDiff')) $('visDiff').textContent = '--';
      if ($('visStrength')) $('visStrength').textContent = '0%';
      if ($('visClass')) {
        $('visClass').textContent = 'لا توجد إشارة صالحة';
        $('visClass').className = 'class-tag';
      }
      if ($('lockBadge')) $('lockBadge').textContent = 'بحث';
      if ($('visLockText')) $('visLockText').classList.add('hidden');
      if ($('targetDomeGroup')) $('targetDomeGroup').setAttribute('opacity', '0');
      resetVisualIndicators(false);

      if ($('trackFreq')) $('trackFreq').textContent = '--';
      if ($('trackReferenceFreq')) $('trackReferenceFreq').textContent =
        state.referenceFreq === null ? '--' : `${state.referenceFreq.toFixed(2)} Hz`;
      if ($('trackDiff')) $('trackDiff').textContent = '--';
      if ($('trackClass')) {
        $('trackClass').textContent = 'لا توجد إشارة صالحة';
        $('trackClass').className = 'class-tag';
      }
      updateTrackingBar(0);

      engine.silenceTone();
      if (typeof updateReferenceButtons === 'function') updateReferenceButtons();
      return;
    }

    state.lastValidFreq = rawFreq;
    frequencyEnv.capture(rawFreq, performance.now());
    syncFreqEnvButtonUI();

    if ($('classicFreq')) $('classicFreq').textContent = `${rawFreq.toFixed(2)} Hz`;
    if ($('visCurrentFreq')) $('visCurrentFreq').textContent = `${rawFreq.toFixed(2)} Hz`;
    if ($('trackFreq')) $('trackFreq').textContent = `${rawFreq.toFixed(2)} Hz`;

    if (state.referenceFreq === null) {
      // The reference is always user-selected; never auto-zero on the first frame.
      if ($('classicReference')) $('classicReference').textContent = '--';
      if ($('visReferenceFreq')) $('visReferenceFreq').textContent = '--';
      if ($('trackReferenceFreq')) $('trackReferenceFreq').textContent = '--';
      if ($('classicDiff')) $('classicDiff').textContent = '--';
      if ($('visDiff')) $('visDiff').textContent = '--';
      if ($('trackDiff')) $('trackDiff').textContent = '--';
      if ($('classicState')) $('classicState').textContent = 'اضغط تعيين المرجع';
      if ($('classicClass')) {
        $('classicClass').textContent = 'بانتظار المرجع';
        $('classicClass').className = 'class-tag';
      }
      if ($('visClass')) {
        $('visClass').textContent = 'بانتظار المرجع';
        $('visClass').className = 'class-tag';
      }
      if ($('trackClass')) {
        $('trackClass').textContent = 'بانتظار المرجع';
        $('trackClass').className = 'class-tag';
      }
      if ($('visStrength')) $('visStrength').textContent = '0%';
      updateClassicBar(0);
      updateTrackingBar(0);
      resetVisualIndicators(false);
      engine.silenceTone();
      updateReferenceButtons();
      return;
    }

    const signedDiff = rawFreq - state.referenceFreq;
    const absDiff = Math.abs(signedDiff);
    const isBalanced = absDiff <= state.toleranceHz;
    const sensitivityScale = Math.max(1, state.spanHz);
    const strengthPct = clamp((absDiff / sensitivityScale) * 100, 0, 100);

    // Smoothing is presentation-only; the reported frequency and signed difference remain raw.
    const alpha = clamp(state.smoothing, 0.05, 1);
    state.smoothedDiff = state.smoothedDiff === 0
      ? signedDiff
      : state.smoothedDiff + alpha * (signedDiff - state.smoothedDiff);

    const toneType = isBalanced ? 'neutral' : signedDiff > 0 ? 'positive' : 'negative';
    const classLabel = isBalanced ? 'داخل السماحية'
      : signedDiff > 0 ? 'ارتفاع عن المرجع' : 'انخفاض عن المرجع';
    const classCss = isBalanced ? 'class-balanced'
      : signedDiff > 0 ? 'class-positive' : 'class-negative';

    const refText = `${state.referenceFreq.toFixed(2)} Hz`;
    const diffText = `${signedDiff >= 0 ? '+' : ''}${signedDiff.toFixed(2)} Hz`;

    if ($('classicReference')) $('classicReference').textContent = refText;
    if ($('visReferenceFreq')) $('visReferenceFreq').textContent = refText;
    if ($('trackReferenceFreq')) $('trackReferenceFreq').textContent = refText;

    if ($('classicDiff')) $('classicDiff').textContent = diffText;
    if ($('visDiff')) $('visDiff').textContent = diffText;
    if ($('trackDiff')) $('trackDiff').textContent = diffText;

    if ($('classicState')) $('classicState').textContent = isBalanced
      ? 'داخل نطاق السماحية'
      : signedDiff > 0 ? 'التردد أعلى من المرجع' : 'التردد أقل من المرجع';

    [['classicClass'], ['visClass'], ['trackClass']].forEach(([id]) => {
      const el = $(id);
      if (!el) return;
      el.textContent = classLabel;
      el.className = `class-tag ${classCss}`;
    });

    if ($('visStrength')) $('visStrength').textContent = `${Math.round(strengthPct)}%`;
    if ($('visDepth')) $('visDepth').textContent = '--';

    // Every display mode uses the same reference comparison and the same raw measurement.
    updateClassicBar(state.smoothedDiff);
    updateTrackingBar(state.smoothedDiff);

    const isLocked = !isBalanced;
    if ($('lockBadge')) $('lockBadge').textContent = isLocked ? 'استجابة' : 'محايد';
    if ($('visLockText')) $('visLockText').classList.toggle('hidden', !isLocked);

    const domeGroup = $('targetDomeGroup');
    if (domeGroup) domeGroup.setAttribute('opacity', isLocked ? '0.92' : '0.28');
    const strokeColor = toneType === 'positive' ? '#22c55e'
      : toneType === 'negative' ? '#eab308' : '#38bdf8';
    if ($('domeShell')) $('domeShell').setAttribute('stroke', strokeColor);
    if ($('domeRing')) $('domeRing').setAttribute('stroke', strokeColor);
    updateVisualExtraIndicators(absDiff, isLocked, toneType, strengthPct);

    emitAlertToneWithBtRules(state.soundEnabled, signedDiff, sensitivityScale, isBalanced);
    triggerVibrationIfNeeded(!isBalanced, strengthPct);
    updateReferenceButtons();
  }

  function updateClassicBar(diffValue) {
    const bar = $('classicDiffBar');
    if (!bar) return;
    const ratio = clamp(diffValue / Math.max(1, state.spanHz), -1, 1);
    const pct = Math.abs(ratio) * 50;
    bar.style.width = `${pct.toFixed(1)}%`;
    bar.style.left = ratio >= 0 ? '50%' : `${(50 - pct).toFixed(1)}%`;
    bar.style.background = ratio >= 0 ? '#22c55e' : '#eab308';
  }

  function updateTrackingBar(diffValue) {
    const bar = $('trackDiffBar');
    if (!bar) return;
    const ratio = clamp(diffValue / Math.max(1, state.trackSpanHz), -1, 1);
    const pct = Math.abs(ratio) * 50;
    bar.style.width = `${pct.toFixed(1)}%`;
    bar.style.left = ratio >= 0 ? '50%' : `${(50 - pct).toFixed(1)}%`;
    bar.style.background = ratio >= 0 ? '#22c55e' : '#eab308';
  }

  function updateToleranceZoneVisual() {
    const zone = $('tolZoneRect');
    if (!zone) return;
    const ratio = clamp((state.toleranceHz * 2) / Math.max(1, state.spanHz * 2), 0.04, 0.9);
    const width = ratio * 100;
    zone.setAttribute('width', width.toFixed(1));
    zone.setAttribute('x', ((100 - width) / 2).toFixed(1));
  }

  function estimateDepthLabel(absDiff, span) {
    const ratio = absDiff / Math.max(1, span);
    if (ratio < 0.25) return 'سطحي جداً';
    if (ratio < 0.6) return 'متوسط';
    return 'عميق / قوي';
  }

  function triggerVibrationIfNeeded(active, strengthPct) {
    if (!state.vibrationEnabled || !active || typeof navigator.vibrate !== 'function') return;
    const now = performance.now();
    if (now - lastVibTs < 260) return;
    lastVibTs = now;
    const pulseMs = Math.round(25 + (clamp(strengthPct, 0, 100) / 100) * 65);
    try { navigator.vibrate(pulseMs); } catch (_) {}
  }

  function updateReferenceButtons() {
    const disabled = !state.isRunning || state.lastValidFreq === null;
    ['zeroClassicBtn', 'zeroVisualBtn', 'zeroTrackingBtn'].forEach((id) => {
      if ($(id)) $(id).disabled = disabled;
    });
  }

  function zeroReference() {
    if (state.lastValidFreq === null) return;
    state.referenceFreq = state.lastValidFreq;
    state.smoothedDiff = 0;
    resetVisualIndicators(false);
    handleAudioAnalysis({ hasSignal: true, frequency: state.lastValidFreq, reason: 'ok' });
  }

  function recordStatEvent(eventType, payload = {}) {
    try {
      const seenRaw = localStorage.getItem(SEEN_EVENTS_KEY);
      const seen = seenRaw ? JSON.parse(seenRaw) : [];
      const eventId = `${eventType}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
      if (seen.includes(eventId)) return;
      seen.push(eventId);
      localStorage.setItem(SEEN_EVENTS_KEY, JSON.stringify(seen.slice(-200)));

      const pendingRaw = localStorage.getItem(PENDING_STATS_KEY);
      const pending = pendingRaw ? JSON.parse(pendingRaw) : [];
      pending.push({ id: eventId, type: eventType, payload, ts: Date.now() });
      localStorage.setItem(PENDING_STATS_KEY, JSON.stringify(pending.slice(-100)));

      if (navigator.onLine && typeof fetch === 'function') flushPendingStats();
    } catch (_) {}
  }

  async function flushPendingStats() {
    try {
      const pendingRaw = localStorage.getItem(PENDING_STATS_KEY);
      const pending = pendingRaw ? JSON.parse(pendingRaw) : [];
      if (!pending.length) return;
      const res = await fetch('/api/stats', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ events: pending })
      });
      if (res.ok) localStorage.removeItem(PENDING_STATS_KEY);
    } catch (_) {}
  }

  async function loadAnnouncement() {
    const banner = $('announcementBanner');
    if (!banner) return;
    try {
      const res = await fetch('/api/announcement', { cache: 'no-store' });
      if (!res.ok) return;
      const data = await res.json();
      if (!data || !data.active || !data.text) {
        banner.classList.add('hidden');
        return;
      }
      const dismissedId = localStorage.getItem(DISMISSED_MSG_KEY);
      if (data.id && dismissedId === String(data.id)) {
        banner.classList.add('hidden');
        return;
      }
      banner.textContent = data.text;
      banner.classList.remove('hidden');
    } catch (_) {}
  }

  function bindEvents() {
    $('tabClassic')?.addEventListener('click', () => switchMode('classic'));
    $('tabVisual')?.addEventListener('click', () => switchMode('visual'));
    $('tabTracking')?.addEventListener('click', () => switchMode('tracking'));

    const toggleRun = () => (state.isRunning ? stopSession() : startSession());
    $('toggleClassicBtn')?.addEventListener('click', toggleRun);
    $('toggleVisualBtn')?.addEventListener('click', toggleRun);
    $('toggleTrackingBtn')?.addEventListener('click', toggleRun);

    $('zeroClassicBtn')?.addEventListener('click', zeroReference);
    $('zeroVisualBtn')?.addEventListener('click', zeroReference);
    $('zeroTrackingBtn')?.addEventListener('click', zeroReference);

    $('toggleFreqEnvBtn')?.addEventListener('click', () => {
      frequencyEnv.setEnabled(!frequencyEnv.enabled);
      syncFreqEnvButtonUI();
      saveSettings();
    });

    const syncTol = (val) => {
      state.toleranceHz = clamp(Number(val) || 0, 0, 250);
      syncControlsFromState(false);
      saveSettings();
    };
    $('tolSlider')?.addEventListener('input', (e) => syncTol(e.target.value));
    $('tolVisSlider')?.addEventListener('input', (e) => syncTol(e.target.value));

    $('spanSlider')?.addEventListener('input', (e) => {
      state.spanHz = clamp(Number(e.target.value) || 0, 0, 250);
      syncControlsFromState(false);
      saveSettings();
    });

    $('smoothSlider')?.addEventListener('input', (e) => {
      state.smoothing = clamp(Number(e.target.value) || 0.3, 0.05, 1);
      syncControlsFromState(false);
      saveSettings();
    });

    const syncSound = (checked) => {
      state.soundEnabled = Boolean(checked);
      if (!state.soundEnabled) engine.silenceTone();
      syncControlsFromState(false);
      saveSettings();
    };
    $('soundToggle1')?.addEventListener('change', (e) => syncSound(e.target.checked));
    $('soundToggle3')?.addEventListener('change', (e) => syncSound(e.target.checked));

    const syncVib = (checked) => {
      state.vibrationEnabled = Boolean(checked);
      syncControlsFromState(false);
      saveSettings();
    };
    $('vibToggle1')?.addEventListener('change', (e) => syncVib(e.target.checked));
    $('vibToggle3')?.addEventListener('change', (e) => syncVib(e.target.checked));

    $('trackTolSlider')?.addEventListener('input', (e) => {
      state.toleranceHz = clamp(Number(e.target.value) || 0, 0, 250);
      syncControlsFromState(false);
      saveSettings();
    });
    $('trackTolInput')?.addEventListener('change', (e) => {
      state.toleranceHz = clamp(Number(e.target.value) || 0, 0, 250);
      syncControlsFromState(false);
      saveSettings();
    });
    $('trackSpanSlider')?.addEventListener('input', (e) => {
      state.spanHz = clamp(Number(e.target.value) || 0, 0, 250);
      syncControlsFromState(false);
      saveSettings();
    });

    $('applyBandBtn')?.addEventListener('click', () => {
      const minHz = Math.max(1, Number($('bandMinInput')?.value) || 14500);
      const maxHz = Math.max(minHz + 1, Number($('bandMaxInput')?.value) || 15000);
      state.band = { enabled: Boolean($('bandEnabledInput')?.checked), minHz, maxHz };
      engine.setBandConfig(state.band);
      saveSettings();
    });

    $('btEnabledInput')?.addEventListener('change', (e) => {
      state.bt.enabled = Boolean(e.target.checked);
      updateBluetoothStatusUI();
      saveSettings();
    });
    $('btExternalSpeakerAlertInput')?.addEventListener('change', (e) => {
      state.bt.externalSpeakerDiffAlert = Boolean(e.target.checked);
      saveSettings();
    });

    const ytLink = $('youtubeChannelLink');
    if (ytLink) ytLink.href = YT_URL;

    window.addEventListener('online', () => {
      flushPendingStats();
      loadAnnouncement();
    });
  }

  function init() {
    loadSettings();
    syncControlsFromState(true);
    bindEvents();
    updateModeUI();
    loadAnnouncement();
    flushPendingStats();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded
