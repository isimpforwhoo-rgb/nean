import { icon } from './icons.js';
import { esc, fmtDuration, fallbackWaveform, normalizeMime, clamp } from './utils.js';
import { chatMediaSrc } from './media.js';

/* ------------------------------------------------------------------ */
/* Microphone stream cache: permission is requested on first recording */
/* only, then the granted stream is reused for the rest of the session. */
/* ------------------------------------------------------------------ */
let sharedStream = null;
let micPermission = 'unknown'; // 'unknown' | 'granted' | 'denied'

async function ensureStream() {
  if (sharedStream && sharedStream.getAudioTracks().some((t) => t.readyState === 'live')) return sharedStream;
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    const err = new Error('unsupported');
    err.code = 'unsupported';
    throw err;
  }
  try {
    sharedStream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      video: false
    });
    micPermission = 'granted';
    return sharedStream;
  } catch (err) {
    if (err && (err.name === 'NotAllowedError' || err.name === 'SecurityError' || err.name === 'PermissionDeniedError')) micPermission = 'denied';
    throw err;
  }
}

export function releaseMic() {
  if (sharedStream) {
    try { sharedStream.getTracks().forEach((t) => t.stop()); } catch { /* ignore */ }
  }
  sharedStream = null;
}

export function getMicPermission() {
  return micPermission;
}

function micErrorMessage(err) {
  const name = err?.name || '';
  if (err?.code === 'unsupported' || !window.MediaRecorder) return 'Voice notes aren’t supported in this browser. Try Safari on iPhone or Chrome on Android.';
  if (name === 'NotAllowedError' || name === 'SecurityError' || name === 'PermissionDeniedError') {
    return 'Microphone access is blocked. Allow the microphone for this site in your browser settings, then hold the mic again.';
  }
  if (name === 'NotFoundError' || name === 'DevicesNotFoundError') return 'No microphone found on this device.';
  if (name === 'NotReadableError' || name === 'TrackStartError') return 'Your microphone is busy in another app. Close it and try again.';
  return 'Could not start recording. Please try again.';
}

const MIME_CANDIDATES = [
  'audio/webm;codecs=opus',
  'audio/webm',
  'audio/mp4;codecs=mp4a.40.2',
  'audio/mp4',
  'audio/ogg;codecs=opus'
];

function pickRecorderMime() {
  if (typeof MediaRecorder === 'undefined' || !MediaRecorder.isTypeSupported) return '';
  for (const m of MIME_CANDIDATES) {
    try {
      if (MediaRecorder.isTypeSupported(m)) return m;
    } catch { /* keep looking */ }
  }
  return '';
}

export function extForAudioMime(mime) {
  const m = normalizeMime(mime);
  if (m === 'audio/mp4' || m === 'audio/x-m4a' || m === 'audio/m4a' || m === 'audio/aac') return 'm4a';
  if (m === 'audio/ogg') return 'ogg';
  if (m === 'audio/mpeg') return 'mp3';
  return 'webm';
}

const MAX_RECORDING_MS = 5 * 60 * 1000;
const CANCEL_PX = 90;
const MIN_RECORDING_MS = 500;
const WAVE_BARS = 36;
const LIVE_BARS = 28;

function buildWaveform(levels, seed) {
  if (!levels || levels.length < 4) return fallbackWaveform(seed, WAVE_BARS);
  const out = [];
  for (let i = 0; i < WAVE_BARS; i++) {
    const start = Math.floor((i / WAVE_BARS) * levels.length);
    const end = Math.max(start + 1, Math.floor(((i + 1) / WAVE_BARS) * levels.length));
    let sum = 0;
    let n = 0;
    for (let j = start; j < end && j < levels.length; j++) { sum += levels[j]; n++; }
    out.push(n ? sum / n : 0);
  }
  const max = Math.max(0.08, ...out);
  return out.map((v) => Math.round(clamp(0.16 + (v / max) * 0.84, 0.14, 1) * 100) / 100);
}

