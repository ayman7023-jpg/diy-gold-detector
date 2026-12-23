/*
 * AudioFrequencyEngine
 * Single-source frequency estimator for external detector audio.
 * Uses an adaptive Hann-windowed radix-2 FFT with peak interpolation,
 * signal-quality checks, ambiguity rejection, and jump reacquisition.
 */
class AudioFrequencyEngine {
  constructor() {
    this.audioCtx = null;
    this.mediaStream = null;
    this.sourceNode = null;
    this.processorNode = null;
    this.silentGain = null;
    this.beepOsc = null;
    this.beepGain = null;
    this.alertAudioEl = null;
    this.alertStreamDest = null;

    this.isRunning = false;
    this.sampleRate = 48000;
    this.nyquist = 24000;

    this.maxWindowSize = 262144;
    this.minWindowSize = 8192;
    this.windowSize = this.minWindowSize;
    this.hopSize = this.windowSize >> 2;
    this.processorBufferSize = 4096;
    this.dspWorker = null;
    this.dspWorkerReady = false;

    this.ringBuffer = new Float32Array(this.windowSize);
    this.analysisBuffer = new Float32Array(this.windowSize);
    this.windowFunction = new Float32Array(this.windowSize);
    this.fftReal = new Float64Array(this.windowSize);
    this.fftImag = new Float64Array(this.windowSize);
    this.spectrum = new Float32Array((this.windowSize >> 1) + 1);

    this.writeIndex = 0;
    this.samplesWritten = 0;
    this.samplesSinceLastHop = 0;
    this.minSignalRms = 0.0005;

    this.bandConfig = {
      enabled: false,
      minHz: 20,
      maxHz: 22000,
      minCycles: 3
    };
    this.effectiveMinHz = 20;
    this.effectiveMaxHz = 22000;

    this.trackedFreq = null;
    this.jumpCandidate = null;
    this.jumpCandidateCount = 0;
    this.jumpConfirmFrames = 2;
    this.invalidWindows = 0;

    this.environmentEnabled = false;
    this.environmentBinSamples = Math.max(80, Math.round(this.sampleRate * 0.005));
    this.environmentSampleCount = 0;
    this.environmentBinCount = 0;
    this.environmentBinSquares = 0;
    this.environmentFloor = 0.00015;
    this.environmentGateOpen = false;
    this.environmentPrev2 = null;
    this.environmentPrev = null;
    this.environmentPrevTime = 0;
    this.environmentPulseTimes = [];
    this.environmentLastPulseTime = -Infinity;

    this.onAnalysis = null;
    this.onError = null;

    this.btConfig = {
      enabled: false,
      receiveOnly: true,
      preventOutputToBt: true,
      preventInternalMicFallback: true,
      externalSpeakerDiffAlert: true
    };

    this._routingInFlight = false;
    this._lastRouteTime = 0;

    this._configureBuffers();
  }

  _createDspWorker() {
    if (typeof Worker !== 'function') return false;
    try {
      this.dspWorker = new Worker(new URL('./frequency-worker.js', window.location.href));
      this.dspWorker.onmessage = (event) => {
        const message = event.data || {};
        if (message.type === 'ready') {
          this.dspWorkerReady = true;
          return;
        }
        if (message.type !== 'analysis') return;
        const result = message.result;
        if (!result) return;
        this.trackedFreq = result.hasSignal ? result.frequency : null;
        if (typeof this.onAnalysis === 'function') this.onAnalysis(result);
      };
      this.dspWorker.onerror = () => {
        if (typeof this.onError === 'function') {
          this.onError('تعطل عامل تحليل التردد في الخلفية.');
        }
      };
      this.dspWorker.postMessage({
        type: 'init',
        sampleRate: this.sampleRate,
        bandConfig: this.bandConfig,
        environmentEnabled: this.environmentEnabled
      });
      return true;
    } catch (_) {
      this.dspWorker = null;
      this.dspWorkerReady = false;
      return false;
    }
  }

  static nextPowerOfTwo(value) {
    let n = 1;
    while (n < value) n *= 2;
    return n;
  }

