(function () {
  'use strict';

  const SETTINGS_KEY = 'diy_gd_settings_v2';
  const DISMISSED_MESSAGE_KEY = 'diy_gd_dismissed_message';
  const PENDING_STATS_KEY = 'diy_gd_pending_stats_v2';
  const SEEN_EVENTS_KEY = 'diy_gd_seen_events_v2';

  const state = {
    isRunning: false,
    opticalRunning: false,
    cameraMode: 'off',
    currentFrequency: null,
    referenceFrequency: null,
    lastAnalysis: null,
    toleranceHz: 0.5,
    sensitivityHz: 50,
    soundEnabled: false,
    vibrationEnabled: false,
    feedbackMode: 'normal',
    selectedInputId: '',
    band: {
      enabled: false,
      minHz: 20,
      maxHz: 22000
    },
    bluetooth: {
      enabled: false,
      externalSpeakerAlert: true,
      preventInternalMicFallback: true
    }
  };

  const engine = new AudioFrequencyEngine();
  const $ = (id) => document.getElementById(id);
  let cameraStream = null;
  let renderer3D = null;
  let lastVibrationAt = 0;
  // Briefly retain the last valid reading across isolated noisy FFT windows.
  let invalidAnalysisSince = null;
  const SIGNAL_HOLD_MS = 700;
  let wakeLock = null;
  let cameraStartPromise = null;
  let lastSpokenState = null;

  function clamp(value, min, max) {
    return Math.min(max, Math.max(min, value));
  }

  function setText(id, value) {
    const element = $(id);
    if (element) element.textContent = value;
  }

  function setStatus(message, kind = '') {
    const element = $('measurementStatus');
    if (!element) return;
    element.textContent = message;
    element.className = 'measurement-status' + (kind ? ' status-' + kind : '');
  }

  function loadSettings() {
    try {
      const raw = localStorage.getItem(SETTINGS_KEY);
      if (!raw) return;
      const saved = JSON.parse(raw);

      if (Number.isFinite(saved.toleranceHz)) {
        state.toleranceHz = clamp(saved.toleranceHz, 0, 250);
      }
      if (Number.isFinite(saved.sensitivityHz)) {
        state.sensitivityHz = clamp(saved.sensitivityHz, 0, 250);
      }
      if (typeof saved.soundEnabled === 'boolean') state.soundEnabled = saved.soundEnabled;
      if (typeof saved.vibrationEnabled === 'boolean') state.vibrationEnabled = saved.vibrationEnabled;
      if (saved.feedbackMode === 'voice') state.feedbackMode = 'voice';
      // Camera is intentionally not restored from storage: it must start only
      // after an explicit user action in this session.
      if (saved.band && typeof saved.band === 'object') {
        state.band.enabled = Boolean(saved.band.enabled);
        state.band.minHz = clamp(Number(saved.band.minHz) || 20, 0.1, 24000);
        state.band.maxHz = clamp(Number(saved.band.maxHz) || 22000, state.band.minHz + 0.1, 24000);
      }
      if (saved.bluetooth && typeof saved.bluetooth === 'object') {
        state.bluetooth.enabled = Boolean(saved.bluetooth.enabled);
        state.bluetooth.externalSpeakerAlert =
          typeof saved.bluetooth.externalSpeakerAlert === 'boolean'
            ? saved.bluetooth.externalSpeakerAlert
            : true;
      }
    } catch (_) {
      // Corrupt or unavailable local settings do not prevent the detector from starting.
    }
  }

  function saveSettings() {
    try {
      localStorage.setItem(SETTINGS_KEY, JSON.stringify({
        toleranceHz: state.toleranceHz,
        sensitivityHz: state.sensitivityHz,
        soundEnabled: state.soundEnabled,
        vibrationEnabled: state.vibrationEnabled,
        feedbackMode: state.feedbackMode,
        band: state.band,
        bluetooth: state.bluetooth
      }));
    } catch (_) {}
  }

  function syncSettingsUI() {
    if ($('toleranceSlider')) $('toleranceSlider').value = state.toleranceHz;
    setText('toleranceValue', state.toleranceHz.toFixed(2) + ' Hz');

    if ($('sensitivitySlider')) $('sensitivitySlider').value = state.sensitivityHz;
    setText('sensitivityValue', Math.round(state.sensitivityHz) + ' Hz');

    if ($('soundEnabled')) $('soundEnabled').checked = state.soundEnabled;
    if ($('vibrationEnabled')) $('vibrationEnabled').checked = state.vibrationEnabled;
    if ($('feedbackMode')) $('feedbackMode').value = state.feedbackMode;

    if ($('bandEnabled')) $('bandEnabled').checked = state.band.enabled;
    if ($('bandMinHz')) $('bandMinHz').value = state.band.minHz;
    if ($('bandMaxHz')) $('bandMaxHz').value = state.band.maxHz;

    if ($('bluetoothEnabled')) $('bluetoothEnabled').checked = state.bluetooth.enabled;
    if ($('externalSpeakerAlert')) {
      $('externalSpeakerAlert').checked = state.bluetooth.externalSpeakerAlert;
    }
  }

  function updateReferenceButton() {
    const button = $('setReferenceBtn');
    if (button) button.disabled = (!state.isRunning && !state.opticalRunning) || state.currentFrequency === null;
  }

  function updateCameraModeButtons() {
    const modes = [
      ['cameraOffBtn', 'off'],
      ['cameraBtn', 'camera'],
      ['camera3dBtn', '3d']
    ];
    for (const [id, mode] of modes) {
      const button = $(id);
      if (!button) continue;
      const active = state.cameraMode === mode;
      button.classList.toggle('active', active);
      button.setAttribute('aria-pressed', active ? 'true' : 'false');
    }
  }

  function updateIndicator(signedDiff, isBalanced) {
    // Preserve the existing control direction: a higher sensitivity setting
    // produces a larger visual response for the same frequency difference.
    const visualGain = state.sensitivityHz / 250;
    const ratio = clamp((signedDiff * visualGain) / 50, -1, 1);
    const center = 50;
    const position = center + ratio * 50;
    const bar = $('indicatorBar');
    const dot = $('indicatorDot');

    if (bar) {
      const width = Math.abs(ratio) * 50;
      bar.style.width = width + '%';
      bar.style.left = ratio >= 0 ? center + '%' : position + '%';
      bar.style.background = isBalanced ? 'var(--app-blue)' :
        signedDiff > 0 ? 'var(--app-green)' : 'var(--app-yellow)';
    }
    if (dot) {
      dot.style.left = position + '%';
      dot.style.background = isBalanced ? 'var(--app-blue)' :
        signedDiff > 0 ? 'var(--app-green)' : 'var(--app-yellow)';
    }

    return clamp((Math.abs(ratio)) * 100, 0, 100);
  }

  function update3D(signedDiff, strengthPercent, isBalanced) {
    if (renderer3D && state.cameraMode === '3d') {
      const visibleStrength = isBalanced || state.sensitivityHz <= 0
        ? 0
        : strengthPercent;
      renderer3D.setResponse(signedDiff, visibleStrength, isBalanced);
    }
  }

  function stripArabicDiacritics(value) {
    return String(value).normalize('NFC').replace(/\p{M}/gu, '');
  }

  function speakFeedback(key, phrase) {
    if (state.feedbackMode !== 'voice' || !('speechSynthesis' in window) || !('SpeechSynthesisUtterance' in window)) return;
    if (lastSpokenState === key) return;
    lastSpokenState = key;
    try {
      window.speechSynthesis.cancel();
      const utterance = new SpeechSynthesisUtterance(stripArabicDiacritics(phrase));
      utterance.lang = 'ar';
      utterance.rate = 0.92;
      utterance.pitch = 1;
      window.speechSynthesis.speak(utterance);
    } catch (_) {}
  }

  function clearMetalClassification() {
    for (const id of ['indicatorClassification', 'cameraClassification']) {
      const label = $(id);
      if (!label) continue;
      label.textContent = '';
      label.classList.add('hidden');
      label.classList.remove('metal-precious', 'metal-ferrous');
    }
  }

  function updateMetalClassification(signedDiff, isBalanced) {
    const active = !isBalanced && Number.isFinite(signedDiff) && signedDiff !== 0;
    const text = !active ? '' : signedDiff > 0 ? 'معدن ثمين' : 'معدن حديدي';
    const cameraLabel = $('cameraClassification');
    const stripLabel = $('indicatorClassification');
    for (const label of [cameraLabel, stripLabel]) {
      if (!label) continue;
      label.textContent = text;
      label.classList.toggle('metal-precious', active && signedDiff > 0);
      label.classList.toggle('metal-ferrous', active && signedDiff < 0);
      label.classList.toggle('hidden', !active);
    }
    if (cameraLabel) cameraLabel.classList.toggle('hidden', !active || state.cameraMode === 'off');
    if (stripLabel) stripLabel.classList.toggle('hidden', !active || state.cameraMode !== 'off');
  }

  function refreshMetalClassification() {
    if (state.currentFrequency === null || state.referenceFrequency === null) {
      clearMetalClassification();
      return;
    }
    const diff = state.currentFrequency - state.referenceFrequency;
    updateMetalClassification(diff, Math.abs(diff) <= state.toleranceHz);
  }

  function resetResponseVisuals() {
    clearMetalClassification();
    updateIndicator(0, true);
    update3D(0, 0, true);
  }

  function showNoSignal(analysis) {
    state.currentFrequency = null;
    setText('currentFrequency', '--');
    setText('referenceFrequency',
      state.referenceFrequency === null
        ? 'غير محدد'
        : state.referenceFrequency.toFixed(2) + ' Hz');
    setText('frequencyDifference', '--');

    if (analysis && analysis.reason === 'reacquiring') {
      setStatus('التحقق من التردد الجديد', 'balanced');
      setText('signalQualityNote', 'لم يعتمد التردد الجديد بعد');
    } else if (analysis && analysis.reason === 'multiple_tones') {
      setStatus('إشارات متعددة غير محسومة', 'error');
      setText('signalQualityNote', 'لا توجد قراءة مفردة موثوقة');
    } else if (analysis && analysis.reason === 'no_confident_tone') {
      setStatus('الإشارة غير واضحة', 'error');
      setText('signalQualityNote', 'لم يتم اعتماد قمة ترددية موثوقة');
    } else if (analysis && analysis.reason === 'signal_too_weak') {
      setStatus('الإشارة ضعيفة أو مفقودة', 'error');
      setText('signalQualityNote', 'انتظار إشارة أقوى');
    } else {
      setStatus('لا توجد إشارة صالحة', 'error');
      setText('signalQualityNote', 'لن يتم عرض قراءة قديمة');
    }

    resetResponseVisuals();
    engine.silenceTone();
    speakFeedback(state.referenceFrequency === null ? 'need-reference' : 'no-signal',
      state.referenceFrequency === null ? 'اضغط زر تعيين المرجعي' : 'لا توجد إشارة صالحة');
    updateReferenceButton();
  }

  function renderAnalysis(analysis) {
    if ((!state.isRunning && !state.opticalRunning) || !analysis) return;
    state.lastAnalysis = analysis;

    if (!analysis.hasSignal ||
        typeof analysis.frequency !== 'number' ||
        !Number.isFinite(analysis.frequency)) {
      showNoSignal(analysis);
      return;
    }

    const current = analysis.frequency;
    state.currentFrequency = current;
    setText('currentFrequency', current.toFixed(2) + ' Hz');
    setText('signalQualityNote', 'زمن نافذة القياس: ' + (analysis.windowDurationMs || 0).toFixed(0) + ' ms');

    if (state.referenceFrequency === null) {
      setText('referenceFrequency', 'غير محدد');
      setText('frequencyDifference', '--');
      setStatus('اضغط «تعيين المرجع»', 'balanced');
      speakFeedback('need-reference', 'اضغط زر تعيين المرجعي');
      resetResponseVisuals();
      engine.silenceTone();
      updateReferenceButton();
      return;
    }

    const signedDiff = current - state.referenceFrequency;
    const absoluteDiff = Math.abs(signedDiff);
    const isBalanced = absoluteDiff <= state.toleranceHz;
    const strength = updateIndicator(signedDiff, isBalanced);
    updateMetalClassification(signedDiff, isBalanced);

    setText('referenceFrequency', state.referenceFrequency.toFixed(2) + ' Hz');
    setText('frequencyDifference',
      (signedDiff >= 0 ? '+' : '') + signedDiff.toFixed(2) + ' Hz');

    if (isBalanced) {
      lastSpokenState = 'balanced';
      setStatus('داخل نطاق السماحية', 'balanced');
      engine.silenceTone();
    } else if (signedDiff > 0) {
      speakFeedback('precious', 'يوجد معدن ثمين');
      setStatus('التردد أعلى من المرجع', 'positive');
      if (state.soundEnabled) engine.playAlertTone(true, signedDiff, 250, false);
      else engine.silenceTone();
    } else {
      speakFeedback('ferrous', 'يوجد معدن حديدي');
      setStatus('التردد أقل من المرجع', 'negative');
      if (state.soundEnabled) engine.playAlertTone(true, signedDiff, 250, false);
      else engine.silenceTone();
    }

    if (!isBalanced && state.vibrationEnabled) {
      const now = performance.now();
      if (now - lastVibrationAt >= 260 && typeof navigator.vibrate === 'function') {
        lastVibrationAt = now;
        try {
          navigator.vibrate(Math.round(25 + (Math.min(100, absoluteDiff / 250 * 100) * 0.65)));
        } catch (_) {}
      }
    }

    update3D(signedDiff, strength, isBalanced);
    updateReferenceButton();
  }

  function handleAudioAnalysis(analysis) {
    const valid = analysis && analysis.hasSignal &&
      typeof analysis.frequency === 'number' && Number.isFinite(analysis.frequency);

    // Do not let a single weak/noisy analysis frame make a steady live reading
    // blink off.
    if (!valid) {
      if (invalidAnalysisSince === null) invalidAnalysisSince = performance.now();
      if (performance.now() - invalidAnalysisSince < SIGNAL_HOLD_MS) return;
    } else if (valid) {
      invalidAnalysisSince = null;
    }

    renderAnalysis(analysis);
  }

  function setReference() {
    if ((!state.isRunning && !state.opticalRunning) || state.currentFrequency === null) return;
    state.referenceFrequency = state.currentFrequency;
    renderAnalysis({
      hasSignal: true,
      frequency: state.currentFrequency,
      reason: 'ok',
      rms: state.lastAnalysis ? state.lastAnalysis.rms : 0,
      windowDurationMs: state.lastAnalysis ? state.lastAnalysis.windowDurationMs : 0
    });
  }

  function updateSourceDetails() {
    if (engine.sampleRate > 0) {
      const windowMs = (engine.windowSize / engine.sampleRate) * 1000;
      const minHz = Number(engine.effectiveMinHz || 0);
      const maxHz = Number(engine.effectiveMaxHz || 0);
      const resolution = engine.sampleRate / engine.windowSize;
      setText('sampleRateInfo',
        'SR: ' + engine.sampleRate + ' Hz · نافذة: ' + windowMs.toFixed(0) +
        ' ms · دقة الخانات: ' + resolution.toFixed(3) + ' Hz · النطاق الفعلي: ' +
        minHz.toFixed(2) + '–' + maxHz.toFixed(0) + ' Hz');
    }

    if (engine.mediaStream) {
      const track = engine.mediaStream.getAudioTracks()[0];
      if (track && track.label) {
        setText('audioInputStatus', 'مدخل الصوت المستخدم: ' + track.label);
      } else {
        setText('audioInputStatus', 'تم تشغيل مدخل الصوت');
      }
    }
  }

  async function acquireWakeLock() {
    if (!('wakeLock' in navigator) || wakeLock) return;
    try {
      wakeLock = await navigator.wakeLock.request('screen');
      wakeLock.addEventListener('release', () => { wakeLock = null; });
    } catch (_) {}
  }

  async function releaseWakeLock() {
    if (!wakeLock) return;
    try { await wakeLock.release(); } catch (_) {}
    wakeLock = null;
  }

  async function startAnalysis() {
    if (state.isRunning) return;
    if (state.opticalRunning) {
      window.dispatchEvent(new CustomEvent('optical-stop-request'));
      state.opticalRunning = false;
    }
    setStatus('طلب إذن مدخل الصوت...', 'balanced');
    setText('signalQualityNote', 'جاري تهيئة محرك التحليل');

    engine.setBluetoothConfig({
      enabled: state.bluetooth.enabled,
      preventInternalMicFallback: state.bluetooth.preventInternalMicFallback,
      externalSpeakerDiffAlert: state.bluetooth.externalSpeakerAlert
    });
    engine.setBandConfig(state.band);

    state.isRunning = true;
    lastSpokenState = null;
    invalidAnalysisSince = null;
    state.currentFrequency = null;
    state.lastAnalysis = null;
    resetResponseVisuals();
    updateReferenceButton();
    $('toggleMeasureBtn').textContent = 'إيقاف التحليل';
    $('toggleMeasureBtn').classList.add('is-running');
    await acquireWakeLock();

    engine.onBluetoothStatus = (connected, message) => {
      if (state.bluetooth.enabled) setText('bluetoothStatus', connected ? 'البلوتوث متصل' : 'البلوتوث غير متصل');
    };

    await engine.start(
      handleAudioAnalysis,
      (message) => {
        if (state.bluetooth.enabled) setText('bluetoothStatus', 'البلوتوث غير متصل');
        stopAnalysis();
        setStatus('تعذر تشغيل مدخل الصوت', 'error');
        setText('signalQualityNote', message || 'تحقق من صلاحيات الميكروفون ومدخل الصوت');
        setText('audioInputStatus', message || 'فشل الوصول إلى مدخل الصوت');
      },
      {
        bluetooth: {
          enabled: state.bluetooth.enabled,
          preventInternalMicFallback: state.bluetooth.preventInternalMicFallback,
          externalSpeakerDiffAlert: state.bluetooth.externalSpeakerAlert
        },
        deviceId: state.selectedInputId
      }
    );

    if (!engine.isRunning) return;
    recordStatEvent('measure_start', {
      cameraMode: state.cameraMode,
      bluetoothEnabled: state.bluetooth.enabled
    });
    if (state.bluetooth.enabled) {
      const inputTrack = engine.mediaStream && engine.mediaStream.getAudioTracks()[0];
      const inputLabel = inputTrack && inputTrack.label ? ' — ' + inputTrack.label : '';
      setText('bluetoothStatus', inputTrack && inputTrack.readyState === 'live'
        ? 'البلوتوث متصل' + inputLabel
        : 'البلوتوث غير متصل');
    }
    setStatus('جاري تحليل الإشارة', 'balanced');
    setText('signalQualityNote', 'بانتظار التقاط إشارة صالحة');
    await refreshAudioInputs();
    updateSourceDetails();
  }

  function stopAnalysis() {
    state.isRunning = false;
    lastSpokenState = null;
    if ('speechSynthesis' in window) window.speechSynthesis.cancel();
    invalidAnalysisSince = null;
    state.currentFrequency = null;
    state.lastAnalysis = null;
    engine.stop();
    engine.silenceTone();
    setText('currentFrequency', '--');
    setText('frequencyDifference', '--');
    setText('referenceFrequency',
      state.referenceFrequency === null
        ? 'غير محدد'
        : state.referenceFrequency.toFixed(2) + ' Hz');
    setText('signalQualityNote', 'التحليل متوقف');
    setStatus('التحليل متوقف', '');
    resetResponseVisuals();
    if ($('toggleMeasureBtn')) {
      $('toggleMeasureBtn').textContent = 'بدء التحليل';
      $('toggleMeasureBtn').classList.remove('is-running');
    }
    updateReferenceButton();
    releaseWakeLock();
  }

  async function restartAnalysis() {
    if (!state.isRunning) return;
    stopAnalysis();
    await startAnalysis();
  }

  async function refreshAudioInputs() {
    const select = $('audioInputSelect');
    if (!select || !navigator.mediaDevices ||
        typeof navigator.mediaDevices.enumerateDevices !== 'function') {
      setText('audioInputStatus', 'المتصفح لا يتيح تعداد مداخل الصوت');
      return;
    }

    const previous = state.selectedInputId || select.value;
    try {
      const devices = await navigator.mediaDevices.enumerateDevices();
      const inputs = devices.filter((device) => device.kind === 'audioinput');
      select.replaceChildren();

      const defaultOption = document.createElement('option');
      defaultOption.value = '';
      defaultOption.textContent = 'المدخل الافتراضي';
      select.appendChild(defaultOption);

      inputs.forEach((device, index) => {
        const option = document.createElement('option');
        option.value = device.deviceId;
        option.textContent = device.label || ('مدخل صوت ' + (index + 1));
        select.appendChild(option);
      });

      if (previous && inputs.some((device) => device.deviceId === previous)) {
        select.value = previous;
        state.selectedInputId = previous;
      } else {
        select.value = '';
        state.selectedInputId = '';
      }

      setText('audioInputStatus',
        inputs.length
          ? 'تم العثور على ' + inputs.length + ' مدخل صوت. ظهور المدخل لا يثبت وحده وصول إشارة الكاشف.'
          : 'لم يظهر أي مدخل صوت؛ امنح إذن الميكروفون ثم حدّث القائمة.');
    } catch (_) {
      setText('audioInputStatus', 'تعذر تعداد مداخل الصوت في المتصفح');
    }
  }

  async function startCamera() {
    if (cameraStream || cameraStartPromise || state.cameraMode === 'off') return cameraStartPromise;
    if (!navigator.mediaDevices ||
        typeof navigator.mediaDevices.getUserMedia !== 'function') {
      setCameraError('هذا المتصفح لا يتيح الوصول إلى الكاميرا.');
      return;
    }

    setCameraError('');
    setText('cameraMessage', 'جاري فتح الكاميرا...');
    cameraStartPromise = (async () => {
      try {
        const requestedStream = await navigator.mediaDevices.getUserMedia({
          video: {
            facingMode: { ideal: 'environment' },
            width: { ideal: 1280 },
            height: { ideal: 720 }
          },
          audio: false
        });
        if (state.cameraMode === 'off') {
          requestedStream.getTracks().forEach((track) => track.stop());
          return;
        }
        cameraStream = requestedStream;
        const video = $('cameraVideo');
        video.srcObject = cameraStream;
        await video.play().catch(() => {});
        setText('cameraMessage', 'الكاميرا تعمل');
      } catch (error) {
        const name = error && error.name ? error.name : '';
        setCameraError(name === 'NotAllowedError'
          ? 'لم يتم منح إذن الكاميرا. التحليل الصوتي لا يتأثر.'
          : 'تعذر تشغيل الكاميرا. التحليل الصوتي لا يتأثر.');
        setText('cameraMessage', 'عرض الكاميرا غير متاح');
      } finally {
        cameraStartPromise = null;
      }
    })();
    return cameraStartPromise;
  }

  function setCameraError(message) {
    const error = $('cameraError');
    if (!error) return;
    error.textContent = message || '';
    error.classList.toggle('hidden', !message);
  }

  function stopCamera() {
    if (cameraStream) {
      cameraStream.getTracks().forEach((track) => track.stop());
      cameraStream = null;
    }
    const video = $('cameraVideo');
    if (video) video.srcObject = null;
    setText('cameraMessage', 'الكاميرا متوقفة');
  }

  function destroy3D() {
    if (renderer3D) {
      renderer3D.destroy();
      renderer3D = null;
    }
  }

  function init3D() {
    if (renderer3D || state.cameraMode !== '3d') return;
    try {
      if (!window.Detector3D || typeof window.Detector3D.create !== 'function') {
        throw new Error('3D renderer unavailable');
      }
      renderer3D = window.Detector3D.create($('detector3dCanvas'));
      if (state.currentFrequency !== null && state.referenceFrequency !== null) {
        const diff = state.currentFrequency - state.referenceFrequency;
        const balanced = Math.abs(diff) <= state.toleranceHz;
        const strength = clamp((Math.abs(diff) * (state.sensitivityHz / 250) / 50) * 100, 0, 100);
        renderer3D.setResponse(diff, balanced || state.sensitivityHz <= 0 ? 0 : strength, balanced);
      } else {
        renderer3D.setResponse(0, 0, true);
      }
    } catch (_) {
      setCameraError('تعذر تشغيل المجسم ثلاثي الأبعاد على هذا الجهاز. يستمر تحليل التردد.');
    }
  }

  async function setCameraMode(mode) {
    if (!['off', 'camera', '3d'].includes(mode)) return;
    if (mode !== 'off' && state.opticalRunning) window.dispatchEvent(new CustomEvent('optical-stop-request'));
    state.cameraMode = mode;
    saveSettings();

    const stage = $('cameraStage');
    stage.classList.remove('mode-off', 'mode-camera', 'mode-3d');
    stage.classList.add(mode === 'off' ? 'mode-off' : mode === 'camera' ? 'mode-camera' : 'mode-3d');

    $('cameraVideo').classList.toggle('hidden', mode === 'off');
    $('detector3dCanvas').classList.toggle('hidden', mode !== '3d');
    refreshMetalClassification();
    updateCameraModeButtons();

    if (mode === 'off') {
      stopCamera();
      destroy3D();
      setCameraError('');
      return;
    }

    await startCamera();
    if (mode === '3d') init3D();
    else destroy3D();
  }

  function recordStatEvent(type, meta = {}) {
    try {
      const pending = JSON.parse(localStorage.getItem(PENDING_STATS_KEY) || '[]');
      const seen = JSON.parse(localStorage.getItem(SEEN_EVENTS_KEY) || '[]');
      const eventId = type + '_' + Date.now() + '_' + Math.random().toString(36).slice(2, 9);
      if (seen.includes(eventId)) return;
      seen.push(eventId);
      localStorage.setItem(SEEN_EVENTS_KEY, JSON.stringify(seen.slice(-250)));
      pending.push({ id: eventId, type, meta, ts: Date.now() });
      localStorage.setItem(PENDING_STATS_KEY, JSON.stringify(pending.slice(-200)));
      if (navigator.onLine) flushPendingStats();
    } catch (_) {}
  }

  async function flushPendingStats() {
    try {
      const pending = JSON.parse(localStorage.getItem(PENDING_STATS_KEY) || '[]');
      if (!pending.length) return;
      const response = await fetch('/api/stats', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ events: pending })
      });
      if (response.ok) localStorage.removeItem(PENDING_STATS_KEY);
    } catch (_) {}
  }

  function safeHttpUrl(value) {
    try {
      const url = new URL(String(value || ''), window.location.href);
      return url.protocol === 'https:' || url.protocol === 'http:' ? url.href : '';
    } catch (_) {
      return '';
    }
  }

  function safeHttpsUrl(value) {
    try {
      const url = new URL(String(value || ''), window.location.href);
      return url.protocol === 'https:' ? url.href : '';
    } catch (_) {
      return '';
    }
  }

  async function loadAnnouncement() {
    const banner = $('announcementBanner');
    const content = $('announcementContent');
    if (!banner || !content || !navigator.onLine) return;
    try {
      const response = await fetch('/api/announcement', { cache: 'no-store' });
      if (!response.ok) return;
      const data = await response.json();
      if (!data || !(data.enabled ?? data.active)) {
        banner.classList.add('hidden');
        return;
      }

      const id = String(data.id || '');
      const dismissed = localStorage.getItem(DISMISSED_MESSAGE_KEY);
      if (id && dismissed === id) {
        banner.classList.add('hidden');
        return;
      }

      content.replaceChildren();
      if (data.text) {
        const paragraph = document.createElement('p');
        paragraph.textContent = String(data.text);
        content.appendChild(paragraph);
      }
      const messageUrl = safeHttpUrl(data.url);
      const imageUrl = safeHttpsUrl(data.imageUrl);
      if (imageUrl) {
        const image = document.createElement('img');
        image.src = imageUrl;
        image.alt = 'صورة من إدارة التطبيق';
        image.loading = 'lazy';
        if (messageUrl) {
          const imageLink = document.createElement('a');
          imageLink.href = messageUrl;
          imageLink.target = '_blank';
          imageLink.rel = 'noopener noreferrer';
          imageLink.appendChild(image);
          content.appendChild(imageLink);
        } else {
          content.appendChild(image);
        }
      }
      if (messageUrl) {
        const link = document.createElement('a');
        link.href = messageUrl;
        link.target = '_blank';
        link.rel = 'noopener noreferrer';
        link.textContent = 'فتح الرابط';
        content.appendChild(link);
      }
      if (!content.childNodes.length) {
        banner.classList.add('hidden');
        return;
      }

      banner.dataset.messageId = id;
      banner.classList.remove('hidden');
    } catch (_) {
      // Announcement delivery is optional; it must not block measurement.
    }
  }

  function registerPwa() {
    if (!('serviceWorker' in navigator)) return;
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  }

  function bindEvents() {
    window.addEventListener('optical-mode-request', () => {
      if (state.cameraMode !== 'off') setCameraMode('off');
    });
    window.addEventListener('optical-mode-start', () => {
      if (state.isRunning) stopAnalysis();
      state.opticalRunning = true;
      setStatus('تحليل الكاميرا البصرية يعمل', 'balanced');
      setText('signalQualityNote', 'بانتظار قراءة بصرية موثوقة');
      updateReferenceButton();
    });
    window.addEventListener('optical-mode-stop', () => {
      state.opticalRunning = false;
      state.currentFrequency = null;
      setText('currentFrequency', '--');
      setText('frequencyDifference', '--');
      setText('signalQualityNote', 'التحليل البصري متوقف');
      setStatus('التحليل البصري متوقف', '');
      resetResponseVisuals();
      updateReferenceButton();
    });
    window.addEventListener('optical-signal', (event) => {
      const frame = event.detail || {};
      if (!state.opticalRunning) return;
      if (Number.isFinite(frame.normalizedValue) && frame.confidence >= 0.62) {
        renderAnalysis({
          hasSignal: true,
          frequency: frame.normalizedValue,
          reason: 'ok',
          rms: 0,
          windowDurationMs: 0
        });
        const confidence = Math.round(frame.confidence * 100);
        setText('signalQualityNote', 'قراءة بصرية · ثقة ' + confidence + '% · ' + (frame.mode || ''));
      } else {
        renderAnalysis({ hasSignal: false, reason: 'no_confident_tone' });
        setText('signalQualityNote', frame.message || 'لا توجد قراءة بصرية موثوقة؛ تحقق من الإضاءة والمنطقة المحددة.');
      }
    });
    $('cameraOffBtn').addEventListener('click', () => setCameraMode('off'));
    $('cameraBtn').addEventListener('click', () => setCameraMode('camera'));
    $('camera3dBtn').addEventListener('click', () => setCameraMode('3d'));

    $('toggleMeasureBtn').addEventListener('click', () => {
      if (state.isRunning) stopAnalysis();
      else startAnalysis();
    });

    $('setReferenceBtn').addEventListener('click', setReference);

    $('toleranceSlider').addEventListener('input', (event) => {
      state.toleranceHz = clamp(Number(event.target.value) || 0, 0, 250);
      setText('toleranceValue', state.toleranceHz.toFixed(2) + ' Hz');
      saveSettings();
      if (state.lastAnalysis) renderAnalysis(state.lastAnalysis);
    });

    $('sensitivitySlider').addEventListener('input', (event) => {
      state.sensitivityHz = clamp(Number(event.target.value) || 0, 0, 250);
      setText('sensitivityValue', Math.round(state.sensitivityHz) + ' Hz');
      saveSettings();
      if (state.lastAnalysis) renderAnalysis(state.lastAnalysis);
      else resetResponseVisuals();
    });

    $('feedbackMode').addEventListener('change', (event) => {
      state.feedbackMode = event.target.value === 'voice' ? 'voice' : 'normal';
      lastSpokenState = null;
      if (state.feedbackMode === 'normal' && 'speechSynthesis' in window) {
        window.speechSynthesis.cancel();
      } else if (state.lastAnalysis) {
        renderAnalysis(state.lastAnalysis);
      }
      saveSettings();
    });

    $('soundEnabled').addEventListener('change', (event) => {
      state.soundEnabled = Boolean(event.target.checked);
      if (!state.soundEnabled) engine.silenceTone();
      saveSettings();
    });
    $('vibrationEnabled').addEventListener('change', (event) => {
      state.vibrationEnabled = Boolean(event.target.checked);
      saveSettings();
    });

    $('applyBand').addEventListener('click', () => {
      const minHz = Number($('bandMinHz').value);
      const maxHz = Number($('bandMaxHz').value);
      if (!Number.isFinite(minHz) || !Number.isFinite(maxHz) ||
          minHz < 0.1 || maxHz > 24000 || minHz >= maxHz) {
        setText('audioInputStatus', 'النطاق غير صالح. يجب أن يكون الحد الأدنى أقل من الحد الأعلى.');
        return;
      }
      state.band = {
        enabled: Boolean($('bandEnabled').checked),
        minHz,
        maxHz
      };
      engine.setBandConfig(state.band);
      state.currentFrequency = null;
      state.lastAnalysis = null;
      setText('currentFrequency', '--');
      setText('frequencyDifference', '--');
      setStatus('تم تطبيق النطاق؛ انتظر تجميع عينة جديدة', 'balanced');
      setText('audioInputStatus', 'تم تطبيق نطاق ' + minHz + '–' + maxHz + ' Hz');
      resetResponseVisuals();
      saveSettings();
    });

    $('bluetoothEnabled').addEventListener('change', async (event) => {
      state.bluetooth.enabled = Boolean(event.target.checked);
      saveSettings();
      setText('bluetoothStatus', state.bluetooth.enabled
        ? (state.isRunning
            ? 'جاري التحقق من مدخل سماعة البلوتوث...'
            : 'فعّل التحليل للتحقق من مدخل سماعة البلوتوث؛ مايك الهاتف لن يُستخدم')
        : 'Bluetooth غير مفعّل');
      if (!state.bluetooth.enabled) setText('bluetoothStatus', 'Bluetooth غير مفعّل');
      if (state.isRunning) await restartAnalysis();
    });

    $('externalSpeakerAlert').addEventListener('change', (event) => {
      state.bluetooth.externalSpeakerAlert = Boolean(event.target.checked);
      engine.setBluetoothConfig({
        enabled: state.bluetooth.enabled,
        preventInternalMicFallback: true,
        externalSpeakerDiffAlert: state.bluetooth.externalSpeakerAlert
      });
      saveSettings();
    });

    $('refreshAudioInputs').addEventListener('click', refreshAudioInputs);
    $('audioInputSelect').addEventListener('change', async (event) => {
      state.selectedInputId = event.target.value || '';
      saveSettings();
      if (state.bluetooth.enabled && !state.isRunning) {
        const selectedOption = event.target.selectedOptions && event.target.selectedOptions[0];
        const label = String(selectedOption && selectedOption.textContent || '').toLowerCase();
        const looksBluetooth = [
          'bluetooth', 'hands-free', 'hands free', 'headset',
          'airpods', 'buds', 'hfp', 'hsp'
        ].some((key) => label.includes(key));
        setText('bluetoothStatus', state.selectedInputId && looksBluetooth
          ? 'تم اختيار مدخل السماعة؛ اضغط بدء التحليل للتحقق من الاتصال'
          : 'لم يتم تأكيد اختيار مدخل بلوتوث؛ مايك الهاتف لن يُستخدم');
      }
      if (state.isRunning) await restartAnalysis();
    });

    $('announcementClose').addEventListener('click', () => {
      const banner = $('announcementBanner');
      const id = banner && banner.dataset.messageId;
      if (id) localStorage.setItem(DISMISSED_MESSAGE_KEY, id);
      if (banner) banner.classList.add('hidden');
    });

    window.addEventListener('online', () => {
      flushPendingStats();
      loadAnnouncement();
    });
    window.addEventListener('appinstalled', () => recordStatEvent('app_installed'));
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible' && navigator.onLine) {
        loadAnnouncement();
        flushPendingStats();
      }
    });
  }

  async function init() {
    loadSettings();
    syncSettingsUI();

    engine.setBandConfig(state.band);
    engine.setBluetoothConfig({
      enabled: state.bluetooth.enabled,
      preventInternalMicFallback: true,
      externalSpeakerDiffAlert: state.bluetooth.externalSpeakerAlert
    });

    bindEvents();
    await setCameraMode(state.cameraMode);
    await refreshAudioInputs();

    setText('referenceFrequency', 'غير محدد');
    setText('currentFrequency', '--');
    setText('frequencyDifference', '--');
    setStatus('التحليل متوقف', '');
    setText('signalQualityNote', 'اضغط بدء التحليل لاستقبال إشارة الجهاز الخارجي');
    updateReferenceButton();

    recordStatEvent('app_open');
    registerPwa();
    loadAnnouncement();
    flushPendingStats();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init, { once: true });
  } else {
    init();
  }
})();