export function waveformBarsHtml(waveform, count = WAVE_BARS) {
  const bars = Array.isArray(waveform) && waveform.length ? waveform : fallbackWaveform('voice', count);
  const resampled = [];
  for (let i = 0; i < count; i++) {
    const idx = Math.min(bars.length - 1, Math.floor((i / count) * bars.length));
    const v = clamp(Number(bars[idx]) || 0.3, 0.12, 1);
    resampled.push(v);
  }
  return resampled.map((v) => `<span class="wave-bar" style="height:${Math.round(8 + v * 22)}px"></span>`).join('');
}

/* ------------------------------------------------------------------ */
/* Recorder + preview controller for the chat composer                 */
/* ------------------------------------------------------------------ */
export function createVoiceRecorder({ micBtn, uiHost, inputRow, onRecorded, onError }) {
  let state = 'idle'; // idle | starting | recording | stopping | preview
  let pressed = false;
  let locked = false;
  let cancelArmed = false;
  let startX = 0;
  let pointerId = null;
  let recorder = null;
  let chunks = [];
  let levels = [];
  let lastLevelAt = 0;
  let startedAt = 0;
  let timers = [];
  let audioCtx = null;
  let analyser = null;
  let analyserBuf = null;
  let cancelled = false;
  let recording = null;
  let previewAudio = null;
  let previewSpeed = 1;

  function clearTimers() {
    timers.forEach((t) => clearInterval(t));
    timers = [];
  }

  function stopAnalyser() {
    if (audioCtx) {
      try { audioCtx.close(); } catch { /* ignore */ }
    }
    audioCtx = null;
    analyser = null;
    analyserBuf = null;
  }

  function startAnalyser(stream) {
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      audioCtx = new AC();
      if (audioCtx.state === 'suspended') audioCtx.resume().catch(() => {});
      const src = audioCtx.createMediaStreamSource(stream);
      analyser = audioCtx.createAnalyser();
      analyser.fftSize = 512;
      analyser.smoothingTimeConstant = 0.6;
      src.connect(analyser);
      analyserBuf = new Uint8Array(analyser.fftSize);
    } catch (err) {
      console.warn('[voice] analyser unavailable', err);
      analyser = null;
    }
  }

  function sampleLevel() {
    if (!analyser || !analyserBuf) return 0.25 + Math.random() * 0.35;
    analyser.getByteTimeDomainData(analyserBuf);
    let sum = 0;
    for (let i = 0; i < analyserBuf.length; i++) {
      const v = (analyserBuf[i] - 128) / 128;
      sum += v * v;
    }
    const rms = Math.sqrt(sum / analyserBuf.length);
    return clamp(rms * 4.2, 0.04, 1);
  }

  function showUi(which) {
    if (which === 'idle') {
      uiHost.hidden = true;
      uiHost.innerHTML = '';
      inputRow.hidden = false;
    } else {
      uiHost.hidden = false;
      inputRow.hidden = true;
    }
  }

  function resetMic() {
    micBtn.classList.remove('recording', 'locked');
    try {
      if (pointerId !== null && micBtn.hasPointerCapture && micBtn.hasPointerCapture(pointerId)) micBtn.releasePointerCapture(pointerId);
    } catch { /* ignore */ }
    pointerId = null;
    pressed = false;
    locked = false;
    cancelArmed = false;
  }

  function renderRecBar() {
    if (state !== 'recording') return;
    const elapsed = performance.now() - startedAt;
    if (locked) {
      uiHost.innerHTML = `<div class="rec-bar locked" data-rec-bar>
        <span class="rec-dot"></span>
        <span class="rec-time" data-rec-time>${fmtDuration(elapsed)}</span>
        <span class="rec-wave" data-rec-wave>${'<span></span>'.repeat(LIVE_BARS)}</span>
        <span class="rec-hint">Hands-free — tap ✓ when done</span>
        <button class="rec-action cancel" type="button" data-rec-cancel aria-label="Cancel recording">${icon('trash', 18)}</button>
        <button class="rec-action send" type="button" data-rec-stop aria-label="Finish recording">${icon('check', 18)}</button>
      </div>`;
    } else {
      uiHost.innerHTML = `<div class="rec-bar" data-rec-bar>
        <span class="rec-dot"></span>
        <span class="rec-time" data-rec-time>${fmtDuration(elapsed)}</span>
        <span class="rec-wave" data-rec-wave>${'<span></span>'.repeat(LIVE_BARS)}</span>
        <span class="rec-hint" data-rec-hint>Slide left to cancel</span>
        <button class="rec-lock" type="button" data-rec-lock aria-label="Lock for hands-free recording" title="Lock for hands-free">${icon('lock', 18)}</button>
      </div>`;
    }
    uiHost.querySelector('[data-rec-lock]')?.addEventListener('click', (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      lockRecording();
    });
    uiHost.querySelector('[data-rec-cancel]')?.addEventListener('click', (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      cancelRecording();
    });
    uiHost.querySelector('[data-rec-stop]')?.addEventListener('click', (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      stopRecording();
    });
    uiHost.querySelector('[data-rec-bar]')?.addEventListener('pointerdown', (ev) => ev.stopPropagation());
  }

  function updateLive() {
    if (state !== 'recording') return;
    const elapsed = performance.now() - startedAt;
    const timeEl = uiHost.querySelector('[data-rec-time]');
    if (timeEl) timeEl.textContent = fmtDuration(elapsed);
    if (elapsed >= MAX_RECORDING_MS) {
      stopRecording();
      return;
    }
    const waveEl = uiHost.querySelector('[data-rec-wave]');
    if (!waveEl) return;
    const spans = waveEl.children;
    const now = performance.now();
    if (now - lastLevelAt >= 85) {
      lastLevelAt = now;
      const level = sampleLevel();
      levels.push(level);
      for (let i = 0; i < spans.length - 1; i++) spans[i].style.height = spans[i + 1].style.height;
      spans[spans.length - 1].style.height = `${Math.round(12 + level * 88)}%`;
    }
  }

  function lockRecording() {
    if (state !== 'recording' || locked) return;
    locked = true;
    cancelArmed = false;
    micBtn.classList.add('locked');
    try {
      if (pointerId !== null && micBtn.hasPointerCapture && micBtn.hasPointerCapture(pointerId)) micBtn.releasePointerCapture(pointerId);
    } catch { /* ignore */ }
    renderRecBar();
  }

  async function startRecording() {
    if (state !== 'idle') return;
    if (typeof MediaRecorder === 'undefined') {
      onError('Voice notes aren’t supported in this browser. Try Safari on iPhone or Chrome on Android.');
      resetMic();
      return;
    }
    state = 'starting';
    let stream;
    try {
      stream = await ensureStream();
    } catch (err) {
      console.warn('[voice] mic error', err);
      state = 'idle';
      resetMic();
      onError(micErrorMessage(err));
      return;
    }
    if (!pressed && !locked) {
      // The finger/mouse was released before permission resolved.
      state = 'idle';
      resetMic();
      return;
    }
    const preferred = pickRecorderMime();
    try {
      recorder = preferred ? new MediaRecorder(stream, { mimeType: preferred, audioBitsPerSecond: 128000 }) : new MediaRecorder(stream);
    } catch (err) {
      try { recorder = new MediaRecorder(stream); } catch (err2) {
        console.warn('[voice] recorder error', err2);
        state = 'idle';
        resetMic();
        onError(micErrorMessage(err2));
        return;
      }
    }
    cancelled = false;
    chunks = [];
    levels = [];
    lastLevelAt = 0;
    startedAt = performance.now();
    recorder.ondataavailable = (ev) => {
      if (ev.data && ev.data.size > 0) chunks.push(ev.data);
    };
    recorder.onerror = (ev) => {
      console.warn('[voice] recorder error event', ev?.error || ev);
      clearTimers();
      stopAnalyser();
      state = 'idle';
      resetMic();
      showUi('idle');
      onError('Recording failed. Please try again.');
    };
    recorder.onstop = () => {
      if (cancelled) {
        clearTimers();
        stopAnalyser();
        state = 'idle';
        resetMic();
        showUi('idle');
        recorder = null;
        return;
      }
      finishRecording();
    };
    try {
      recorder.start(100);
    } catch (err) {
      console.warn('[voice] start failed', err);
      state = 'idle';
      resetMic();
      onError('Could not start recording. Please try again.');
      return;
    }
    state = 'recording';
    micBtn.classList.add('recording');
    startAnalyser(stream);
    showUi('recording');
    renderRecBar();
    timers.push(setInterval(updateLive, 90));
  }

  function stopRecording() {
    if (state !== 'recording') return;
    state = 'stopping';
    clearTimers();
    if (!recorder || recorder.state === 'inactive') {
      finishRecording();
      return;
    }
    try { recorder.stop(); } catch (err) { console.warn('[voice] stop failed', err); finishRecording(); }
  }

  function cancelRecording() {
    if (state !== 'recording' && state !== 'starting' && state !== 'stopping') return;
    cancelled = true;
    clearTimers();
    stopAnalyser();
    const rec = recorder;
    recorder = null;
    state = 'idle';
    resetMic();
    showUi('idle');
    if (rec && rec.state !== 'inactive') {
      try { rec.stop(); } catch { /* ignore */ }
    }
    if (onError && state === 'idle' && cancelled) {
      // Silent cancel — no error toast needed; this branch is intentionally quiet.
    }
  }

  function finishRecording() {
    clearTimers();
    stopAnalyser();
    const durationMs = Math.round(performance.now() - startedAt);
    const rec = recorder;
    recorder = null;
    const mime = normalizeMime(rec?.mimeType || chunks[0]?.type || 'audio/webm') || 'audio/webm';
    const blob = new Blob(chunks, { type: mime });
    chunks = [];
    state = 'idle';
    resetMic();
    if (durationMs < MIN_RECORDING_MS || blob.size < 400) {
      showUi('idle');
      onError('Too short — hold the mic a little longer to record.');
      return;
    }
    recording = {
      blob,
      durationMs,
      waveform: buildWaveform(levels, 'voice-' + Date.now()),
      mime,
      url: URL.createObjectURL(blob),
      speed: 1
    };
    levels = [];
    state = 'preview';
    previewSpeed = 1;
    renderPreview();
  }

  /* ---------- preview (before sending) ---------- */
  function stopPreviewAudio() {
    if (previewAudio) {
      try { previewAudio.pause(); } catch { /* ignore */ }
      previewAudio = null;
    }
  }

  function paintPreview(progress = 0, playing = false) {
    const wave = uiHost.querySelector('[data-vp-wave]');
    if (wave) {
      const bars = [...wave.children];
      const onCount = Math.round(bars.length * clamp(progress, 0, 1));
      bars.forEach((b, i) => b.classList.toggle('on', i < onCount));
    }
    const playBtn = uiHost.querySelector('[data-vp-play]');
    if (playBtn) playBtn.innerHTML = icon(playing ? 'pause' : 'play', 16);
  }

  function renderPreview() {
    if (!recording) return;
    showUi('preview');
    uiHost.innerHTML = `<div class="voice-preview" data-voice-preview>
      <button class="voice-play" type="button" data-vp-play aria-label="Play preview">${icon('play', 16)}</button>
      <div class="voice-preview-body">
        <span class="voice-preview-label">Voice note · <span data-vp-time>${fmtDuration(recording.durationMs)}</span></span>
        <div class="waveform" data-vp-wave>${waveformBarsHtml(recording.waveform)}</div>
      </div>
      <button class="voice-speed" type="button" data-vp-speed aria-label="Playback speed">${previewSpeed}x</button>
      <button class="icon-btn danger" type="button" data-vp-discard aria-label="Discard voice note" title="Discard">${icon('trash', 20)}</button>
      <button class="rec-action send" type="button" data-vp-send aria-label="Send voice note" title="Send">${icon('send', 18)}</button>
    </div>`;
    const playBtn = uiHost.querySelector('[data-vp-play]');
    const speedBtn = uiHost.querySelector('[data-vp-speed]');
    const waveEl = uiHost.querySelector('[data-vp-wave]');
    const timeEl = uiHost.querySelector('[data-vp-time]');

    const ensureAudio = () => {
      if (!previewAudio) {
        previewAudio = new Audio(recording.url);
        previewAudio.preload = 'auto';
        previewAudio.playbackRate = previewSpeed;
        previewAudio.addEventListener('timeupdate', () => {
          const dur = Number.isFinite(previewAudio.duration) && previewAudio.duration > 0 ? previewAudio.duration : recording.durationMs / 1000;
          const progress = dur ? previewAudio.currentTime / dur : 0;
          paintPreview(progress, true);
          if (timeEl) timeEl.textContent = fmtDuration(Math.max(0, (dur - previewAudio.currentTime) * 1000));
        });
        previewAudio.addEventListener('ended', () => {
          paintPreview(0, false);
          if (timeEl) timeEl.textContent = fmtDuration(recording.durationMs);
        });
        previewAudio.addEventListener('pause', () => paintPreview(previewAudio.currentTime / (previewAudio.duration || recording.durationMs / 1000), false));
        previewAudio.addEventListener('play', () => paintPreview(previewAudio.currentTime / (previewAudio.duration || recording.durationMs / 1000), true));
      }
      return previewAudio;
    };

    playBtn.addEventListener('click', async () => {
      const audio = ensureAudio();
      if (audio.paused) {
        try {
          audio.playbackRate = previewSpeed;
          await audio.play();
        } catch (err) {
          console.warn('[voice] preview play failed', err);
        }
      } else {
        audio.pause();
      }
    });
    speedBtn.addEventListener('click', () => {
      previewSpeed = previewSpeed === 1 ? 1.5 : previewSpeed === 1.5 ? 2 : 1;
      speedBtn.textContent = `${previewSpeed}x`;
      if (previewAudio) previewAudio.playbackRate = previewSpeed;
    });
    waveEl.addEventListener('click', (e) => {
      const audio = ensureAudio();
      const r = waveEl.getBoundingClientRect();
      const ratio = clamp((e.clientX - r.left) / Math.max(1, r.width), 0, 1);
      const dur = Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : recording.durationMs / 1000;
      try { audio.currentTime = ratio * dur; } catch { /* ignore */ }
      paintPreview(ratio, !audio.paused);
    });
    uiHost.querySelector('[data-vp-discard]').addEventListener('click', () => discardPreview());
    uiHost.querySelector('[data-vp-send]').addEventListener('click', () => sendPreview());
  }

  function discardPreview() {
    stopPreviewAudio();
    if (recording?.url) URL.revokeObjectURL(recording.url);
    recording = null;
    state = 'idle';
    showUi('idle');
  }

  function sendPreview() {
    if (!recording) return;
    stopPreviewAudio();
    const rec = recording;
    recording = null;
    state = 'idle';
    showUi('idle');
    onRecorded(rec);
  }

  /* ---------- pointer / keyboard handling on the mic button ---------- */
  function onPointerDown(e) {
    if (e.button !== undefined && e.button !== 0) return;
    if (state === 'preview') return;
    if (state !== 'idle') return;
    e.preventDefault();
    pressed = true;
    locked = false;
    cancelArmed = false;
    pointerId = e.pointerId;
    startX = e.clientX;
    try { micBtn.setPointerCapture(e.pointerId); } catch { /* ignore */ }
    startRecording();
  }

  function onPointerMove(e) {
    if (state !== 'recording' || locked || pointerId !== e.pointerId) return;
    const dx = e.clientX - startX;
    const armed = dx < -CANCEL_PX;
    if (armed !== cancelArmed) {
      cancelArmed = armed;
      const bar = uiHost.querySelector('[data-rec-bar]');
      if (bar) bar.classList.toggle('cancel-armed', armed);
      const hint = uiHost.querySelector('[data-rec-hint]');
      if (hint) hint.textContent = armed ? 'Release to cancel' : 'Slide left to cancel';
    }
  }

  function onPointerUp(e) {
    if (pointerId !== null && e.pointerId !== undefined && e.pointerId !== pointerId) return;
    pressed = false;
    if (state === 'starting') return; // startRecording will see pressed=false and abort
    if (state === 'recording' && !locked) {
      if (cancelArmed) cancelRecording();
      else stopRecording();
    }
    try {
      if (pointerId !== null && micBtn.hasPointerCapture && micBtn.hasPointerCapture(pointerId)) micBtn.releasePointerCapture(pointerId);
    } catch { /* ignore */ }
  }

  function onPointerCancel() {
    pressed = false;
    if (state === 'recording' && !locked) cancelRecording();
  }

  function onKeyDown(e) {
    if (e.key !== ' ' && e.key !== 'Enter') return;
    if (state === 'preview') return;
    e.preventDefault();
    if (state === 'idle') {
      pressed = true;
      locked = true; // keyboard recording is hands-free
      startRecording().then(() => {
        if (state === 'recording') {
          locked = true;
          micBtn.classList.add('locked');
          renderRecBar();
        }
      });
    } else if (state === 'recording') {
      stopRecording();
    }
  }

  micBtn.addEventListener('pointerdown', onPointerDown);
  micBtn.addEventListener('pointermove', onPointerMove);
  micBtn.addEventListener('pointerup', onPointerUp);
  micBtn.addEventListener('pointercancel', onPointerCancel);
  micBtn.addEventListener('keydown', onKeyDown);
  micBtn.addEventListener('contextmenu', (e) => e.preventDefault());

  showUi('idle');

  return {
    destroy() {
      clearTimers();
      stopAnalyser();
      cancelled = true;
      if (recorder && recorder.state !== 'inactive') {
        try { recorder.stop(); } catch { /* ignore */ }
      }
      recorder = null;
      stopPreviewAudio();
      if (recording?.url) URL.revokeObjectURL(recording.url);
      recording = null;
      state = 'idle';
      resetMic();
      micBtn.removeEventListener('pointerdown', onPointerDown);
      micBtn.removeEventListener('pointermove', onPointerMove);
      micBtn.removeEventListener('pointerup', onPointerUp);
      micBtn.removeEventListener('pointercancel', onPointerCancel);
      micBtn.removeEventListener('keydown', onKeyDown);
      uiHost.hidden = true;
      uiHost.innerHTML = '';
    },
    isBusy() {
      return state !== 'idle';
    },
    stopIfRecording() {
      if (state === 'recording') stopRecording();
    }
  };
}