  _configureBuffers() {
    const fs = Math.max(8000, Number(this.sampleRate) || 48000);
    const requestedMin = this.bandConfig.enabled
      ? Math.max(0.1, Number(this.bandConfig.minHz) || 1)
      : 20;
    const requestedMax = this.bandConfig.enabled
      ? Math.max(requestedMin + 0.1, Number(this.bandConfig.maxHz) || 22000)
      : 22000;
    const minCycles = Math.max(2, Math.min(6, Number(this.bandConfig.minCycles) || 3));

    // Nyquist-edge measurements are deliberately excluded; analog input paths roll off
    // before the theoretical Nyquist limit on many phones.
    this.effectiveMaxHz = Math.min(requestedMax, fs * 0.47);
    const floorHz = (fs * minCycles) / this.maxWindowSize;
    this.effectiveMinHz = Math.max(requestedMin, floorHz);

    const neededForCycles = (fs * minCycles) / this.effectiveMinHz;
    const nextSize = AudioFrequencyEngine.nextPowerOfTwo(
      Math.max(this.minWindowSize, Math.min(this.maxWindowSize, neededForCycles))
    );

    if (nextSize !== this.windowSize) {
      this.windowSize = nextSize;
      this.hopSize = Math.max(1024, this.windowSize >> 2);
      this.ringBuffer = new Float32Array(this.windowSize);
      this.analysisBuffer = new Float32Array(this.windowSize);
      this.windowFunction = new Float32Array(this.windowSize);
      this.fftReal = new Float64Array(this.windowSize);
      this.fftImag = new Float64Array(this.windowSize);
      this.spectrum = new Float32Array((this.windowSize >> 1) + 1);
    }

    for (let i = 0; i < this.windowSize; i++) {
      this.windowFunction[i] = 0.5 * (
        1 - Math.cos((2 * Math.PI * i) / (this.windowSize - 1))
      );
    }

    this.resetBufferState();
  }

  resetBufferState() {
    this.ringBuffer.fill(0);
    this.analysisBuffer.fill(0);
    this.writeIndex = 0;
    this.samplesWritten = 0;
    this.samplesSinceLastHop = 0;
    this.trackedFreq = null;
    this.jumpCandidate = null;
    this.jumpCandidateCount = 0;
    this.invalidWindows = 0;
    this._resetEnvironmentTracker();
  }

  _resetEnvironmentTracker() {
    this.environmentBinSamples = Math.max(80, Math.round(this.sampleRate * 0.005));
    this.environmentSampleCount = 0;
    this.environmentBinCount = 0;
    this.environmentBinSquares = 0;
    this.environmentFloor = 0.00015;
    this.environmentGateOpen = false;
    this.environmentPrev2 = null;
    this.environmentPrev = null;
    this.environmentPrevTime = 0;
    this.environmentPulseTimes = [];
    this.environmentLastPulseTime = -Infinity;
  }

  setEnvironmentEnabled(enabled) {
    this.environmentEnabled = Boolean(enabled);
    this._resetEnvironmentTracker();
    if (this.dspWorker) {
      this.dspWorker.postMessage({ type: 'set-environment', enabled: this.environmentEnabled });
    }
  }

