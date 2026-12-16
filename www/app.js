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
      statusEl.textContent = `مرتبط${devText} — استقبال فقط • ${guardLabel}`;
    } else if (state.bt.status === 'connecting') {
      statusEl.textContent = `جاري التحقق من البلوتوث... • ${guardLabel}`;
    } else if (state.bt.status === 'error') {
      statusEl.textContent = `تعذر ربط البلوتوث (تم منع الميكروفون الداخلي) • ${guardLabel}`;
    } else {
      statusEl.textContent = `مفعّل بانتظار التشغيل والربط • ${guardLabel}`;
    }
  }

  /**
   * حارس التدرج والاستقرار:
   * يعمل فقط عند تفعيل وربط البلوتوث؛ وعند عدم ربط البلوتوث يُعاد التردد كما هو دون تقييد.
   */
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

  /**
   * التحقق من توفر جهاز إدخال بلوتوث/خارجي ومنع السقوط الصامت على الميكروفون الداخلي في وضع البلوتوث.
   */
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

  /**
   * توجيه التنبيه الصوتي لوجود فرق عن المرجعي إلى السماعة الخارجية قدر الإمكان دون إرسال صوت إلى البلوتوث.
   */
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

  /**
   * تشغيل التنبيه الصوتي وفق قواعد البلوتوث:
   * - لا يُرسل أي صوت إلى قناة البلوتوث.
   * - عند وجود فرق عن المرجعي (isBalanced === false) في وضع البلوتوث، يبقَى التنبيه الصوتي على السماعة الخارجية قدر الإمكان.
   */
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
    $('trackTolInput').value = state.trackToleranceHz.toFixed(3);$('trackTolLabel').textContent = `${state.trackToleranceHz.toFixed(3)} Hz`;

    $('trackSpanSlider').value = state.trackSpanHz;
    $('trackSpanLabel').textContent = `${Math.round(state.trackSpanHz)} Hz`;

    $('bandEnabledInput').checked = state.band.enabled;
    $('bandMinInput').value = state.band.minHz;
    $('bandMaxInput').value = state.band.maxHz;

    if ($('btEnabledInput'))$('btEnabledInput').checked = state.bt.enabled;
    if ($('btExternalSpeakerAlertInput'))$('btExternalSpeakerAlertInput').checked = state.bt.externalSpeakerDiffAlert;
    if ($('stepGuardEnabledInput'))$('stepGuardEnabledInput').checked = state.stepGuard.enabled;
    if ($('btMaxJumpInput'))$('btMaxJumpInput').value = state.stepGuard.maxJumpHz;
    if ($('btMaxRateInput'))$('btMaxRateInput').value = state.stepGuard.maxRateHzPerSec;
    if ($('btStabilityWindowInput'))$('btStabilityWindowInput').value = state.stepGuard.stabilityWindowMs;
    if ($('btStabilityDeltaInput'))$('btStabilityDeltaInput').value = state.stepGuard.stabilityMaxDeltaHz;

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
    const banners = [$('errorBanner1'), $('errorBanner2'),$('errorBanner3')];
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

    $('systemTitle').classList.toggle('class-positive', isTracking);$('liveBadge').classList.toggle('hidden', !(isVisual && state.isRunning));

    $('navSystem1').classList.toggle('hidden', !isClassic);$('controlsSystem1').classList.toggle('hidden', !isClassic);
    $('navSystem2').classList.toggle('hidden', !isVisual);$('navSystem3').classList.toggle('hidden', !isTracking);

    $('hudTopClassic').classList.toggle('hidden', !isClassic);
    $('hudTopVisual').classList.toggle('hidden', !isVisual);$('hudTopTracking').classList.toggle('hidden', !isTracking);

    $('visualOverlay').classList.toggle('hidden', !isVisual);$('trackingOverlay').classList.toggle('hidden', !isTracking);

    $('hudBottomClassic').classList.toggle('hidden', !isClassic);
    $('hudBottomVisual').classList.toggle('hidden', !isVisual);$('hudBottomTracking').classList.toggle('hidden', !isTracking);

    $('toolsSystem1').classList.toggle('hidden', !isClassic);
    $('toolsSystem2').classList.toggle('hidden', !isVisual);$('toolsSystem3').classList.toggle('hidden', !isTracking);

    const label = state.isRunning ? 'إيقاف' : 'تشغيل';
    $('toggleClassicBtn').textContent = label;
    $('toggleVisualBtn').textContent = label;
    $('toggleTrackingBtn').textContent = label;

    [$('toggleClassicBtn'), $('toggleVisualBtn'),$('toggleTrackingBtn')].forEach((btn) => {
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
        $('visClass').className = 'class-tag';$('lockBadge').textContent = 'بحث';
        $('visLockText').classList.add('hidden');
        $('targetDomeGroup').setAttribute('opacity', '0'); } else if (isTracking) {$('trackClass').textContent = 'متوقف';
        $('trackClass').className = 'class-tag';$('jumpShape').classList.add('hidden');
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
    updateModeUI();
  }

  async function startSession() {
    if (state.isRunning) return;
    setErrorMessage('');

    if (typeof engine.setBluetoothConfig === 'function') {
      engine.setBluetoothConfig(state.bt);
    }

    // منع السقوط الصامت على الميكروفون الداخلي عند اختيار وضع البلوتوث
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
    $('cameraFallback').classList.remove('hidden');$('cameraStatusText').textContent = 'جاري فتح الكاميرا...';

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
    $('cameraFallback').classList.remove('hidden');$('cameraStatusText').textContent = 'متوقفة';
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

    // النظام الأول والثاني (مرجع ثابت f_ref + حساب Δf + تثبيت قصير عند فقدان الإشارة)
    let activeFreq = null;
    if (analysis.hasSignal && typeof analysis.frequency === 'number') {
      activeFreq = applyStepGuard(analysis.frequency);
      state.lastValidFreq = activeFreq;
      state.