/* ------------------------------------------------------------------ */
/* Voice note bubbles in the message list                              */
/* ------------------------------------------------------------------ */
export function voiceBubbleHtml(m) {
  const src = chatMediaSrc(m);
  const duration = Number(m.duration_ms) || 0;
  const waveform = Array.isArray(m.waveform) && m.waveform.length ? m.waveform : fallbackWaveform(m.id || 'voice', WAVE_BARS);
  if (!src) {
    return `<div class="voice-msg" data-voice-id="${esc(m.id)}" data-src="" data-duration="${duration}" data-waveform="${esc(JSON.stringify(waveform))}">
      <span class="voice-loading">Voice note loading…</span>
    </div>`;
  }
  return `<div class="voice-msg" data-voice-id="${esc(m.id)}" data-src="${esc(src)}" data-duration="${duration}" data-waveform="${esc(JSON.stringify(waveform))}">
    <button class="voice-play" type="button" data-voice-play aria-label="Play voice note">${icon('play', 16)}</button>
    <div class="voice-body">
      <div class="waveform" data-waveform>${waveformBarsHtml(waveform)}</div>
      <div class="voice-meta"><span class="voice-time" data-voice-time>${fmtDuration(duration)}</span></div>
    </div>
    <button class="voice-speed" type="button" data-voice-speed aria-label="Playback speed">1x</button>
  </div>`;
}