  _processEnvironmentSamples(chunk) {
    if (!this.environmentEnabled || !chunk) return;
    const binSize = this.environmentBinSamples;
    for (let i = 0; i < chunk.length; i++) {
      const sample = chunk[i];
      this.environmentBinSquares += sample * sample;
      this.environmentBinCount++;
      this.environmentSampleCount++;
      if (this.environmentBinCount < binSize) continue;

      const envelope = Math.sqrt(this.environmentBinSquares / this.environmentBinCount);
      const timeMs = (this.environmentSampleCount / this.sampleRate) * 1000;

      // Adaptive Schmitt trigger: a low absolute floor admits quiet detector
      // audio, while the tracked ambient floor prevents room noise from opening
      // the gate. Separate open/close levels avoid repeated edges near threshold.
      const openThreshold = Math.max(0.00012, this.environmentFloor * 1.85);
      const closeThreshold = Math.max(0.00007, this.environmentFloor * 1.30);
      const pulseStarted = !this.environmentGateOpen && envelope >= openThreshold;
      if (pulseStarted) {
        this.environmentGateOpen = true;
        const gap = timeMs - this.environmentLastPulseTime;
        if (this.environmentLastPulseTime === -Infinity || (gap >= 25 && gap <= 3000)) {
          this.environmentPulseTimes.push(timeMs);
          if (this.environmentPulseTimes.length > 9) this.environmentPulseTimes.shift();
          this.environmentLastPulseTime = timeMs;
        }
      } else if (this.environmentGateOpen && envelope <= closeThreshold) {
        this.environmentGateOpen = false;
      }

      // Follow quiet background changes, but do not let brief pulse peaks lift
      // the noise floor and mask the next weak pulse.
      const floorAlpha = envelope > this.environmentFloor ? 0.003 : 0.035;
      this.environmentFloor += (envelope - this.environmentFloor) * floorAlpha;
      this.environmentFloor = Math.max(0.00004, Math.min(0.02, this.environmentFloor));

      this.environmentPrev2 = this.environmentPrev;
      this.environmentPrev = envelope;
      this.environmentPrevTime = timeMs;
      this.environmentBinCount = 0;
      this.environmentBinSquares = 0;
    }
  }

  getEnvironmentAssessment() {
    if (!this.environmentEnabled) return { enabled: false, matched: true, trend: 'off', confidence: 1 };
    const times = this.environmentPulseTimes;
    const intervals = [];
    for (let i = 1; i < times.length; i++) intervals.push(times[i] - times[i - 1]);
    if (intervals.length < 3) {
      return { enabled: true, matched: false, trend: 'searching', pulseCount: times.length, intervalCount: intervals.length, confidence: 0 };
    }

    const mean = intervals.reduce((sum, value) => sum + value, 0) / intervals.length;
    const nowMs = (this.environmentSampleCount / this.sampleRate) * 1000;
    const lastPulseAge = nowMs - times[times.length - 1];
    if (lastPulseAge > Math.max(250, mean * 1.8)) {
      return { enabled: true, matched: false, trend: 'stale', pulseCount: times.length, intervalCount: intervals.length, confidence: 0 };
    }
    const variance = intervals.reduce((sum, value) => sum + Math.pow(value - mean, 2), 0) / intervals.length;
    const cv = Math.sqrt(variance) / Math.max(1, mean);
    let rising = 0, falling = 0;
    for (let i = 1; i < intervals.length; i++) {
      const delta = intervals[i] - intervals[i - 1];
      if (delta > mean * 0.015) rising++;
      else if (delta < -mean * 0.015) falling++;
    }
    const comparisons = Math.max(1, intervals.length - 1);
    const netChange = intervals[intervals.length - 1] - intervals[0];
    let trend = 'stable';
    if (netChange > mean * 0.08 && rising / comparisons >= 0.67) trend = 'increasing';
    else if (netChange < -mean * 0.08 && falling / comparisons >= 0.67) trend = 'decreasing';
    const trendConsistent = trend === 'stable' ? cv <= 0.30 : cv <= 0.45;
    const matched = trendConsistent && mean >= 25 && mean <= 3000;
    const confidence = Math.max(0, Math.min(1, (1 - cv / (trend === 'stable' ? 0.38 : 0.55))));
    return { enabled: true, matched, trend: matched ? trend : 'irregular', pulseCount: times.length, intervalCount: intervals.length, meanIntervalMs: mean, cv, confidence };
  }

  setBandConfig(config) {
    const cfg = config || {};
    this.bandConfig = {
      enabled: Boolean(cfg.enabled),
      minHz: Number.isFinite(Number(cfg.minHz)) ? Number(cfg.minHz) : 20,
      maxHz: Number.isFinite(Number(cfg.maxHz)) ? Number(cfg.maxHz) : 22000,
      minCycles: Number.isFinite(Number(cfg.minCycles)) ? Number(cfg.minCycles) : 3
    };
    this._configureBuffers();
    if (this.dspWorker) {
      this.dspWorker.postMessage({ type: 'set-band', config: this.bandConfig });
    }
  }

