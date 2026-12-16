class AudioFrequencyEngine {
  constructor() {
    this.audioCtx = null;
    this.mediaStream = null;
    this.sourceNode = null;
    this.processorNode = null;
    this.beepOsc = null;
    this.beepGain = null;
    this.alertAudioEl = null;
    this.alertStreamDest = null;

    this.isRunning = false;
    this.sampleRate = 0;
    this.nyquist = 0;

    // نافذة أصغر (4096) لتخفيف الحمل على معالج الهاتف وتسريع الاستجابة
    this.windowSize = 4096;
    this.hopSize = 4096;
    this.ringBuffer = new Float32Array(this.windowSize);
    this.cleanedBuffer = new Float32Array(this.windowSize);
    this.samplesSinceLastHop = 0;

    this.hannWindow = new Float32Array(this.windowSize);
    for (let i = 0; i < this.windowSize; i++) {
      this.hannWindow[i] = 0.5 * (1 - Math.cos((2 * Math.PI * i) / (this.windowSize - 1)));
    }

    this.bandConfig = {
      enabled: false,
      minHz: 14500,
      maxHz: 15000
    };

    this.btConfig = {
      enabled: false,
      receiveOnly: true,
      preventOutputToBt: true,
      preventInternalMicFallback: true,
      externalSpeakerDiffAlert: true
    };

    // حساسية عالية لالتقاط الإشارات المنخفضة بسرعة
    this.minSignalRms = 0.0006;
    this.trackedFreq = null;
    this.onAnalysis = null;
    this.onError = null;
  }

  setBandConfig(config) {
    this.bandConfig = {
      enabled: Boolean(config && config.enabled),
      minHz: Number(config && config.minHz) || 14500,
      maxHz: Number(config && config.maxHz) || 15000
    };
    this.trackedFreq = null;
  }

  setBluetoothConfig(config) {
    this.btConfig = {
      enabled: Boolean(config && config.enabled),
      receiveOnly: true,
      preventOutputToBt: true,
      preventInternalMicFallback:
        config && typeof config.preventInternalMicFallback === 'boolean'
          ? config.preventInternalMicFallback
          : true,
      externalSpeakerDiffAlert:
        config && typeof config.externalSpeakerDiffAlert === 'boolean'
          ? config.externalSpeakerDiffAlert
          : true
    };
  }

  resetTracker() {
    this.trackedFreq = null;
  }

  async resolveBluetoothAudioInput() {
    if (!navigator.mediaDevices || typeof navigator.mediaDevices.enumerateDevices !== 'function') {
      return {
        ok: false,
        error: 'وضع البلوتوث مفعّل لكن المتصفح لا يدعم فحص أجهزة الإدخال؛ تم منع السقوط على الميكروفون الداخلي.'
      };
    }

    try {
      const devices = await navigator.mediaDevices.enumerateDevices();
      const inputs = devices.filter((d) => d.kind === 'audioinput');
      const btInput = inputs.find((d) => {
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

      if (btInput) {
        return { ok: true, deviceId: btInput.deviceId || null };
      }

      const externalInput = inputs.find((d) => {
        const label = (d.label || '').toLowerCase();
        const isInternal =
          label.includes('internal') ||
          label.includes('built-in') ||
          label.includes('default') ||
          label.includes('ميكروفون داخلي');
        return Boolean(d.deviceId) && !isInternal;
      });

      if (externalInput) {
        return { ok: true, deviceId: externalInput.deviceId };
      }

      if (this.btConfig.preventInternalMicFallback) {
        return {
          ok: false,
          error: 'وضع البلوتوث مفعّل ولا يوجد مدخل صوت بلوتوث متصل؛ تم منع السقوط على الميكروفون الداخلي.'
        };
      }

      return { ok: true, deviceId: null };
    } catch (_) {
      return {
        ok: false,
        error: 'تعذر التحقق من مدخل البلوتوث؛ تم منع استخدام الميكروفون الداخلي تلقائياً.'
      };
    }
  }

  async routeAlertOutputToExternalSpeaker() {
    if (!this.btConfig.enabled || !this.btConfig.externalSpeakerDiffAlert) return;
    if (!this.audioCtx || typeof this.audioCtx.createMediaStreamDestination !== 'function') return;
    if (typeof Audio === 'undefined') return;

    try {
      if (!this.alertStreamDest) {
        this.alertStreamDest = this.audioCtx.createMediaStreamDestination();
      }
      if (!this.alertAudioEl) {
        this.alertAudioEl = new Audio();
        this.alertAudioEl.autoplay = true;
        this.alertAudioEl.playsInline = true;
      }
      if (this.alertAudioEl.srcObject !== this.alertStreamDest.stream) {
        this.alertAudioEl.srcObject = this.alertStreamDest.stream;
      }

      if (
        navigator.mediaDevices &&
        typeof navigator.mediaDevices.enumerateDevices === 'function' &&
        typeof this.alertAudioEl.setSinkId === 'function'
      ) {
        const devices = await navigator.mediaDevices.enumerateDevices();
        const speakerOut = devices.find((d) => {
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

        if (speakerOut && speakerOut.deviceId) {
          await this.alertAudioEl.setSinkId(speakerOut.deviceId).catch(() => {});
        }
      }

      await this.alertAudioEl.play().catch(() => {});
    } catch (_) {}
  }

  async start(onAnalysis, onError, options = {}) {
    if (this.isRunning) return;
    this.onAnalysis = onAnalysis;
    this.onError = onError;

    if (options && options.bluetooth) {
      this.setBluetoothConfig(options.bluetooth);
    }

    try {
      const AudioContextClass = window.AudioContext || window.webkitAudioContext;
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia || !AudioContextClass) {
        throw new Error('المتصفح أو الجهاز لا يدعم الوصول إلى مدخل الصوت.');
      }

      let selectedInputId = null;
      if (this.btConfig.enabled) {
        const btCheck = await this.resolveBluetoothAudioInput();
        if (!btCheck.ok) {
          throw new Error(btCheck.error);
        }
        selectedInputId = btCheck.deviceId;
      }

      const audioConstraints = {
        channelCount: { ideal: 1 },
        echoCancellation: { ideal: false },
        noiseSuppression: { ideal: false },
        autoGainControl: { ideal: false },
        sampleRate: { ideal: 48000 }
      };

      if (this.btConfig.enabled && selectedInputId) {
        audioConstraints.deviceId = { exact: selectedInputId };
      }

      this.mediaStream = await navigator.mediaDevices.getUserMedia({
        audio: audioConstraints,
        video: false
      });

      // تأكيد إضافي في وضع البلوتوث: التحقق من أن المسار المفتوح ليس ميكروفوناً داخلياً صامتاً
      if (this.btConfig.enabled && this.btConfig.preventInternalMicFallback) {
        const track = this.mediaStream.getAudioTracks()[0];
        const trackLabel = ((track && track.label) || '').toLowerCase();
        const looksLikeInternalMic =
          trackLabel.includes('built-in microphone') ||
          trackLabel.includes('internal microphone') ||
          trackLabel.includes('ميكروفون داخلي');
        if (!track || looksLikeInternalMic) {
          throw new Error('لم يتم تأكيد قناة إدخال البلوتوث؛ تم منع السقوط على الميكروفون الداخلي.');
        }
      }

      this.audioCtx = new AudioContextClass();
      if (this.audioCtx.state === 'suspended') {
        await this.audioCtx.resume();
      }

      this.sampleRate = this.audioCtx.sampleRate || 48000;
      this.nyquist = this.sampleRate / 2;

      this.ringBuffer.fill(0);
      this.cleanedBuffer.fill(0);
      this.samplesSinceLastHop = 0;
      this.trackedFreq = null;

      this.sourceNode = this.audioCtx.createMediaStreamSource(this.mediaStream);
      this.processorNode = this.audioCtx.createScriptProcessor(this.hopSize, 1, 1);

      this.processorNode.onaudioprocess = (event) => {
        if (!this.isRunning) return;
        const input = event.inputBuffer.getChannelData(0);
        this.pushSamples(input);
      };

      this.sourceNode.connect(this.processorNode);
      this.processorNode.connect(this.audioCtx.destination);

      this.setupToneGenerator();
      if (this.btConfig.enabled && this.btConfig.externalSpeakerDiffAlert) {
        await this.routeAlertOutputToExternalSpeaker();
      }

      this.isRunning = true;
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

      // في وضع البلوتوث: عدم إرسال صوت إلى البلوتوث، وتوجيه التنبيه للسماعة الخارجية قدر الإمكان
      if (this.btConfig.enabled && this.btConfig.preventOutputToBt) {
        if (
          this.btConfig.externalSpeakerDiffAlert &&
          typeof this.audioCtx.createMediaStreamDestination === 'function'
        ) {
          this.alertStreamDest = this.audioCtx.createMediaStreamDestination();
          this.beepGain.connect(this.alertStreamDest);
          this.routeAlertOutputToExternalSpeaker();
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

    if (this.btConfig.enabled && this.btConfig.externalSpeakerDiffAlert) {
      this.routeAlertOutputToExternalSpeaker();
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
    if (this.sourceNode) {
      try { this.sourceNode.disconnect(); } catch (_) {}
      this.sourceNode = null;
    }
    if (this.mediaStream) {
      this.mediaStream.getTracks().forEach((t) => t.stop());
      this.mediaStream = null;
    }
    if (this.audioCtx) {
      this.audioCtx.close().catch(() => {});
      this.audioCtx = null;
    }
    this.trackedFreq = null;
  }

  pushSamples(chunk) {
    const len = chunk.length;
    if (len >= this.windowSize) {
      this.ringBuffer.set(chunk.subarray(len - this.windowSize));
    } else {
      this.ringBuffer.copyWithin(0, len);
      this.ringBuffer.set(chunk, this.windowSize - len);
    }

    this.samplesSinceLastHop += len;
    if (this.samplesSinceLastHop >= this.hopSize) {
      this.samplesSinceLastHop = 0;
      const result = this.analyzeWindow({ useZeroCrossing: true });
      if (typeof this.onAnalysis === 'function') {
        this.onAnalysis(result);
      }
    }
  }

  analyzeWindow(options = {}) {
    const useZeroCrossing = Boolean(options.useZeroCrossing);
    const N = this.windowSize;

    let sum = 0;
    for (let i = 0; i < N; i++) sum += this.ringBuffer[i];
    const mean = sum / N;

    let sqSum = 0;
    for (let i = 0; i < N; i++) {
      const v = this.ringBuffer[i] - mean;
      this.cleanedBuffer[i] = v;
      sqSum += v * v;
    }

    const rms = Math.sqrt(sqSum / N);
    if (rms < this.minSignalRms) {
      this.trackedFreq = null;
      return {
        hasSignal: false,
        frequency: null,
        rawSpectralFreq: null,
        rms,
        sampleRate: this.sampleRate,
        nyquist: this.nyquist
      };
    }

    let minF = 25;
    let maxF = Math.min(this.nyquist - 1, 20000);

    if (this.bandConfig.enabled) {
      minF = Math.max(1, this.bandConfig.minHz);
      maxF = Math.min(this.nyquist, this.bandConfig.maxHz);
      if (minF >= maxF || minF >= this.nyquist) {
        return {
          hasSignal: false,
          frequency: null,
          rawSpectralFreq: null,
          rms,
          sampleRate: this.sampleRate,
          nyquist: this.nyquist,
          outOfNyquist: true
        };
      }
    }

    const coarseStep = this.bandConfig.enabled ? 0.5 : 4.0;
    let bestFreq = null;
    let bestMag = 0;

    for (let f = minF; f <= maxF; f += coarseStep) {
      const mag = this.goertzelHannMagnitude(this.cleanedBuffer, f, this.sampleRate);
      if (mag > bestMag) {
        bestMag = mag;
        bestFreq = f;
      }
    }

    if (bestFreq === null || bestMag <= 1e-6) {
      this.trackedFreq = null;
      return {
        hasSignal: false,
        frequency: null,
        rawSpectralFreq: null,
        rms,
        sampleRate: this.sampleRate,
        nyquist: this.nyquist
      };
    }

    let refinedFreq = bestFreq;
    const fineSpan = this.bandConfig.enabled ? 1.0 : coarseStep;
    const fineStep = this.bandConfig.enabled ? 0.05 : 0.25;
    const fineStart = Math.max(minF, bestFreq - fineSpan);
    const fineEnd = Math.min(maxF, bestFreq + fineSpan);
    let fineBestMag = bestMag;

    for (let f = fineStart; f <= fineEnd; f += fineStep) {
      const m = this.goertzelHannMagnitude(this.cleanedBuffer, f, this.sampleRate);
      if (m > fineBestMag) {
        fineBestMag = m;
        refinedFreq = f;
      }
    }

    if (useZeroCrossing && !this.bandConfig.enabled) {
      const zcFreq = this.estimateZeroCrossingFreq(this.cleanedBuffer, refinedFreq, this.sampleRate);
      if (zcFreq && Math.abs(zcFreq - refinedFreq) < 12) {
        refinedFreq = zcFreq;
      }
    }

    if (this.trackedFreq === null) {
      this.trackedFreq = refinedFreq;
    } else {
      const alpha = this.bandConfig.enabled ? 0.75 : 0.65;
      this.trackedFreq = this.trackedFreq + alpha * (refinedFreq - this.trackedFreq);
    }

    return {
      hasSignal: true,
      frequency: this.trackedFreq,
      rawSpectralFreq: refinedFreq,
      rms,
      sampleRate: this.sampleRate,
      nyquist: this.nyquist
    };
  }

  goertzelHannMagnitude(samples, targetFreq, sampleRate) {
    const N = samples.length;
    const omega = (2 * Math.PI * targetFreq) / sampleRate;
    const coeff = 2 * Math.cos(omega);
    const cosW = Math.cos(omega);
    const sinW = Math.sin(omega);

    let q0 = 0;
    let q1 = 0;
    let q2 = 0;

    for (let i = 0; i < N; i++) {
      const x = samples[i] * this.hannWindow[i];
      q0 = coeff * q1 - q2 + x;
      q2 = q1;
      q1 = q0;
    }

    const real = q1 - q2 * cosW;
    const imag = q1 * sinW;
    return Math.sqrt(real * real + imag * imag);
  }

  estimateZeroCrossingFreq(samples, approxFreq, sampleRate) {
    if (approxFreq <= 0) return null;
    const expectedPeriodSamples = sampleRate / approxFreq;
    let crossings = 0;
    let firstIdx = -1;
    let lastIdx = -1;

    for (let i = 1; i < samples.length; i++) {
      if (samples[i - 1] < 0 && samples[i] >= 0) {
        const frac = (0 - samples[i - 1]) / ((samples[i] - samples[i - 1]) || 1);
        const exactIdx = (i - 1) + frac;
        if (firstIdx < 0) firstIdx = exactIdx;
        lastIdx = exactIdx;
        crossings++;
      }
    }

    if (crossings >= 3 && lastIdx > firstIdx) {
      const avgPeriod = (lastIdx - firstIdx) / (crossings - 1);
      if (Math.abs(avgPeriod - expectedPeriodSamples) < expectedPeriodSamples * 0.25) {
        return sampleRate / avgPeriod;
      }
    }
    return null;
  }
}