/**
 * Wire up play / pause / seek / speed for every `.voice-msg` under `root`.
 * Returns an unbind function. Only one voice note plays at a time.
 */
export function bindVoiceBubbles(root) {
  const players = new Map(); // voiceId -> { audio, speed }
  let current = null; // { id, audio }

  const getBubble = (el) => el.closest('.voice-msg');

  function paint(bubble, audio, playing) {
    const bars = [...bubble.querySelectorAll('[data-waveform] .wave-bar')];
    const dur = Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : (Number(bubble.dataset.duration) || 0) / 1000;
    const progress = dur ? clamp(audio.currentTime / dur, 0, 1) : 0;
    const onCount = Math.round(bars.length * progress);
    bars.forEach((b, i) => b.classList.toggle('on', i < onCount));
    const playBtn = bubble.querySelector('[data-voice-play]');
    if (playBtn) {
      playBtn.innerHTML = icon(playing ? 'pause' : 'play', 16);
      playBtn.setAttribute('aria-label', playing ? 'Pause voice note' : 'Play voice note');
    }
    const timeEl = bubble.querySelector('[data-voice-time]');
    if (timeEl) {
      const totalMs = Number(bubble.dataset.duration) || (Number.isFinite(audio.duration) ? audio.duration * 1000 : 0);
      timeEl.textContent = fmtDuration(playing || audio.currentTime > 0 ? Math.max(0, (dur - audio.currentTime) * 1000) : totalMs);
    }
  }

  function reset(bubble, audio) {
    audio.pause();
    try { audio.currentTime = 0; } catch { /* ignore */ }
    paint(bubble, audio, false);
    const timeEl = bubble.querySelector('[data-voice-time]');
    if (timeEl) timeEl.textContent = fmtDuration(Number(bubble.dataset.duration) || 0);
  }

  function getPlayer(bubble) {
    const id = bubble.dataset.voiceId;
    if (players.has(id)) {
      const existing = players.get(id);
      existing.bubble = bubble; // the list may have been re-rendered
      return existing;
    }
    const audio = new Audio(bubble.dataset.src);
    audio.preload = 'auto';
    const entry = { id, audio, speed: 1, bubble };
    audio.addEventListener('play', () => {
      if (current && current.audio !== audio) {
        const prev = players.get(current.id);
        if (prev) {
          prev.audio.pause();
          paint(prev.bubble, prev.audio, false);
        }
      }
      current = entry;
      paint(entry.bubble, audio, true);
    });
    audio.addEventListener('pause', () => {
      paint(entry.bubble, audio, false);
    });
    audio.addEventListener('timeupdate', () => {
      paint(entry.bubble, audio, !audio.paused);
    });
    audio.addEventListener('ended', () => {
      reset(entry.bubble, audio);
      if (current === entry) current = null;
    });
    audio.addEventListener('error', () => {
      paint(entry.bubble, audio, false);
      const timeEl = entry.bubble.querySelector('[data-voice-time]');
      if (timeEl) timeEl.textContent = 'Unavailable';
    });
    audio.addEventListener('loadedmetadata', () => {
      const b = entry.bubble;
      if (!Number(b.dataset.duration) && Number.isFinite(audio.duration)) {
        b.dataset.duration = String(Math.round(audio.duration * 1000));
        const timeEl = b.querySelector('[data-voice-time]');
        if (timeEl && !audio.paused) timeEl.textContent = fmtDuration(audio.duration * 1000);
      }
    });
    players.set(id, entry);
    return entry;
  }

  async function onClick(e) {
    const bubble = getBubble(e.target);
    if (!bubble) return;
    const src = bubble.dataset.src;
    if (!src) return;

    if (e.target.closest('[data-voice-speed]')) {
      const player = getPlayer(bubble);
      player.speed = player.speed === 1 ? 1.5 : player.speed === 1.5 ? 2 : 1;
      player.audio.playbackRate = player.speed;
      const btn = bubble.querySelector('[data-voice-speed]');
      if (btn) btn.textContent = `${player.speed}x`;
      return;
    }

    if (e.target.closest('[data-voice-play]')) {
      const player = getPlayer(bubble);
      if (player.audio.paused) {
        try {
          player.audio.playbackRate = player.speed;
          await player.audio.play();
        } catch (err) {
          console.warn('[voice] play failed', err);
        }
      } else {
        player.audio.pause();
      }
      return;
    }

    if (e.target.closest('[data-waveform]')) {
      const player = getPlayer(bubble);
      const wave = e.target.closest('[data-waveform]');
      const r = wave.getBoundingClientRect();
      const ratio = clamp((e.clientX - r.left) / Math.max(1, r.width), 0, 1);
      const totalSec = Number.isFinite(player.audio.duration) && player.audio.duration > 0
        ? player.audio.duration
        : (Number(bubble.dataset.duration) || 0) / 1000;
      if (totalSec > 0) {
        try { player.audio.currentTime = ratio * totalSec; } catch { /* ignore */ }
        paint(bubble, player.audio, !player.audio.paused);
      }
    }
  }

  root.addEventListener('click', onClick);
  return () => {
    root.removeEventListener('click', onClick);
    for (const p of players.values()) {
      try { p.audio.pause(); } catch { /* ignore */ }
    }
    players.clear();
    current = null;
  };
}