  setBluetoothConfig(config) {
    const cfg = config || {};
    this.btConfig = {
      enabled: Boolean(cfg.enabled),
      receiveOnly: true,
      preventOutputToBt: true,
      preventInternalMicFallback:
        typeof cfg.preventInternalMicFallback === 'boolean'
          ? cfg.preventInternalMicFallback
          : true,
      externalSpeakerDiffAlert:
        typeof cfg.externalSpeakerDiffAlert === 'boolean'
          ? cfg.externalSpeakerDiffAlert
          : true
    };
  }

  resetTracker() {
    this.trackedFreq = null;
    this.jumpCandidate = null;
    this.jumpCandidateCount = 0;
    this.invalidWindows = 0;
    if (this.dspWorker) this.dspWorker.postMessage({ type: 'reset' });
  }

  async resolveBluetoothAudioInput() {
    if (!navigator.mediaDevices ||
        typeof navigator.mediaDevices.enumerateDevices !== 'function') {
      return {
        ok: false,
        error: 'المتصفح لا يستطيع التحقق من مداخل الصوت؛ لم يتم تأكيد مدخل البلوتوث.'
      };
    }

    try {
      const devices = await navigator.mediaDevices.enumerateDevices();
      const inputs = devices.filter((d) => d.kind === 'audioinput');
      const btInput = inputs.find((d) => {
        const label = (d.label || '').toLowerCase();
        return [
          'bluetooth', 'hands-free', 'headset', 'airpods',
          'buds', 'hfp', 'headset microphone'
        ].some((key) => label.includes(key));
      });

      if (btInput) return { ok: true, deviceId: btInput.deviceId || null, label: btInput.label || '' };

      if (this.btConfig.preventInternalMicFallback) {
        return {
          ok: false,
          error: 'لم يظهر مدخل صوت بلوتوث في المتصفح؛ تم منع استخدام الميكروفون الداخلي بديلاً عنه.'
        };
      }

      return { ok: true, deviceId: null, label: '' };
    } catch (_) {
      return {
        ok: false,
        error: 'تعذر فحص مداخل الصوت؛ لم يتم تأكيد اتصال البلوتوث.'
      };
    }
  }

  async routeAlertOutputToExternalSpeaker(force = false) {
    if (!this.btConfig.enabled || !this.btConfig.externalSpeakerDiffAlert) return;
    if (!this.audioCtx || typeof this.audioCtx.createMediaStreamDestination !== 'function') return;
    if (typeof Audio === 'undefined' || this._routingInFlight) return;

    const now = performance.now();
    if (!force && now - this._lastRouteTime < 5000) return;

    this._routingInFlight = true;
    this._lastRouteTime = now;
    try {
      if (!this.alertStreamDest) {
        this.alertStreamDest = this.audioCtx.createMediaStreamDestination();
      }
      if (this.beepGain && this.alertStreamDest) {
        try { this.beepGain.connect(this.alertStreamDest); } catch (_) {}
      }
      if (!this.alertAudioEl) {
        this.alertAudioEl = new Audio();
        this.alertAudioEl.autoplay = true;
        this.alertAudioEl.playsInline = true;
      }
      if (this.alertAudioEl.srcObject !== this.alertStreamDest.stream) {
        this.alertAudioEl.srcObject = this.alertStreamDest.stream;
      }
      await this.alertAudioEl.play().catch(() => {});
    } catch (_) {
      // Output routing is optional and must not interrupt input analysis.
    } finally {
      this._routingInFlight = false;
    }
  }

