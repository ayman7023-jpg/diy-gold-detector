// استكمال handleAudioAnalysis(analysis)
    let activeFreq = null;
    const rawFreq = typeof analysis.frequency === 'number' && Number.isFinite(analysis.frequency)
      ? analysis.frequency
      : null;

    if (analysis.hasSignal && rawFreq !== null) {
      const nowMs = performance.now();
      const bypassGuards = state.bypassGuards !== false; // افتراضياً: تجاوز كامل للحارس والبوابة

      if (bypassGuards) {
        activeFreq = rawFreq;
      } else {
        const guardedFreq = applyStepGuard(rawFreq, nowMs);
        const pulseRes = applyPulseBehaviorFilter(guardedFreq, nowMs);
        activeFreq = pulseRes.accepted ? pulseRes.freq : (state.lastValidFreq ?? guardedFreq);
      }

      state.lastValidFreq = activeFreq;
      state.holdCounter = 0;
    } else if (state.lastValidFreq !== null && state.holdCounter < state.maxHoldUpdates) {
      state.holdCounter++;
      activeFreq = state.lastValidFreq;
    } else {
      state.lastValidFreq = null;
      state.holdCounter = 0;
    }

    if (activeFreq === null) {
      engine.silenceTone();
      if (state.mode === 'classic') {
        $('classicFreq').textContent = '--';
        $('classicDiff').textContent = '--';
        $('classicState').textContent = 'بانتظار إشارة';
        $('classicClass').textContent = 'لا إشارة';
        $('classicClass').className = 'class-tag';
        updateClassicBar(0);
      } else if (state.mode === 'visual') {
        $('visDiff').textContent = '--';
        $('visClass').textContent = 'بانتظار إشارة';
        $('visClass').className = 'class-tag';
        $('lockBadge').textContent = 'بحث';
        $('visLockText').classList.add('hidden');
        $('targetDomeGroup').setAttribute('opacity', '0');
      }
      return;
    }

    if (state.referenceFreq === null) {
      state.referenceFreq = activeFreq;
      $('zeroClassicBtn').disabled = false;
      $('zeroVisualBtn').disabled = false;
    }

    const signedDiff = activeFreq - state.referenceFreq;
    const absDiff = Math.abs(signedDiff);
    const alpha = clamp(state.smoothing, 0.05, 1);
    state.smoothedDiff = state.smoothedDiff === 0
      ? signedDiff
      : state.smoothedDiff + alpha * (signedDiff - state.smoothedDiff);

    const isBalanced = absDiff <= state.toleranceHz;
    const span = Math.max(1, state.spanHz);
    const strengthPct = clamp((absDiff / span) * 100, 0, 100);

    let toneType = 'neutral';
    let classLabel = 'متوازن';
    let classCss = 'class-balanced';

    if (!isBalanced) {
      if (signedDiff > 0) {
        toneType = 'positive';
        classLabel = 'موجب / ثمين (+Δf)';
        classCss = 'class-positive';
      } else {
        toneType = 'negative';
        classLabel = 'سالب / حديدي (-Δf)';
        classCss = 'class-negative';
      }
    }

    if (state.mode === 'classic') {
      $('classicFreq').textContent = `${activeFreq.toFixed(2)} Hz`;
      $('classicDiff').textContent = `${signedDiff >= 0 ? '+' : ''}${signedDiff.toFixed(2)} Hz`;
      $('classicState').textContent = isBalanced ? 'متوازن على المرجع' : 'انحراف مباشر';
      $('classicClass').textContent = classLabel;
      $('classicClass').className = `class-tag ${classCss}`;
      updateClassicBar(state.smoothedDiff);
    } else if (state.mode === 'visual') {
      $('visDiff').textContent = `${signedDiff >= 0 ? '+' : ''}${signedDiff.toFixed(2)} Hz`;
      $('visStrength').textContent = `${Math.round(strengthPct)}%`;
      $('visDepth').textContent = estimateDepthLabel(absDiff, span);
      $('visClass').textContent = classLabel;
      $('visClass').className = `class-tag ${classCss}`;

      const isLocked = !isBalanced;
      $('lockBadge').textContent = isLocked ? 'قفل هدف' : 'متوازن';
      $('visLockText').classList.toggle('hidden', !isLocked);

      const domeGroup = $('targetDomeGroup');
      domeGroup.setAttribute('opacity', isLocked ? '0.92' : '0.28');
      const strokeColor = toneType === 'positive' ? '#22c55e' : toneType === 'negative' ? '#eab308' : '#38bdf8';
      const domeShell = $('domeShell');
      const domeRing = $('domeRing');
      if (domeShell) domeShell.setAttribute('stroke', strokeColor);
      if (domeRing) domeRing.setAttribute('stroke', strokeColor);

      updateVisualExtraIndicators(absDiff, isLocked, toneType, strengthPct);
    }

    emitAlertToneWithBtRules(state.soundEnabled, signedDiff, span, isBalanced);
    triggerVibrationIfNeeded(!isBalanced, strengthPct);
  }

  function processTrackingMode(analysis) {
    if (!state.isRunning) return;
    const rawFreq = typeof analysis.frequency === 'number' && Number.isFinite(analysis.frequency)
      ? analysis.frequency
      : null;

    if (!analysis.hasSignal || rawFreq === null) {
      $('trackFreq').textContent = '--';
      $('trackDiff').textContent = '--';
      $('trackClass').textContent = 'لا إشارة';
      $('trackClass').className = 'class-tag';
      engine.silenceTone();
      return;
    }

    const nowMs = performance.now();
    const prevFreq = state.companionFreq;
    state.companionFreq = rawFreq;

    const jumpDiff = prevFreq === null ? 0 : rawFreq - prevFreq;
    const absJump = Math.abs(jumpDiff);
    const isSignificant = absJump > state.trackToleranceHz;

    if (isSignificant) {
      state.lastJumpDiff = jumpDiff;
      state.lastJumpClass = jumpDiff > 0 ? 'قفزة موجبة' : 'قفزة سالبة';
      state.activeJumpUntil = nowMs + 900;
      $('jumpShape').classList.remove('hidden');
      if (jumpResetTimer) clearTimeout(jumpResetTimer);
      jumpResetTimer = setTimeout(() => {
        if (performance.now() >= state.activeJumpUntil) {
          $('jumpShape').classList.add('hidden');
        }
      }, 950);
    }

    const active = nowMs < state.activeJumpUntil;
    const shownDiff = active ? state.lastJumpDiff : jumpDiff;
    const classCss = !isSignificant
      ? 'class-balanced'
      : jumpDiff > 0
        ? 'class-positive'
        : 'class-negative';

    $('trackFreq').textContent = `${rawFreq.toFixed(2)} Hz`;
    $('trackDiff').textContent = `${shownDiff >= 0 ? '+' : ''}${shownDiff.toFixed(2)} Hz`;
    $('trackClass').textContent = isSignificant ? state.lastJumpClass : 'تتبع مباشر';
    $('trackClass').className = `class-tag ${classCss}`;
    updateTrackingBar(shownDiff);

    emitAlertToneWithBtRules(state.soundEnabled, shownDiff, Math.max(1, state.trackSpanHz), !isSignificant);
    triggerVibrationIfNeeded(isSignificant, clamp((absJump / Math.max(1, state.trackSpanHz)) * 100, 0, 100));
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

  function zeroReference() {
    if (state.lastValidFreq !== null) {
      state.referenceFreq = state.lastValidFreq;
      state.smoothedDiff = 0;
      resetVisualIndicators(false);
    }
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

      if (navigator.onLine && typeof fetch === 'function') {
        flushPendingStats();
      }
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
      if (res.ok) {
        localStorage.removeItem(PENDING_STATS_KEY);
      }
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

    const syncTol = (val) => {
      state.toleranceHz = clamp(Number(val) || 0, 0, 50);
      syncControlsFromState(false);
      saveSettings();
    };
    $('tolSlider')?.addEventListener('input', (e) => syncTol(e.target.value));
    $('tolVisSlider')?.addEventListener('input', (e) => syncTol(e.target.value));

    $('spanSlider')?.addEventListener('input', (e) => {
      state.spanHz = clamp(Number(e.target.value) || 50, 1, 1000);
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
      state.trackToleranceHz = clamp(Number(e.target.value) || 0.5, 0, 50);
      syncControlsFromState(false);
      saveSettings();
    });
    $('trackTolInput')?.addEventListener('change', (e) => {
      state.trackToleranceHz = clamp(Number(e.target.value) || 0.5, 0, 50);
      syncControlsFromState(false);
      saveSettings();
    });
    $('trackSpanSlider')?.addEventListener('input', (e) => {
      state.trackSpanHz = clamp(Number(e.target.value) || 50, 1, 1000);
      syncControlsFromState(false);
      saveSettings();
    });

    $('applyBandBtn')?.addEventListener('click', () => {
      const minHz = Math.max(1, Number($('bandMinInput')?.value) || 14500);
      const maxHz = Math.max(minHz + 1, Number($('bandMaxInput')?.value) || 15000);
      state.band = {
        enabled: Boolean($('bandEnabledInput')?.checked),
        minHz,
        maxHz
      };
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
    $('stepGuardEnabledInput')?.addEventListener('change', (e) => {
      state.stepGuard.enabled = Boolean(e.target.checked);
      state.bypassGuards = !(state.stepGuard.enabled || state.pulseBehavior.enabled);
      updateBluetoothStatusUI();
      saveSettings();
    });
    $('pulseBehaviorEnabledInput')?.addEventListener('change', (e) => {
      state.pulseBehavior.enabled = Boolean(e.target.checked);
      state.bypassGuards = !(state.stepGuard.enabled || state.pulseBehavior.enabled);
      saveSettings();
    });
    $('pulseMinCountInput')?.addEventListener('change', (e) => {
      state.pulseBehavior.minConsecutivePulses = clamp(Math.round(Number(e.target.value) || 3), 2, 20);
      saveSettings();
    });
    $('btMaxJumpInput')?.addEventListener('change', (e) => {
      state.stepGuard.maxJumpHz = clamp(Number(e.target.value) || 300, 1, 10000);
      saveSettings();
    });
    $('btMaxRateInput')?.addEventListener('change', (e) => {
      state.stepGuard.maxRateHzPerSec = clamp(Number(e.target.value) || 50, 1, 5000);
      saveSettings();
    });
    $('btStabilityWindowInput')?.addEventListener('change', (e) => {
      state.stepGuard.stabilityWindowMs = clamp(Number(e.target.value) || 400, 50, 5000);
      saveSettings();
    });
    $('btStabilityDeltaInput')?.addEventListener('change', (e) => {
      state.stepGuard.stabilityMaxDeltaHz = clamp(Number(e.target.value) || 8, 0.1, 500);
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
    // اجعل الوضع الافتراضي متجاوزاً للحارس والبوابة إلا إذا فعّلهما المستخدم بوضوح بعد التحميل
    state.bypassGuards = false;
    state.stepGuard.enabled = false;
    state.pulseBehavior.enabled = false;
    state.bypassGuards = true;

    syncControlsFromState(true);
    bindEvents();
    updateModeUI();
    loadAnnouncement();
    flushPendingStats();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