  async start(onAnalysis, onError, options = {}) {
    if (this.isRunning) return;
    this.onAnalysis = onAnalysis;
    this.onError = onError;

    if (options && options.bluetooth) this.setBluetoothConfig(options.bluetooth);

    try {
      const AudioContextClass = window.AudioContext || window.webkitAudioContext;
      if (!navigator.mediaDevices ||
          typeof navigator.mediaDevices.getUserMedia !== 'function' ||
          !AudioContextClass) {
        throw new Error('المتصفح أو الجهاز لا يدعم الوصول إلى مدخل الصوت.');
      }

      let selectedInputId = options && options.deviceId
        ? String(options.deviceId)
        : null;
      if (this.btConfig.enabled) {
        const btCheck = await this.resolveBluetoothAudioInput();
        if (!btCheck.ok) throw new Error(btCheck.error);
        selectedInputId = btCheck.deviceId;
      }

      const audioConstraints = {
        audio: {
          channelCount: { ideal: 1 },
          echoCancellation: { ideal: false },
          noiseSuppression: { ideal: false },
          autoGainControl: { ideal: false },
          sampleRate: { ideal: 48000 },
          ...(selectedInputId ? { deviceId: { exact: selectedInputId } } : {})
        },
        video: false
      };

      this.mediaStream = await navigator.mediaDevices.getUserMedia(audioConstraints);
      this.audioCtx = new AudioContextClass();
      if (this.audioCtx.state === 'suspended') await this.audioCtx.resume();

      this.sampleRate = this.audioCtx.sampleRate || 48000;
      this.nyquist = this.sampleRate / 2;
      this._configureBuffers();
      const workerAvailable = this._createDspWorker();
      if (!workerAvailable && this.windowSize > 16384) {
        throw new Error('المتصفح لا يدعم عامل المعالجة الخلفية اللازم لهذا النطاق منخفض التردد.');
      }

      this.sourceNode = this.audioCtx.createMediaStreamSource(this.mediaStream);
      this.processorNode = this.audioCtx.createScriptProcessor(
        this.processorBufferSize, 1, 1
      );
      this.silentGain = this.audioCtx.createGain();
      this.silentGain.gain.value = 0;

      this.processorNode.onaudioprocess = (event) => {
        if (!this.isRunning) return;
        const input = event.inputBuffer.getChannelData(0);
        if (this.dspWorker) {
          const copy = new Float32Array(input);
          this.dspWorker.postMessage({ type: 'samples', buffer: copy.buffer }, [copy.buffer]);
        } else {
          this.pushSamples(input);
        }
      };

      this.sourceNode.connect(this.processorNode);
      this.processorNode.connect(this.silentGain);
      this.silentGain.connect(this.audioCtx.destination);

      this.setupToneGenerator();
      this.isRunning = true;

      if (this.btConfig.enabled && this.btConfig.externalSpeakerDiffAlert) {
        await this.routeAlertOutputToExternalSpeaker(true);
      }
    } catch (err) {
      this.stop();
      if (typeof this.onError === 'function') {
        this.onError(err && err.message ? err.message : 'تعذر تشغيل مدخل الصوت.');
      }
    }
  }

  setupToneGenerator() {
    if (!this.audioCtx) return;
    try {
      this.beepOsc = this.audioCtx.createOscillator();
      this.beepGain = this.audioCtx.createGain();
      this.beepOsc.type = 'sine';
      this.beepOsc.frequency.value = 600;
      this.beepGain.gain.value = 0;
      this.beepOsc.connect(this.beepGain);

      if (this.btConfig.enabled && this.btConfig.preventOutputToBt) {
        if (this.btConfig.externalSpeakerDiffAlert &&
            typeof this.audioCtx.createMediaStreamDestination === 'function') {
          this.alertStreamDest = this.audioCtx.createMediaStreamDestination();
          this.beepGain.connect(this.alertStreamDest);
        }
      } else {
        this.beepGain.connect(this.audioCtx.destination);
      }

      this.beepOsc.start();
    } catch (_) {
      this.beepOsc = null;
      this.beepGain = null;
    }
  }

  playAlertTone(enabled, signedDiff, spanHz, isBalanced = false) {
    if (!enabled || !this.beepOsc || !this.beepGain || !this.audioCtx) {
      this.silenceTone();
      return;
    }
    if (this.btConfig.enabled && (isBalanced || !this.btConfig.externalSpeakerDiffAlert)) {
      this.silenceTone();
      return;
    }

    const norm = Math.min(1, Math.abs(signedDiff) / Math.max(1, spanHz));
    const baseFreq = signedDiff >= 0 ? 1100 : 420;
    const shift = signedDiff >= 0 ? norm * 2200 : -norm * 250;
    const targetHz = Math.max(150, Math.min(3500, baseFreq + shift));

    const now = this.audioCtx.currentTime;
    this.beepOsc.frequency.setTargetAtTime(targetHz, now, 0.012);
    this.beepGain.gain.setTargetAtTime(0.08, now, 0.01);
  }

  silenceTone() {
    if (this.beepGain && this.audioCtx) {
      this.beepGain.gain.setTargetAtTime(0, this.audioCtx.currentTime, 0.012);
    }
  }

  stop() {
    this.isRunning = false;
    this.silenceTone();
    if (this.dspWorker) {
      this.dspWorker.terminate();
      this.dspWorker = null;
      this.dspWorkerReady = false;
    }

    if (this.beepOsc) {
      try { this.beepOsc.stop(); } catch (_) {}
      try { this.beepOsc.disconnect(); } catch (_) {}
      this.beepOsc = null;
    }
    if (this.beepGain) {
      try { this.beepGain.disconnect(); } catch (_) {}
      this.beepGain = null;
    }
    if (this.alertAudioEl) {
      try {
        this.alertAudioEl.pause();
        this.alertAudioEl.srcObject = null;
      } catch (_) {}
      this.alertAudioEl = null;
    }
    this.alertStreamDest = null;

    if (this.processorNode) {
      try { this.processorNode.disconnect(); } catch (_) {}
      this.processorNode.onaudioprocess = null;
      this.processorNode = null;
    }
    if (this.silentGain) {
      try { this.silentGain.disconnect(); } catch (_) {}
      this.silentGain = null;
    }
    if (this.sourceNode) {
      try { this.sourceNode.disconnect(); } catch (_) {}
      this.sourceNode = null;
    }
    if (this.mediaStream) {
      this.mediaStream.getTracks().forEach((track) => track.stop());
      this.mediaStream = null;
    }
    if (this.audioCtx) {
      this.audioCtx.close().catch(() => {});
      this.audioCtx = null;
    }

    this.resetBufferState();
  }

  pushSamples(chunk) {
    this._processEnvironmentSamples(chunk);
    for (let i = 0; i < chunk.length; i++) {
      this.ringBuffer[this.writeIndex] = chunk[i];
      this.writeIndex = (this.writeIndex + 1) % this.windowSize;
    }

    this.samplesWritten = Math.min(this.windowSize, this.samplesWritten + chunk.length);
    this.samplesSinceLastHop += chunk.length;

    if (this.samplesWritten < this.windowSize || this.samplesSinceLastHop < this.hopSize) return;

    this.samplesSinceLastHop %= this.hopSize;
    const firstPart = this.windowSize - this.writeIndex;
    this.analysisBuffer.set(this.ringBuffer.subarray(this.writeIndex), 0);
    if (this.writeIndex > 0) {
      this.analysisBuffer.set(this.ringBuffer.subarray(0, this.writeIndex), firstPart);
    }

    const result = this.analyzeSamples(this.analysisBuffer);
    if (typeof this.onAnalysis === 'function') this.onAnalysis(result);
  }

  _invalidResult(reason, details = {}) {
    this.invalidWindows++;
    if (this.invalidWindows >= 2) this.trackedFreq = null;
    // Keep a candidate alive while consecutive frames confirm a large real step.
    if (reason !== 'reacquiring') {
      this.jumpCandidate = null;
      this.jumpCandidateCount = 0;
    }

    return {
      hasSignal: false,
      frequency: null,
      rawSpectralFreq: null,
      reason,
      rms: details.rms ?? 0,
      sampleRate: this.sampleRate,
      nyquist: this.nyquist,
      windowSize: this.windowSize,
      windowDurationMs: (this.windowSize / this.sampleRate) * 1000,
      resolutionHz: this.sampleRate / this.windowSize,
      effectiveMinHz: this.effectiveMinHz,
      effectiveMaxHz: this.effectiveMaxHz,
      ...details
    };
  }

  analyzeSamples(samples) {
    const N = this.windowSize;
    if (!samples || samples.length < N) {
      return this._invalidResult('insufficient_data');
    }

    const offset = samples.length - N;
    let mean = 0;
    for (let i = 0; i < N; i++) mean += samples[offset + i];
    mean /= N;

    let sumSquares = 0;
    for (let i = 0; i < N; i++) {
      const value = samples[offset + i] - mean;
      this.analysisBuffer[i] = value;
      sumSquares += value * value;
    }

    const rms = Math.sqrt(sumSquares / N);
    if (!Number.isFinite(rms) || rms < this.minSignalRms) {
      return this._invalidResult('signal_too_weak', { rms });
    }

    for (let i = 0; i < N; i++) {
      this.fftReal[i] = this.analysisBuffer[i] * this.windowFunction[i];
      this.fftImag[i] = 0;
    }

    this._fft(this.fftReal, this.fftImag);

    const minHz = Math.max(this.effectiveMinHz, this.sampleRate / N);
    const maxHz = Math.min(this.effectiveMaxHz, this.nyquist * 0.98);
    // Include two guard bins around the configured band so a real tone close
    // to a band edge can still be interpolated. The interpolated result is
    // checked against minHz/maxHz below before it can be accepted.
    const minBin = Math.max(1, Math.floor((minHz * N) / this.sampleRate) - 2);
    const maxBin = Math.min((N >> 1) - 1, Math.ceil((maxHz * N) / this.sampleRate) + 2);

    if (minBin >= maxBin) {
      return this._invalidResult('invalid_frequency_band', {
        rms,
        outOfNyquist: maxHz >= this.nyquist
      });
    }

    let peakBin = -1;
    let peakMag = 0;
    let magnitudeSum = 0;
    let binCount = 0;

    for (let k = minBin; k <= maxBin; k++) {
      const mag = Math.hypot(this.fftReal[k], this.fftImag[k]);
      this.spectrum[k] = mag;
      magnitudeSum += mag;
      binCount++;
      if (mag > peakMag) {
        peakMag = mag;
        peakBin = k;
      }
    }

    if (peakBin <= minBin || peakBin >= maxBin || peakMag <= 1e-9) {
      return this._invalidResult('peak_at_band_edge', {
        rms,
        peakBin,
        peakMagnitude: peakMag
      });
    }

    let secondPeak = 0;
    for (let k = minBin + 1; k < maxBin; k++) {
      if (Math.abs(k - peakBin) <= 2) continue;
      const value = this.spectrum[k];
      if (value >= this.spectrum[k - 1] && value >= this.spectrum[k + 1]) {
        if (value > secondPeak) secondPeak = value;
      }
    }

    const meanMagnitude = magnitudeSum / Math.max(1, binCount);
    const peakToMean = peakMag / Math.max(1e-12, meanMagnitude);
    const secondaryRatio = secondPeak / Math.max(1e-12, peakMag);

    if (peakToMean < 4.5) {
      return this._invalidResult('no_confident_tone', {
        rms, peakToMean, secondaryRatio
      });
    }

    // Two similarly strong, separated spectral peaks are ambiguous. Do not guess.
    if (secondaryRatio >= 0.82) {
      return this._invalidResult('multiple_tones', {
        rms, peakToMean, secondaryRatio
      });
    }

    const left = Math.log(this.spectrum[peakBin - 1] + 1e-12);
    const center = Math.log(this.spectrum[peakBin] + 1e-12);
    const right = Math.log(this.spectrum[peakBin + 1] + 1e-12);
    const denominator = left - (2 * center) + right;
    let correction = 0;
    if (Math.abs(denominator) > 1e-12) {
      correction = 0.5 * (left - right) / denominator;
    }
    correction = Math.max(-0.5, Math.min(0.5, correction));

    const frequency = (peakBin + correction) * this.sampleRate / N;
    if (!Number.isFinite(frequency) || frequency < minHz || frequency > maxHz) {
      return this._invalidResult('frequency_out_of_band', { rms, frequency });
    }

    const environment = this.getEnvironmentAssessment();
    if (this.environmentEnabled && !environment.matched) {
      return this._invalidResult('environment_not_matched', {
        rms, frequency, peakToMean, secondaryRatio, environment
      });
    }

    this.invalidWindows = 0;

    // A large apparent step is not automatically rejected. Require a second
    // consistent frame so a transient/noise peak cannot instantly replace the lock.
    if (this.trackedFreq !== null) {
      const jumpLimit = Math.max(50, this.trackedFreq * 0.12);
      if (Math.abs(frequency - this.trackedFreq) > jumpLimit) {
        const matchTolerance = Math.max(
          (this.sampleRate / N) * 1.5,
          frequency * 0.003
        );

        if (this.jumpCandidate !== null &&
            Math.abs(frequency - this.jumpCandidate) <= matchTolerance) {
          this.jumpCandidateCount++;
        } else {
          this.jumpCandidate = frequency;
          this.jumpCandidateCount = 1;
        }

        if (this.jumpCandidateCount < this.jumpConfirmFrames) {
          return this._invalidResult('reacquiring', {
            rms, candidateFrequency: frequency, previousFrequency: this.trackedFreq,
            peakToMean, secondaryRatio
          });
        }
      }
    }

    this.trackedFreq = frequency;
    this.jumpCandidate = null;
    this.jumpCandidateCount = 0;

    return {
      hasSignal: true,
      frequency,
      rawSpectralFreq: frequency,
      reason: 'ok',
      rms,
      sampleRate: this.sampleRate,
      nyquist: this.nyquist,
      windowSize: N,
      windowDurationMs: (N / this.sampleRate) * 1000,
      resolutionHz: this.sampleRate / N,
      effectiveMinHz: this.effectiveMinHz,
      effectiveMaxHz: this.effectiveMaxHz,
      peakToMean,
      secondaryRatio,
      confidence: Math.max(0, Math.min(1, (peakToMean - 1) / 12)) *
        Math.max(0, Math.min(1, 1 - secondaryRatio)),
      environment
    };
  }

  _fft(real, imag) {
    const n = real.length;

    // Bit-reversal permutation.
    let j = 0;
    for (let i = 1; i < n; i++) {
      let bit = n >> 1;
      while (j & bit) {
        j ^= bit;
        bit >>= 1;
      }
      j ^= bit;
      if (i < j) {
        const tr = real[i];
        real[i] = real[j];
        real[j] = tr;
        const ti = imag[i];
        imag[i] = imag[j];
        imag[j] = ti;
      }
    }

    // Iterative radix-2 Cooley-Tukey FFT.
    for (let size = 2; size <= n; size <<= 1) {
      const half = size >> 1;
      const angle = (-2 * Math.PI) / size;
      const stepCos = Math.cos(angle);
      const stepSin = Math.sin(angle);

      for (let start = 0; start < n; start += size) {
        let wr = 1;
        let wi = 0;
        for (let k = 0; k < half; k++) {
          const even = start + k;
          const odd = even + half;
          const tr = wr * real[odd] - wi * imag[odd];
          const ti = wr * imag[odd] + wi * real[odd];

          real[odd] = real[even] - tr;
          imag[odd] = imag[even] - ti;
          real[even] += tr;
          imag[even] += ti;

          const nextWr = wr * stepCos - wi * stepSin;
          wi = wr * stepSin + wi * stepCos;
          wr = nextWr;
        }
      }
    }
  }
}

if (typeof globalThis !== 'undefined') {
  globalThis.AudioFrequencyEngine = AudioFrequencyEngine;
}
if (typeof module !== 'undefined' && module.exports) {
  module.exports = { AudioFrequencyEngine };
}
