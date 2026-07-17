import {
  buildDemoRallies,
  clamp,
  detectRallies,
  formatDuration,
  formatTime,
  mergeRallyIntervals,
  percentile,
} from "./detector.js";
import { chooseMimeType, downloadBlob, exportRallies } from "./exporter.js";

const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];

const refs = {
  uploadView: $("#upload-view"),
  analysisView: $("#analysis-view"),
  editorView: $("#editor-view"),
  dropzone: $("#dropzone"),
  fileReady: $("#file-ready"),
  fileInput: $("#video-input"),
  fileName: $("#file-name"),
  fileDetails: $("#file-details"),
  fileThumbVideo: $("#file-thumb-video"),
  analyzeButton: $("#analyze-button"),
  changeFileButton: $("#change-file-button"),
  sampleButton: $("#sample-button"),
  howButton: $("#how-button"),
  brandButton: $("#brand-button"),
  newVideoButton: $("#new-video-button"),
  editorBack: $("#editor-back"),
  cancelAnalysis: $("#cancel-analysis"),
  analysisVideo: $("#analysis-video"),
  analysisPlaceholder: $("#analysis-placeholder"),
  analysisFileName: $("#analysis-file-name"),
  analysisFileMeta: $("#analysis-file-meta"),
  analysisDescription: $("#analysis-description"),
  progressRing: $("#progress-ring"),
  progressValue: $("#progress-value"),
  reviewVideo: $("#review-video"),
  editorDemo: $("#editor-demo"),
  editorTitle: $("#editor-title"),
  videoShell: $("#video-shell"),
  bigPlay: $("#big-play"),
  transportPlay: $("#transport-play"),
  playerSeek: $("#player-seek"),
  currentTime: $("#current-time"),
  totalTime: $("#total-time"),
  muteButton: $("#mute-button"),
  fullscreenButton: $("#fullscreen-button"),
  playAllButton: $("#play-all-button"),
  rallyNow: $("#rally-now"),
  timeline: $("#rally-timeline"),
  timelineTrack: $("#timeline-track"),
  timelinePlayhead: $("#timeline-playhead"),
  timelineTicks: $("#timeline-ticks"),
  rallyList: $("#rally-list"),
  panelCount: $("#panel-count"),
  headerRallyCount: $("#header-rally-count"),
  headerActionTime: $("#header-action-time"),
  headerSaved: $("#header-saved"),
  metricOriginal: $("#metric-original"),
  metricCut: $("#metric-cut"),
  insightTitle: $("#insight-title"),
  insightCopy: $("#insight-copy"),
  dockSummary: $("#dock-summary"),
  exportButton: $("#export-button"),
  addRallyButton: $("#add-rally-button"),
  toggleAllButton: $("#toggle-all-button"),
  sensitivitySelect: $("#sensitivity-select"),
  exportDialog: $("#export-dialog"),
  exportClose: $("#export-close"),
  exportConfig: $("#export-config"),
  exportProgress: $("#export-progress"),
  exportSuccess: $("#export-success"),
  exportSummaryCopy: $("#export-summary-copy"),
  qualitySelect: $("#quality-select"),
  audioToggle: $("#audio-toggle"),
  exportFilename: $("#export-filename"),
  fileExtension: $("#file-extension"),
  startExportButton: $("#start-export-button"),
  exportProgressValue: $("#export-progress-value"),
  exportProgressBar: $("#export-progress-bar"),
  exportPhaseTitle: $("#export-phase-title"),
  exportPhaseCopy: $("#export-phase-copy"),
  cancelExportButton: $("#cancel-export-button"),
  successFilename: $("#success-filename"),
  successSize: $("#success-size"),
  downloadExportButton: $("#download-export-button"),
  exportDoneButton: $("#export-done-button"),
  segmentDialog: $("#segment-dialog"),
  segmentClose: $("#segment-close"),
  segmentForm: $("#segment-form"),
  segmentStart: $("#segment-start"),
  segmentEnd: $("#segment-end"),
  segmentError: $("#segment-error"),
  toast: $("#toast"),
  toastMessage: $("#toast-message"),
};

const state = {
  view: "upload",
  file: null,
  sourceUrl: "",
  duration: 0,
  samples: [],
  rallies: [],
  currentRally: 0,
  playbackRally: 0,
  mode: "cut",
  demo: false,
  demoTime: 0,
  demoTimer: null,
  analysisToken: null,
  fileSelectionId: 0,
  sensitivity: "balanced",
  rallyOverrides: [],
  exportedBlob: null,
  exportedFilename: "",
  exporting: false,
  exportController: null,
  toastTimer: null,
};

const sensitivityOptions = {
  more: { threshold: 0.42, gapBridge: 2.7, preRoll: 1.25, postRoll: 1.1, minDuration: 1.7 },
  balanced: { threshold: 0.53, gapBridge: 2.35, preRoll: 1.05, postRoll: 0.95, minDuration: 1.9 },
  fewer: { threshold: 0.66, gapBridge: 1.9, preRoll: 0.9, postRoll: 0.8, minDuration: 2.1 },
};

function formatBytes(bytes) {
  const size = Math.max(0, Number(bytes) || 0);
  if (size < 1024) return `${size} B`;
  if (size < 1024 ** 2) return `${(size / 1024).toFixed(1)} KB`;
  if (size < 1024 ** 3) return `${(size / 1024 ** 2).toFixed(1)} MB`;
  return `${(size / 1024 ** 3).toFixed(1)} GB`;
}

function titleFromFilename(filename) {
  const base = String(filename || "Untitled match").replace(/\.[^.]+$/, "");
  return base
    .replace(/[_-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/\b\w/g, (letter) => letter.toUpperCase()) || "Untitled match";
}

function slugify(value) {
  return String(value || "table-tennis-rallies")
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "") || "table-tennis-rallies";
}

function plural(count, word) {
  return `${count} ${word}${count === 1 ? "" : "s"}`;
}

function nextPaint() {
  return new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
}

function sleep(milliseconds) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

function setView(name) {
  const previousView = state.view;
  state.view = name;
  const views = { upload: refs.uploadView, analysis: refs.analysisView, editor: refs.editorView };
  for (const [viewName, element] of Object.entries(views)) {
    const active = viewName === name;
    element.hidden = !active;
    element.classList.toggle("is-active", active);
  }

  $$(".home-only").forEach((element) => { element.hidden = name !== "upload"; });
  $$(".editor-only").forEach((element) => { element.hidden = name !== "editor"; });
  window.scrollTo({ top: 0, behavior: "instant" });
  const heading = name === "upload" ? $("#hero-title") : name === "analysis" ? $("#analysis-title") : refs.editorTitle;
  if (heading && previousView !== name) requestAnimationFrame(() => heading.focus({ preventScroll: true }));
}

function showToast(message, kind = "success") {
  clearTimeout(state.toastTimer);
  refs.toastMessage.textContent = message;
  refs.toast.dataset.kind = kind;
  refs.toast.classList.add("is-visible");
  state.toastTimer = setTimeout(() => refs.toast.classList.remove("is-visible"), 3400);
}

function waitForMedia(video, eventName = "loadedmetadata", { timeout = 20000, isCancelled } = {}) {
  if (isCancelled?.()) return Promise.reject(new DOMException("Media loading cancelled", "AbortError"));
  if (eventName === "loadedmetadata" && video.readyState >= 1) return Promise.resolve();
  if (eventName === "loadeddata" && video.readyState >= 2) return Promise.resolve();

  return new Promise((resolve, reject) => {
    let timeoutId;
    let cancellationPoll;
    const cleanup = () => {
      clearTimeout(timeoutId);
      clearInterval(cancellationPoll);
      video.removeEventListener(eventName, onReady);
      video.removeEventListener("error", onError);
    };
    const onReady = () => { cleanup(); resolve(); };
    const onError = () => { cleanup(); reject(new Error("This browser could not read the video.")); };
    video.addEventListener(eventName, onReady, { once: true });
    video.addEventListener("error", onError, { once: true });
    timeoutId = setTimeout(() => {
      cleanup();
      reject(new Error("Timed out while opening the video."));
    }, timeout);
    if (isCancelled) {
      cancellationPoll = setInterval(() => {
        if (!isCancelled()) return;
        cleanup();
        reject(new DOMException("Media loading cancelled", "AbortError"));
      }, 100);
    }
  });
}

function isVideoFile(file) {
  if (!file) return false;
  return file.type.startsWith("video/") || /\.(mp4|mov|m4v|webm|avi)$/i.test(file.name);
}

async function selectFile(file) {
  if (!isVideoFile(file)) {
    showToast("Choose an MP4, MOV, or WebM video.", "error");
    return;
  }

  pausePlayback();
  const selectionId = ++state.fileSelectionId;
  if (state.sourceUrl) URL.revokeObjectURL(state.sourceUrl);
  state.file = null;
  state.sourceUrl = "";
  state.duration = 0;
  refs.dropzone.hidden = false;
  refs.fileReady.hidden = true;
  const sourceUrl = URL.createObjectURL(file);

  try {
    refs.fileThumbVideo.src = sourceUrl;
    refs.fileThumbVideo.load();
    await waitForMedia(refs.fileThumbVideo, "loadedmetadata", {
      isCancelled: () => selectionId !== state.fileSelectionId,
    });
    if (selectionId !== state.fileSelectionId) {
      URL.revokeObjectURL(sourceUrl);
      return;
    }
    if (!Number.isFinite(refs.fileThumbVideo.duration) || refs.fileThumbVideo.duration <= 0) {
      throw new Error("The video duration could not be read.");
    }
    if (refs.fileThumbVideo.duration > 90 * 60) {
      throw new Error("Choose a match that is 90 minutes or shorter.");
    }

    state.file = file;
    state.sourceUrl = sourceUrl;
    state.duration = refs.fileThumbVideo.duration;
    state.demo = false;
    refs.fileName.textContent = file.name;
    refs.fileDetails.textContent = `${formatTime(state.duration)} · ${formatBytes(file.size)} · Ready to analyze`;
    refs.dropzone.hidden = true;
    refs.fileReady.hidden = false;

    const thumbnailTime = Math.min(Math.max(state.duration * 0.08, 0.1), 4);
    try { refs.fileThumbVideo.currentTime = thumbnailTime; } catch { /* thumbnail is optional */ }
  } catch (error) {
    URL.revokeObjectURL(sourceUrl);
    if (selectionId !== state.fileSelectionId) return;
    refs.fileThumbVideo.removeAttribute("src");
    refs.fileThumbVideo.load();
    showToast(error.message || "Could not open that video.", "error");
  }
}

function openFilePicker() {
  refs.fileInput.value = "";
  refs.fileInput.click();
}

function clearMediaElement(video) {
  video.pause();
  video.removeAttribute("src");
  video.load();
}

function resetApp({ keepSelectedFile = false } = {}) {
  state.fileSelectionId += 1;
  if (state.analysisToken) state.analysisToken.cancelled = true;
  state.exportController?.abort();
  state.analysisToken = null;
  pausePlayback();
  refs.exportDialog.open && refs.exportDialog.close();
  refs.segmentDialog.open && refs.segmentDialog.close();
  document.body.classList.remove("is-modal-open");
  refs.videoShell.classList.remove("is-muted");

  state.samples = [];
  state.rallies = [];
  state.currentRally = 0;
  state.playbackRally = 0;
  state.mode = "cut";
  state.demo = false;
  state.demoTime = 0;
  state.exportedBlob = null;
  state.exportedFilename = "";
  state.exporting = false;
  state.exportController = null;
  state.rallyOverrides = [];

  clearMediaElement(refs.reviewVideo);
  clearMediaElement(refs.analysisVideo);
  refs.analysisPlaceholder.hidden = false;

  if (!keepSelectedFile) {
    if (state.sourceUrl) URL.revokeObjectURL(state.sourceUrl);
    state.file = null;
    state.sourceUrl = "";
    state.duration = 0;
    refs.dropzone.hidden = false;
    refs.fileReady.hidden = true;
    clearMediaElement(refs.fileThumbVideo);
  }

  setView("upload");
}

function setAnalysisProgress(percent, phase, detail) {
  const progress = clamp(percent, 0, 100);
  refs.progressValue.textContent = `${Math.round(progress)}%`;
  refs.progressRing.style.setProperty("--progress", `${progress * 3.6}deg`);
  refs.progressRing.setAttribute("aria-valuenow", String(Math.round(progress)));
  refs.analysisFileMeta.textContent = detail || "Analyzing locally";

  const phases = ["prepare", "audio", "motion", "cuts"];
  const currentIndex = Math.max(0, phases.indexOf(phase));
  $$(".phase", $("#phase-list")).forEach((element, index) => {
    element.classList.toggle("is-active", index === currentIndex);
    element.classList.toggle("is-done", index < currentIndex || progress === 100);
  });

  const descriptions = {
    prepare: "Reading timing, orientation, and video frames.",
    audio: "Listening for the sharp rhythm of paddle and table contact.",
    motion: "Mapping changes around the table and both players.",
    cuts: "Grouping activity into points and adding safe cut handles.",
  };
  const description = descriptions[phase] || descriptions.prepare;
  if (refs.analysisDescription.textContent !== description) refs.analysisDescription.textContent = description;
}

function throwIfCancelled(token) {
  if (token.cancelled || state.analysisToken !== token) {
    throw new DOMException("Analysis cancelled", "AbortError");
  }
}

async function extractAudioScores(file, duration, token) {
  const AudioContextClass = window.AudioContext || window.webkitAudioContext;
  if (!AudioContextClass || file.size > 220 * 1024 ** 2) return [];

  let context;
  try {
    context = new AudioContextClass();
    const bytes = await file.arrayBuffer();
    throwIfCancelled(token);
    const audio = await context.decodeAudioData(bytes);
    throwIfCancelled(token);

    const channel = audio.getChannelData(0);
    const sampleRate = audio.sampleRate;
    const windowSeconds = duration > 45 * 60 ? 0.65 : 0.45;
    const windowSamples = Math.max(1, Math.floor(sampleRate * windowSeconds));
    const stride = Math.max(1, Math.floor(sampleRate / 8000));
    const raw = [];

    for (let offset = 0; offset < channel.length; offset += windowSamples) {
      let peak = 0;
      let sumSquares = 0;
      let count = 0;
      for (let index = offset; index < Math.min(channel.length, offset + windowSamples); index += stride) {
        const absolute = Math.abs(channel[index]);
        peak = Math.max(peak, absolute);
        sumSquares += absolute * absolute;
        count += 1;
      }
      const rms = Math.sqrt(sumSquares / Math.max(1, count));
      const crest = peak / Math.max(rms, 0.00001);
      raw.push({
        time: Math.min(duration, (offset + windowSamples * 0.5) / sampleRate),
        peak,
        rms,
        crest,
      });
      if (raw.length % 180 === 0) {
        throwIfCancelled(token);
        await new Promise((resolve) => setTimeout(resolve, 0));
      }
    }

    const peaks = raw.map((sample) => sample.peak);
    const rmsValues = raw.map((sample) => sample.rms);
    const crests = raw.map((sample) => sample.crest);
    const peakFloor = percentile(peaks, 0.52);
    const peakHigh = Math.max(peakFloor + 0.0001, percentile(peaks, 0.94));
    const rmsFloor = percentile(rmsValues, 0.4);
    const rmsHigh = Math.max(rmsFloor + 0.0001, percentile(rmsValues, 0.9));
    const crestFloor = percentile(crests, 0.5);
    const crestHigh = Math.max(crestFloor + 0.001, percentile(crests, 0.92));

    return raw.map((sample) => {
      const transient = clamp((sample.crest - crestFloor) / (crestHigh - crestFloor), 0, 1);
      const impact = clamp((sample.peak - peakFloor) / (peakHigh - peakFloor), 0, 1);
      const presence = clamp((sample.rms - rmsFloor) / (rmsHigh - rmsFloor), 0, 1);
      return { time: sample.time, score: clamp(transient * 0.45 + impact * 0.4 + presence * 0.15, 0, 1) };
    });
  } catch (error) {
    if (error.name === "AbortError") throw error;
    return [];
  } finally {
    try { await context?.close(); } catch { /* no-op */ }
  }
}

function seekVideo(video, time) {
  if (Math.abs(video.currentTime - time) < 0.03 && video.readyState >= 2) return Promise.resolve();
  return new Promise((resolve, reject) => {
    let timeout;
    const cleanup = () => {
      clearTimeout(timeout);
      video.removeEventListener("seeked", onSeeked);
      video.removeEventListener("error", onError);
    };
    const onSeeked = () => { cleanup(); resolve(); };
    const onError = () => { cleanup(); reject(new Error("A frame could not be decoded.")); };
    timeout = setTimeout(() => { cleanup(); resolve(); }, 6000);
    video.addEventListener("seeked", onSeeked, { once: true });
    video.addEventListener("error", onError, { once: true });
    try { video.currentTime = clamp(time, 0, Math.max(0, video.duration - 0.05)); }
    catch (error) { cleanup(); reject(error); }
  });
}

async function extractMotionScores(video, duration, token, onProgress) {
  await waitForMedia(video, "loadeddata", {
    isCancelled: () => token.cancelled || state.analysisToken !== token,
  });
  const canvas = document.createElement("canvas");
  canvas.width = 112;
  canvas.height = 64;
  const context = canvas.getContext("2d", { willReadFrequently: true, alpha: false });
  if (!context) return [];

  const sampleCount = Math.round(clamp(duration / 7, 28, 105));
  const scores = [];
  let previous = null;

  for (let index = 0; index < sampleCount; index += 1) {
    throwIfCancelled(token);
    const time = sampleCount === 1 ? 0 : (duration - 0.1) * (index / (sampleCount - 1));
    await seekVideo(video, time);
    context.drawImage(video, 0, 0, canvas.width, canvas.height);
    const pixels = context.getImageData(0, 0, canvas.width, canvas.height).data;
    const luminance = new Uint8Array(canvas.width * canvas.height);
    for (let pixel = 0, output = 0; pixel < pixels.length; pixel += 4, output += 1) {
      luminance[output] = Math.round(pixels[pixel] * 0.299 + pixels[pixel + 1] * 0.587 + pixels[pixel + 2] * 0.114);
    }

    if (previous) {
      let difference = 0;
      let measured = 0;
      for (let pixel = 0; pixel < luminance.length; pixel += 3) {
        difference += Math.abs(luminance[pixel] - previous[pixel]);
        measured += 1;
      }
      scores.push({ time, raw: difference / Math.max(1, measured) / 255 });
    }
    previous = luminance;
    onProgress?.((index + 1) / sampleCount);
  }

  if (!scores.length) return [];
  const values = scores.map((sample) => sample.raw);
  const floor = percentile(values, 0.25);
  const high = Math.max(floor + 0.0001, percentile(values, 0.88));
  return scores.map((sample) => ({
    time: sample.time,
    score: clamp((sample.raw - floor) / (high - floor), 0, 1),
  }));
}

async function extractStreamingActivityScores(sourceUrl, duration, token, onProgress) {
  const host = document.createElement("div");
  const video = document.createElement("video");
  const canvas = document.createElement("canvas");
  host.style.cssText = "position:fixed;left:-10000px;top:0;width:2px;height:2px;overflow:hidden;opacity:0;pointer-events:none";
  video.preload = "auto";
  video.playsInline = true;
  video.setAttribute("playsinline", "");
  host.append(video, canvas);
  document.body.appendChild(host);

  canvas.width = 112;
  canvas.height = 64;
  const context = canvas.getContext("2d", { willReadFrequently: true, alpha: false });
  if (!context) {
    host.remove();
    return [];
  }

  let audioContext;
  let mediaSource;
  let analyser;
  let silentGain;
  let timer;
  const rawMotion = [];
  const rawAudio = [];
  let previousPixels = null;
  let lastCapturedTime = -Infinity;

  try {
    video.src = sourceUrl;
    video.load();
    await waitForMedia(video, "loadeddata", {
      isCancelled: () => token.cancelled || state.analysisToken !== token,
    });
    throwIfCancelled(token);
    await seekVideo(video, 0);

    const AudioContextClass = window.AudioContext || window.webkitAudioContext;
    if (AudioContextClass) {
      try {
        audioContext = new AudioContextClass();
        mediaSource = audioContext.createMediaElementSource(video);
        analyser = audioContext.createAnalyser();
        analyser.fftSize = 2048;
        analyser.smoothingTimeConstant = 0;
        silentGain = audioContext.createGain();
        silentGain.gain.value = 0;
        mediaSource.connect(analyser);
        analyser.connect(silentGain);
        silentGain.connect(audioContext.destination);
        await Promise.race([audioContext.resume(), sleep(800)]);
        if (audioContext.state !== "running") throw new Error("Audio analysis is suspended.");
        video.muted = false;
      } catch {
        analyser = null;
        video.muted = true;
      }
    } else {
      video.muted = true;
    }

    try {
      if ("preservesPitch" in video) video.preservesPitch = false;
      if ("webkitPreservesPitch" in video) video.webkitPreservesPitch = false;
    } catch { /* pitch correction is optional for a silent analysis pass */ }

    const audioBuffer = analyser ? new Float32Array(analyser.fftSize) : null;
    await new Promise((resolve, reject) => {
      let lastAdvancedAt = performance.now();
      let lastObservedTime = video.currentTime;
      const finish = (error) => {
        clearInterval(timer);
        video.removeEventListener("ended", onEnded);
        video.removeEventListener("error", onError);
        error ? reject(error) : resolve();
      };
      const onEnded = () => finish();
      const onError = () => finish(new Error("The optimized scan could not decode the video."));

      video.addEventListener("ended", onEnded, { once: true });
      video.addEventListener("error", onError, { once: true });
      timer = setInterval(() => {
        try {
          throwIfCancelled(token);
          const time = video.currentTime;
          if (time > lastObservedTime + 0.01) {
            lastObservedTime = time;
            lastAdvancedAt = performance.now();
          } else if (performance.now() - lastAdvancedAt > 15000) {
            finish(new Error("Video decoding stalled during analysis."));
            return;
          }

          if (time - lastCapturedTime >= 0.36 || video.ended) {
            context.drawImage(video, 0, 0, canvas.width, canvas.height);
            const pixels = context.getImageData(0, 0, canvas.width, canvas.height).data;
            const luminance = new Uint8Array(canvas.width * canvas.height);
            for (let pixel = 0, output = 0; pixel < pixels.length; pixel += 4, output += 1) {
              luminance[output] = Math.round(pixels[pixel] * 0.299 + pixels[pixel + 1] * 0.587 + pixels[pixel + 2] * 0.114);
            }

            if (previousPixels) {
              let difference = 0;
              let measured = 0;
              for (let pixel = 0; pixel < luminance.length; pixel += 3) {
                difference += Math.abs(luminance[pixel] - previousPixels[pixel]);
                measured += 1;
              }
              rawMotion.push({ time, raw: difference / Math.max(1, measured) / 255 });
            }
            previousPixels = luminance;

            if (analyser && audioBuffer) {
              try {
                analyser.getFloatTimeDomainData(audioBuffer);
                let peak = 0;
                let sumSquares = 0;
                for (const value of audioBuffer) {
                  const absolute = Math.abs(value);
                  peak = Math.max(peak, absolute);
                  sumSquares += value * value;
                }
                const rms = Math.sqrt(sumSquares / audioBuffer.length);
                rawAudio.push({ time, peak, rms, crest: peak / Math.max(rms, 0.00001) });
              } catch {
                analyser = null;
              }
            }

            lastCapturedTime = time;
            onProgress?.(clamp(time / duration, 0, 1));
          }

          if (video.ended || time >= duration - 0.08) finish();
        } catch (error) {
          finish(error);
        }
      }, 40);

      const tryPlaybackRates = async (rates) => {
        let playbackError;
        for (const candidate of rates) {
          try {
            video.playbackRate = candidate;
            video.defaultPlaybackRate = candidate;
            await video.play();
            return null;
          } catch (error) {
            playbackError = error;
          }
        }
        return playbackError || new Error("The optimized scan could not start playback.");
      };

      (async () => {
        let playbackError = await tryPlaybackRates(analyser ? [4, 3, 2, 1] : [12, 8, 4, 2, 1]);
        if (playbackError && analyser) {
          analyser = null;
          video.muted = true;
          playbackError = await tryPlaybackRates([12, 8, 4, 2, 1]);
        }
        if (playbackError) finish(playbackError);
      })();
    });

    const motionValues = rawMotion.map((sample) => sample.raw);
    const motionFloor = percentile(motionValues, 0.25);
    const motionHigh = Math.max(motionFloor + 0.0001, percentile(motionValues, 0.88));
    const motion = rawMotion.map((sample) => ({
      time: sample.time,
      score: clamp((sample.raw - motionFloor) / (motionHigh - motionFloor), 0, 1),
    }));

    let audio = [];
    if (rawAudio.some((sample) => sample.peak > 0.00001)) {
      const peaks = rawAudio.map((sample) => sample.peak);
      const rmsValues = rawAudio.map((sample) => sample.rms);
      const crests = rawAudio.map((sample) => sample.crest);
      const peakFloor = percentile(peaks, 0.52);
      const peakHigh = Math.max(peakFloor + 0.0001, percentile(peaks, 0.94));
      const rmsFloor = percentile(rmsValues, 0.4);
      const rmsHigh = Math.max(rmsFloor + 0.0001, percentile(rmsValues, 0.9));
      const crestFloor = percentile(crests, 0.5);
      const crestHigh = Math.max(crestFloor + 0.001, percentile(crests, 0.92));
      audio = rawAudio.map((sample) => ({
        time: sample.time,
        score: clamp(
          clamp((sample.crest - crestFloor) / (crestHigh - crestFloor), 0, 1) * 0.45 +
          clamp((sample.peak - peakFloor) / (peakHigh - peakFloor), 0, 1) * 0.4 +
          clamp((sample.rms - rmsFloor) / (rmsHigh - rmsFloor), 0, 1) * 0.15,
          0,
          1,
        ),
      }));
    }

    return combineActivityScores(audio, motion);
  } finally {
    clearInterval(timer);
    video.pause();
    try { mediaSource?.disconnect(); } catch { /* no-op */ }
    try { analyser?.disconnect(); } catch { /* no-op */ }
    try { silentGain?.disconnect(); } catch { /* no-op */ }
    try { await audioContext?.close(); } catch { /* no-op */ }
    video.removeAttribute("src");
    video.load();
    host.remove();
  }
}

function nearestMotionScore(motion, time, pointer) {
  while (pointer.index < motion.length - 1 && motion[pointer.index + 1].time <= time) pointer.index += 1;
  const left = motion[pointer.index];
  const right = motion[Math.min(pointer.index + 1, motion.length - 1)];
  if (!left) return 0;
  if (!right || right.time === left.time) return left.score;
  const amount = clamp((time - left.time) / (right.time - left.time), 0, 1);
  return left.score * (1 - amount) + right.score * amount;
}

function combineActivityScores(audio, motion) {
  if (audio.length) {
    const pointer = { index: 0 };
    return audio.map((sample) => ({
      time: sample.time,
      score: clamp(sample.score * 0.82 + nearestMotionScore(motion, sample.time, pointer) * 0.18, 0, 1),
    }));
  }
  return motion;
}

function hasUsefulActivityScores(samples) {
  if (!Array.isArray(samples) || samples.length < 3) return false;
  const values = samples.map((sample) => Number(sample.score) || 0);
  return Math.max(...values) > 0.2 && Math.max(...values) - percentile(values, 0.5) > 0.12;
}

function fallbackRallies(samples, duration) {
  if (duration <= 2) return [];
  const candidates = [...samples].sort((a, b) => b.score - a.score);
  const targetCount = Math.round(clamp(duration / 75, 1, 16));
  const selected = [];
  for (const candidate of candidates) {
    if (selected.every((item) => Math.abs(item.time - candidate.time) > 8)) selected.push(candidate);
    if (selected.length >= targetCount) break;
  }
  if (!selected.length) selected.push({ time: duration / 2, score: 0.4 });

  return selected
    .sort((a, b) => a.time - b.time)
    .map((sample, index) => {
      const start = clamp(sample.time - 2.1, 0, duration);
      const end = clamp(sample.time + 3.7, 0, duration);
      return {
        id: `suggested-${index}-${Math.round(start * 10)}`,
        start,
        end,
        duration: end - start,
        confidence: 0.48,
        peakScore: sample.score,
        sampleCount: 1,
      };
    });
}

function detectCurrentRallies() {
  const options = sensitivityOptions[state.sensitivity] || sensitivityOptions.balanced;
  let rallies = detectRallies(state.samples, state.duration, { ...options, maxDuration: 38 });
  if (!rallies.length) rallies = fallbackRallies(state.samples, state.duration);
  return rallies.map((rally) => ({
    ...rally,
    anchorStart: rally.start,
    anchorEnd: rally.end,
    included: true,
  }));
}

function intervalSimilarity(first, second) {
  const overlap = Math.max(0, Math.min(first.end, second.end) - Math.max(first.start, second.start));
  const shorter = Math.max(0.001, Math.min(first.end - first.start, second.end - second.start));
  const centerDistance = Math.abs((first.start + first.end - second.start - second.end) / 2);
  const overlapScore = overlap / shorter;
  return overlapScore > 0 ? overlapScore : Math.max(0, 1 - centerDistance / 5) * 0.45;
}

function recordRallyOverride(rally, { deleted = false } = {}) {
  if (!rally || rally.manual) return;
  const anchorStart = rally.anchorStart ?? rally.start;
  const anchorEnd = rally.anchorEnd ?? rally.end;
  const override = {
    id: rally.id,
    anchorStart,
    anchorEnd,
    start: rally.start,
    end: rally.end,
    included: rally.included !== false,
    edited: Boolean(rally.edited),
    deleted,
  };
  let index = state.rallyOverrides.findIndex((candidate) => candidate.id === override.id);
  if (index < 0) {
    index = state.rallyOverrides.findIndex((candidate) => intervalSimilarity(
      { start: anchorStart, end: anchorEnd },
      { start: candidate.anchorStart, end: candidate.anchorEnd },
    ) > 0.78);
  }
  if (index >= 0) state.rallyOverrides[index] = override;
  else state.rallyOverrides.push(override);
}

function storedOverrideFor(rally) {
  const direct = state.rallyOverrides.find((candidate) => candidate.id === rally.id);
  if (direct) return direct;
  const anchor = { start: rally.anchorStart ?? rally.start, end: rally.anchorEnd ?? rally.end };
  let best = null;
  let bestScore = 0;
  for (const candidate of state.rallyOverrides) {
    const score = intervalSimilarity(anchor, { start: candidate.anchorStart, end: candidate.anchorEnd });
    if (score > bestScore) {
      best = candidate;
      bestScore = score;
    }
  }
  return bestScore > 0.5 ? best : null;
}

function reconcileRallies(nextRallies, previousRallies) {
  const previousDetected = previousRallies.filter((rally) => !rally.manual);
  const manual = previousRallies.filter((rally) => rally.manual);
  const used = new Set();

  const reconciled = nextRallies.map((rally) => {
    let matchIndex = previousDetected.findIndex((candidate, index) => !used.has(index) && candidate.id === rally.id);
    if (matchIndex < 0) {
      let bestScore = 0;
      previousDetected.forEach((candidate, index) => {
        if (used.has(index)) return;
        const score = intervalSimilarity(rally, candidate);
        if (score > bestScore) {
          bestScore = score;
          matchIndex = index;
        }
      });
      if (bestScore < 0.42) matchIndex = -1;
    }

    if (matchIndex < 0) return rally;
    used.add(matchIndex);
    const previous = previousDetected[matchIndex];
    const result = { ...rally, included: previous.included !== false };
    if (previous.edited) {
      result.start = previous.start;
      result.end = previous.end;
      result.duration = previous.end - previous.start;
      result.edited = true;
    }
    return result;
  });

  const withStoredOverrides = reconciled.flatMap((rally) => {
    const override = storedOverrideFor(rally);
    if (!override) return [rally];
    if (override.deleted) return [];
    const result = { ...rally, included: override.included };
    if (override.edited) {
      result.start = override.start;
      result.end = override.end;
      result.duration = override.end - override.start;
      result.edited = true;
    }
    return [result];
  });

  return [...withStoredOverrides, ...manual].sort((a, b) => a.start - b.start || a.end - b.end);
}

async function startAnalysis() {
  if (!state.file || !state.sourceUrl) return;
  const token = { cancelled: false };
  state.analysisToken = token;
  state.rallyOverrides = [];
  state.sensitivity = "balanced";
  refs.sensitivitySelect.value = "balanced";
  refs.analysisFileName.textContent = state.file.name;
  refs.analysisFileMeta.textContent = `${formatTime(state.duration)} · ${formatBytes(state.file.size)}`;
  refs.analysisPlaceholder.hidden = true;
  refs.analysisVideo.src = state.sourceUrl;
  refs.analysisVideo.load();
  setAnalysisProgress(2, "prepare", "Reading video metadata");
  setView("analysis");

  try {
    await nextPaint();
    await sleep(180);
    throwIfCancelled(token);
    setAnalysisProgress(8, "audio", "Opening the match audio");

    const safeForFullAudioDecode = state.file.size <= 80 * 1024 ** 2 && state.duration <= 10 * 60;
    const audioScores = safeForFullAudioDecode
      ? await extractAudioScores(state.file, state.duration, token)
      : [];
    throwIfCancelled(token);

    let combinedScores;
    if (hasUsefulActivityScores(audioScores)) {
      setAnalysisProgress(42, "motion", "Impact rhythm mapped");
      const motionScores = await extractMotionScores(
        refs.analysisVideo,
        state.duration,
        token,
        (progress) => setAnalysisProgress(42 + progress * 46, "motion", `Scanning frames · ${Math.round(progress * 100)}%`),
      );
      combinedScores = combineActivityScores(audioScores, motionScores);
    } else {
      setAnalysisProgress(18, "motion", safeForFullAudioDecode ? "No audio track · scanning motion" : "Using a memory-safe fast scan");
      combinedScores = await extractStreamingActivityScores(
        state.sourceUrl,
        state.duration,
        token,
        (progress) => setAnalysisProgress(18 + progress * 70, "motion", `Fast scan · ${Math.round(progress * 100)}%`),
      );
    }
    throwIfCancelled(token);

    setAnalysisProgress(91, "cuts", "Grouping rallies and adding safe handles");
    state.samples = combinedScores;
    state.rallies = detectCurrentRallies();
    state.currentRally = 0;
    state.playbackRally = 0;
    await sleep(450);
    throwIfCancelled(token);
    setAnalysisProgress(100, "cuts", `${plural(state.rallies.length, "rally")} ready to review`);
    await sleep(450);
    throwIfCancelled(token);
    state.analysisToken = null;
    openEditor();
  } catch (error) {
    if (error.name === "AbortError" || state.analysisToken !== token) return;
    state.analysisToken = null;
    resetApp({ keepSelectedFile: true });
    showToast(error.message || "The video could not be analyzed.", "error");
  }
}

function openDemo() {
  pausePlayback();
  state.fileSelectionId += 1;
  if (state.sourceUrl) URL.revokeObjectURL(state.sourceUrl);
  clearMediaElement(refs.fileThumbVideo);
  state.demo = true;
  state.file = null;
  state.duration = 23 * 60 + 2;
  state.sourceUrl = "";
  state.samples = [];
  state.rallyOverrides = [];
  state.rallies = buildDemoRallies(state.duration).map((rally, index) => ({
    ...rally,
    anchorStart: rally.start,
    anchorEnd: rally.end,
    confidence: index % 11 === 8 ? 0.68 : rally.confidence,
    included: true,
  }));
  state.currentRally = 0;
  state.playbackRally = 0;
  state.demoTime = state.rallies[0]?.start || 0;
  state.sensitivity = "balanced";
  refs.sensitivitySelect.value = "balanced";
  openEditor();
  showToast("Sample match loaded — every control is interactive.");
}

function openEditor() {
  refs.editorTitle.textContent = state.demo ? "Friday practice · Match 03" : titleFromFilename(state.file?.name);
  refs.editorDemo.hidden = !state.demo;
  refs.reviewVideo.hidden = state.demo;
  if (!state.demo) {
    refs.reviewVideo.src = state.sourceUrl;
    refs.reviewVideo.load();
  }
  state.mode = "cut";
  $$("[data-mode]").forEach((button) => {
    const active = button.dataset.mode === "cut";
    button.classList.toggle("is-active", active);
    button.setAttribute("aria-pressed", String(active));
  });
  renderEditor();
  setView("editor");
  updatePlaybackUI();
}

function includedRallies() {
  return state.rallies.filter((rally) => rally.included !== false);
}

function unionOfIncludedRallies() {
  return mergeRallyIntervals(state.rallies, state.duration);
}

function selectedActionDuration() {
  return unionOfIncludedRallies().reduce((sum, rally) => sum + rally.end - rally.start, 0);
}

function renderEditor() {
  state.currentRally = clamp(state.currentRally, 0, Math.max(0, state.rallies.length - 1));
  renderSummary();
  renderRallyList();
  renderTimeline();
  updatePlayerTime(currentPlaybackTime());
}

function renderSummary() {
  const included = includedRallies();
  const actionDuration = selectedActionDuration();
  const savedDuration = Math.max(0, state.duration - actionDuration);
  const shorter = state.duration > 0 ? Math.round((savedDuration / state.duration) * 100) : 0;
  const count = included.length;

  refs.headerRallyCount.textContent = count;
  refs.headerActionTime.textContent = formatTime(actionDuration);
  refs.headerSaved.textContent = `${shorter}%`;
  refs.metricOriginal.textContent = formatTime(state.duration);
  refs.metricCut.textContent = formatTime(actionDuration);
  refs.insightTitle.textContent = `You saved ${formatDuration(savedDuration)}`;
  refs.insightCopy.textContent = "Only rallies marked “Keep” appear in the condensed preview and export.";
  refs.panelCount.textContent = state.rallies.length;
  refs.dockSummary.textContent = `${plural(count, "rally")} · ${formatTime(actionDuration)}`;
  refs.exportButton.disabled = count === 0;
  refs.toggleAllButton.textContent = count === state.rallies.length && count > 0 ? "Deselect all" : "Select all";
  refs.totalTime.textContent = formatTime(state.duration);
}

function rallyCardMarkup(rally, index) {
  const active = index === state.currentRally;
  const included = rally.included !== false;
  const confidence = Number(rally.confidence) || 0;
  const needsCheck = confidence < 0.72;
  const duration = Math.max(0, rally.end - rally.start);
  const trimPanel = active ? `
    <div class="trim-panel">
      <div class="trim-edge">
        <span>Start</span>
        <button class="trim-step" type="button" data-action="trim" data-edge="start" data-delta="-0.5" aria-label="Move rally start 0.5 seconds earlier" title="Start 0.5 seconds earlier">−</button>
        <b class="trim-value">${formatTime(rally.start)}</b>
        <button class="trim-step" type="button" data-action="trim" data-edge="start" data-delta="0.5" aria-label="Move rally start 0.5 seconds later" title="Start 0.5 seconds later">+</button>
      </div>
      <div class="trim-edge">
        <span>End</span>
        <button class="trim-step" type="button" data-action="trim" data-edge="end" data-delta="-0.5" aria-label="Move rally end 0.5 seconds earlier" title="End 0.5 seconds earlier">−</button>
        <b class="trim-value">${formatTime(rally.end)}</b>
        <button class="trim-step" type="button" data-action="trim" data-edge="end" data-delta="0.5" aria-label="Move rally end 0.5 seconds later" title="End 0.5 seconds later">+</button>
      </div>
      <button class="delete-rally" type="button" data-action="delete" title="Delete this rally" aria-label="Delete rally ${index + 1}">
        <svg viewBox="0 0 18 18" aria-hidden="true"><path d="M4 5h10M7 5V3h4v2m-6 0 1 10h6l1-10M8 8v4m2-4v4"></path></svg>
      </button>
    </div>` : "";

  return `
    <article class="rally-card${active ? " is-active" : ""}${included ? "" : " is-excluded"}" data-index="${index}">
      <button class="rally-thumb" type="button" data-action="select" aria-label="Preview rally ${index + 1}"><span>${String(index + 1).padStart(2, "0")}</span></button>
      <div class="rally-info">
        <div class="rally-title-row">
          <strong>Rally ${String(index + 1).padStart(2, "0")}</strong>
          <span class="confidence${needsCheck ? " check" : ""}"><i></i>${needsCheck ? "Check edge" : `${Math.round(confidence * 100)}%`}</span>
        </div>
        <div class="rally-time"><span>${formatTime(rally.start)} – ${formatTime(rally.end)}</span><b>${duration.toFixed(1)}s</b></div>
      </div>
      <button class="keep-toggle" type="button" data-action="toggle" role="switch" aria-checked="${included}" aria-label="${included ? "Remove" : "Keep"} rally ${index + 1}"></button>
      ${trimPanel}
    </article>`;
}

function renderRallyList({ preserveScroll = true } = {}) {
  const scrollTop = refs.rallyList.scrollTop;
  const focused = refs.rallyList.contains(document.activeElement) ? document.activeElement : null;
  const focusedCard = focused?.closest(".rally-card");
  const focusState = focusedCard ? {
    index: focusedCard.dataset.index,
    action: focused.dataset.action,
    edge: focused.dataset.edge,
    delta: focused.dataset.delta,
  } : null;
  if (!state.rallies.length) {
    refs.rallyList.innerHTML = `<div class="empty-rallies"><svg viewBox="0 0 36 36" aria-hidden="true"><path d="M18 5v26M5 18h26"></path></svg><p>No clips are selected.<br />Add a missing rally to continue.</p></div>`;
  } else {
    refs.rallyList.innerHTML = state.rallies.map(rallyCardMarkup).join("");
  }
  if (preserveScroll) refs.rallyList.scrollTop = scrollTop;
  if (focusState?.action) {
    let selector = `.rally-card[data-index="${focusState.index}"] [data-action="${focusState.action}"]`;
    if (focusState.edge) selector += `[data-edge="${focusState.edge}"]`;
    if (focusState.delta) selector += `[data-delta="${focusState.delta}"]`;
    requestAnimationFrame(() => refs.rallyList.querySelector(selector)?.focus());
  }
}

function renderTimeline() {
  refs.timelineTrack.innerHTML = state.rallies.map((rally, index) => {
    const left = state.duration ? (rally.start / state.duration) * 100 : 0;
    const width = state.duration ? ((rally.end - rally.start) / state.duration) * 100 : 0;
    const classes = ["timeline-segment"];
    if (index === state.currentRally) classes.push("is-active");
    if (rally.included === false) classes.push("is-excluded");
    return `<span class="${classes.join(" ")}" data-index="${index}" style="left:${left}%;width:${Math.max(width, 0.15)}%" title="Rally ${index + 1}: ${formatTime(rally.start)}–${formatTime(rally.end)}"></span>`;
  }).join("");

  refs.timelineTicks.innerHTML = Array.from({ length: 5 }, (_, index) => `<span>${formatTime((state.duration * index) / 4)}</span>`).join("");
}

function currentPlaybackTime() {
  if (state.demo) return state.demoTime;
  return Number.isFinite(refs.reviewVideo.currentTime) ? refs.reviewVideo.currentTime : 0;
}

function isPlaying() {
  return state.demo ? Boolean(state.demoTimer) : !refs.reviewVideo.paused && !refs.reviewVideo.ended;
}

function updatePlayerTime(time) {
  const safeTime = clamp(time, 0, state.duration || 0);
  refs.currentTime.textContent = formatTime(safeTime);
  refs.playerSeek.value = state.duration ? Math.round((safeTime / state.duration) * 1000) : 0;
  refs.playerSeek.setAttribute("aria-valuetext", `${formatTime(safeTime)} of ${formatTime(state.duration)}`);
  refs.timelinePlayhead.style.left = `${state.duration ? (safeTime / state.duration) * 100 : 0}%`;
  refs.timeline.setAttribute("aria-valuenow", String(Math.round(state.duration ? (safeTime / state.duration) * 100 : 0)));
  refs.timeline.setAttribute("aria-valuetext", `${formatTime(safeTime)} of ${formatTime(state.duration)}`);

  const rallyIndex = state.rallies.findIndex((rally) => safeTime >= rally.start && safeTime <= rally.end);
  const rallyLabel = rallyIndex >= 0 ? `Rally ${String(rallyIndex + 1).padStart(2, "0")}` : "Between rallies";
  if (refs.rallyNow.textContent !== rallyLabel) refs.rallyNow.textContent = rallyLabel;
}

function updatePlaybackUI() {
  const playing = isPlaying();
  refs.videoShell.classList.toggle("is-playing", playing);
  refs.bigPlay.setAttribute("aria-label", playing ? "Pause match preview" : "Play match preview");
  refs.transportPlay.setAttribute("aria-label", playing ? "Pause" : "Play");
  refs.muteButton.setAttribute("aria-label", refs.reviewVideo.muted ? "Unmute" : "Mute");
}

function findIncludedIndex(startIndex, direction = 1) {
  for (let index = startIndex; index >= 0 && index < state.rallies.length; index += direction) {
    if (state.rallies[index].included !== false) return index;
  }
  return -1;
}

function currentRallyForTime(time) {
  return state.rallies.findIndex((rally) => rally.included !== false && time >= rally.start && time < rally.end);
}

function resolvePlaybackIndex(time) {
  const containing = currentRallyForTime(time);
  if (containing >= 0) return containing;
  return state.rallies.findIndex((rally) => rally.included !== false && rally.start >= time - 0.02);
}

function beginDemoPlayback() {
  if (state.demoTimer) return;
  if (state.mode === "cut") {
    let index = resolvePlaybackIndex(state.demoTime);
    if (index < 0) index = findIncludedIndex(0);
    if (index < 0) return;
    state.playbackRally = index;
    if (state.demoTime < state.rallies[index].start || state.demoTime >= state.rallies[index].end) {
      state.demoTime = state.rallies[index].start;
    }
  }
  state.demoTimer = setInterval(() => {
    state.demoTime += 0.1;
    if (state.mode === "cut") {
      const rally = state.rallies[state.playbackRally];
      if (!rally || state.demoTime >= rally.end) {
        const nextIndex = findIncludedIndex(state.playbackRally + 1);
        if (nextIndex < 0) {
          pausePlayback();
          return;
        }
        state.playbackRally = nextIndex;
        state.demoTime = state.rallies[nextIndex].start;
      }
    } else if (state.demoTime >= state.duration) {
      pausePlayback();
      state.demoTime = 0;
    }
    updatePlayerTime(state.demoTime);
  }, 100);
  updatePlaybackUI();
}

async function beginVideoPlayback() {
  if (state.mode === "cut") {
    let index = resolvePlaybackIndex(refs.reviewVideo.currentTime);
    if (index < 0) index = findIncludedIndex(0);
    if (index < 0) return;
    state.playbackRally = index;
    if (refs.reviewVideo.currentTime < state.rallies[index].start || refs.reviewVideo.currentTime >= state.rallies[index].end) {
      refs.reviewVideo.currentTime = state.rallies[index].start;
    }
  }
  try { await refs.reviewVideo.play(); }
  catch { showToast("Tap play again to start the video.", "error"); }
  updatePlaybackUI();
}

function togglePlayback() {
  if (isPlaying()) {
    pausePlayback();
  } else if (state.demo) {
    beginDemoPlayback();
  } else {
    beginVideoPlayback();
  }
}

function pausePlayback() {
  if (state.demoTimer) {
    clearInterval(state.demoTimer);
    state.demoTimer = null;
  }
  refs.reviewVideo.pause();
  updatePlaybackUI();
}

function seekPlayback(time) {
  const nextTime = clamp(time, 0, state.duration);
  if (state.demo) state.demoTime = nextTime;
  else refs.reviewVideo.currentTime = nextTime;
  state.playbackRally = resolvePlaybackIndex(nextTime);
  updatePlayerTime(nextTime);
}

function selectRally(index, { play = false, scroll = false } = {}) {
  if (!state.rallies[index]) return;
  state.currentRally = index;
  state.playbackRally = index;
  seekPlayback(state.rallies[index].start);
  renderRallyList();
  renderTimeline();
  if (scroll) {
    refs.rallyList.querySelector(`[data-index="${index}"]`)?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }
  if (play) {
    pausePlayback();
    togglePlayback();
  }
}

function adjustRally(index, edge, delta) {
  const rally = state.rallies[index];
  if (!rally) return;
  if (edge === "start") rally.start = clamp(rally.start + delta, 0, rally.end - 0.5);
  if (edge === "end") rally.end = clamp(rally.end + delta, rally.start + 0.5, state.duration);
  rally.duration = rally.end - rally.start;
  rally.edited = true;
  recordRallyOverride(rally);
  renderEditor();
  seekPlayback(rally.start);
}

function deleteRally(index) {
  if (!state.rallies[index]) return;
  pausePlayback();
  recordRallyOverride(state.rallies[index], { deleted: true });
  state.rallies.splice(index, 1);
  state.currentRally = clamp(index, 0, Math.max(0, state.rallies.length - 1));
  renderEditor();
  showToast("Rally removed from the cut.");
}

function parseTimestamp(value) {
  const parts = String(value).trim().split(":").map(Number);
  if (!parts.length || parts.some((part) => !Number.isFinite(part) || part < 0)) return NaN;
  if (parts.length === 1) return parts[0];
  if (parts.length === 2 && parts[1] < 60) return parts[0] * 60 + parts[1];
  if (parts.length === 3 && parts[1] < 60 && parts[2] < 60) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  return NaN;
}

function openSegmentDialog() {
  const now = currentPlaybackTime();
  refs.segmentStart.value = formatTime(now);
  refs.segmentEnd.value = formatTime(Math.min(state.duration, now + 6));
  refs.segmentError.textContent = "";
  refs.segmentDialog.showModal();
  document.body.classList.add("is-modal-open");
  setTimeout(() => refs.segmentStart.select(), 50);
}

function addSegment(event) {
  event.preventDefault();
  const start = parseTimestamp(refs.segmentStart.value);
  const end = parseTimestamp(refs.segmentEnd.value);
  if (!Number.isFinite(start) || !Number.isFinite(end)) {
    refs.segmentError.textContent = "Use a timestamp such as 2:14 or 1:02:08.";
    return;
  }
  if (start < 0 || end > state.duration || end - start < 0.5) {
    refs.segmentError.textContent = `Choose at least half a second inside 0:00–${formatTime(state.duration)}.`;
    return;
  }

  const id = `manual-${Date.now().toString(36)}`;
  state.rallies.push({ id, start, end, duration: end - start, confidence: 1, included: true, manual: true });
  state.rallies.sort((a, b) => a.start - b.start);
  state.currentRally = state.rallies.findIndex((rally) => rally.id === id);
  refs.segmentDialog.close();
  document.body.classList.remove("is-modal-open");
  renderEditor();
  selectRally(state.currentRally, { scroll: true });
  showToast("Missing rally added.");
}

function applySensitivity(value) {
  pausePlayback();
  const previous = state.rallies;
  state.sensitivity = value;
  if (state.demo) {
    const all = buildDemoRallies(state.duration);
    const filtered = value === "fewer" ? all.filter((_, index) => index % 3 !== 1) : all;
    state.rallies = filtered.map((rally, index) => ({
      ...rally,
      anchorStart: rally.start,
      anchorEnd: rally.end,
      confidence: value === "more" && index % 8 === 5 ? 0.66 : rally.confidence,
      included: true,
    }));
  } else {
    state.rallies = detectCurrentRallies();
  }
  state.rallies = reconcileRallies(state.rallies, previous);
  const firstIncluded = state.rallies.findIndex((rally) => rally.included !== false);
  state.currentRally = firstIncluded >= 0 ? firstIncluded : 0;
  state.playbackRally = firstIncluded;
  renderEditor();
  if (firstIncluded >= 0) seekPlayback(state.rallies[firstIncluded].start);
  showToast(`${plural(state.rallies.length, "rally")} found with ${value === "more" ? "higher" : value === "fewer" ? "lower" : "balanced"} sensitivity.`);
}

function exportExtension(type = chooseMimeType()) {
  return String(type).includes("mp4") ? ".mp4" : ".webm";
}

function openExportDialog() {
  const rallies = includedRallies();
  if (!rallies.length) {
    showToast("Select at least one rally to export.", "error");
    return;
  }

  refs.exportConfig.hidden = false;
  refs.exportProgress.hidden = true;
  refs.exportSuccess.hidden = true;
  refs.exportClose.hidden = false;
  refs.exportClose.disabled = false;
  refs.cancelExportButton.disabled = false;
  refs.cancelExportButton.textContent = "Cancel export";
  refs.exportSummaryCopy.textContent = state.demo
    ? "This sample shows the complete review flow. Add your own match to create a video."
    : `${plural(rallies.length, "rally")} will be joined into one ${formatTime(selectedActionDuration())} coaching reel.`;
  refs.startExportButton.firstChild.textContent = state.demo ? "Choose my match " : "Create rally video ";
  refs.exportFilename.value = slugify(state.demo ? "friday-practice-rallies" : `${titleFromFilename(state.file?.name)}-rallies`);
  refs.fileExtension.textContent = exportExtension();
  refs.exportDialog.showModal();
  document.body.classList.add("is-modal-open");
}

function setExportPhase(phase) {
  const phases = {
    loading: ["Opening source video…", "Reading the original picture and audio tracks."],
    preparing: ["Preparing the first rally…", "Setting the output size and encoder."],
    recording: ["Joining your rallies…", "Skipping downtime and keeping the selected action."],
    finalizing: ["Finishing your video…", "Writing the final file. Almost there."],
    cancelled: ["Export cancelled", "No output file was created."],
    error: ["Export stopped", "The browser could not finish this video."],
  };
  const [title, copy] = phases[phase] || phases.recording;
  refs.exportPhaseTitle.textContent = title;
  refs.exportPhaseCopy.textContent = copy;
}

async function startExport() {
  if (state.demo) {
    refs.exportDialog.close();
    document.body.classList.remove("is-modal-open");
    showToast("Choose your own match to create an export.");
    setTimeout(openFilePicker, 180);
    return;
  }

  refs.exportConfig.hidden = true;
  refs.exportProgress.hidden = false;
  refs.exportSuccess.hidden = true;
  refs.exportClose.hidden = true;
  state.exporting = true;
  const exportController = new AbortController();
  state.exportController = exportController;
  refs.cancelExportButton.disabled = false;
  refs.cancelExportButton.textContent = "Cancel export";
  setExportPhase("loading");
  refs.exportProgressValue.textContent = "0%";
  refs.exportProgressBar.style.width = "0%";
  refs.exportProgressBar.parentElement.setAttribute("aria-valuenow", "0");
  requestAnimationFrame(() => refs.exportPhaseTitle.focus({ preventScroll: true }));

  try {
    const quality = refs.qualitySelect.value;
    const height = quality === "original" ? undefined : Number(quality);
    const blob = await exportRallies({
      sourceUrl: state.sourceUrl,
      rallies: state.rallies,
      height,
      keepAudio: refs.audioToggle.checked,
      onPhase: setExportPhase,
      signal: exportController.signal,
      onProgress: (progress) => {
        const percent = Math.round(clamp(progress, 0, 1) * 100);
        refs.exportProgressValue.textContent = `${percent}%`;
        refs.exportProgressBar.style.width = `${percent}%`;
        refs.exportProgressBar.parentElement.setAttribute("aria-valuenow", String(percent));
      },
    });

    if (state.exportController !== exportController) return;

    const extension = exportExtension(blob.type);
    state.exportedBlob = blob;
    state.exportedFilename = `${slugify(refs.exportFilename.value)}${extension}`;
    refs.successFilename.textContent = state.exportedFilename;
    refs.successSize.textContent = `${formatBytes(blob.size)} · ${formatTime(selectedActionDuration())}`;
    refs.exportProgress.hidden = true;
    refs.exportSuccess.hidden = false;
    refs.exportClose.hidden = false;
    state.exporting = false;
    state.exportController = null;
    requestAnimationFrame(() => refs.downloadExportButton.focus());
  } catch (error) {
    if (state.exportController !== exportController) return;
    state.exporting = false;
    state.exportController = null;
    refs.exportProgress.hidden = true;
    refs.exportConfig.hidden = false;
    refs.exportClose.hidden = false;
    const cancelled = error?.name === "AbortError";
    refs.exportSummaryCopy.textContent = cancelled
      ? "Export cancelled. Your rally selections are unchanged."
      : error.message || "This browser could not create the video. Try a different browser or quality.";
    showToast(cancelled ? "Export cancelled." : "Export could not be completed.", cancelled ? "success" : "error");
    requestAnimationFrame(() => refs.startExportButton.focus());
  }
}

function closeDialog(dialog) {
  if (dialog.open) dialog.close();
  document.body.classList.remove("is-modal-open");
}

function handleTimelinePointer(event) {
  const segment = event.target.closest(".timeline-segment");
  if (segment) {
    selectRally(Number(segment.dataset.index), { scroll: true });
    return;
  }
  const bounds = refs.timeline.getBoundingClientRect();
  seekPlayback(((event.clientX - bounds.left) / bounds.width) * state.duration);
}

function handleVideoTimeUpdate() {
  const time = refs.reviewVideo.currentTime;
  if (state.mode === "cut" && !refs.reviewVideo.paused) {
    const containingIndex = currentRallyForTime(time);
    if (containingIndex >= 0) state.playbackRally = containingIndex;
    const rally = state.rallies[state.playbackRally];
    if (!rally || rally.included === false || time < rally.start - 0.04 || time >= rally.end - 0.035) {
      const nextIndex = resolvePlaybackIndex(time + 0.04);
      if (nextIndex < 0) {
        refs.reviewVideo.pause();
      } else {
        state.playbackRally = nextIndex;
        refs.reviewVideo.currentTime = state.rallies[nextIndex].start;
      }
    }
  }
  updatePlayerTime(refs.reviewVideo.currentTime);
}

function bindEvents() {
  refs.dropzone.addEventListener("click", openFilePicker);
  refs.changeFileButton.addEventListener("click", openFilePicker);
  refs.fileInput.addEventListener("change", () => selectFile(refs.fileInput.files?.[0]));
  refs.analyzeButton.addEventListener("click", startAnalysis);
  refs.sampleButton.addEventListener("click", openDemo);
  refs.howButton.addEventListener("click", () => $("#how-section").scrollIntoView({ behavior: "smooth" }));
  refs.brandButton.addEventListener("click", () => state.view === "upload" ? window.scrollTo({ top: 0, behavior: "smooth" }) : resetApp());
  refs.newVideoButton.addEventListener("click", () => { resetApp(); setTimeout(openFilePicker, 160); });
  refs.editorBack.addEventListener("click", () => resetApp());
  refs.cancelAnalysis.addEventListener("click", () => resetApp({ keepSelectedFile: true }));

  for (const eventName of ["dragenter", "dragover"]) {
    refs.dropzone.addEventListener(eventName, (event) => {
      event.preventDefault();
      refs.dropzone.classList.add("is-dragging");
    });
  }
  for (const eventName of ["dragleave", "drop"]) {
    refs.dropzone.addEventListener(eventName, (event) => {
      event.preventDefault();
      refs.dropzone.classList.remove("is-dragging");
    });
  }
  refs.dropzone.addEventListener("drop", (event) => selectFile(event.dataTransfer?.files?.[0]));

  refs.bigPlay.addEventListener("click", togglePlayback);
  refs.transportPlay.addEventListener("click", togglePlayback);
  refs.playAllButton.addEventListener("click", () => {
    const first = findIncludedIndex(0);
    if (first < 0) return;
    state.mode = "cut";
    $$("[data-mode]").forEach((button) => {
      const active = button.dataset.mode === "cut";
      button.classList.toggle("is-active", active);
      button.setAttribute("aria-pressed", String(active));
    });
    selectRally(first, { play: true, scroll: true });
  });
  refs.playerSeek.addEventListener("input", () => seekPlayback((Number(refs.playerSeek.value) / 1000) * state.duration));
  refs.muteButton.addEventListener("click", () => {
    refs.reviewVideo.muted = !refs.reviewVideo.muted;
    refs.videoShell.classList.toggle("is-muted", refs.reviewVideo.muted);
    updatePlaybackUI();
  });
  refs.fullscreenButton.addEventListener("click", () => refs.videoShell.requestFullscreen?.());
  refs.reviewVideo.addEventListener("timeupdate", handleVideoTimeUpdate);
  refs.reviewVideo.addEventListener("loadedmetadata", () => {
    if (!state.demo && state.rallies[state.currentRally]) {
      refs.reviewVideo.currentTime = state.rallies[state.currentRally].start;
    }
  });
  refs.reviewVideo.addEventListener("play", updatePlaybackUI);
  refs.reviewVideo.addEventListener("pause", updatePlaybackUI);
  refs.reviewVideo.addEventListener("ended", updatePlaybackUI);

  $$("[data-mode]").forEach((button) => button.addEventListener("click", () => {
    state.mode = button.dataset.mode;
    $$("[data-mode]").forEach((item) => {
      const active = item === button;
      item.classList.toggle("is-active", active);
      item.setAttribute("aria-pressed", String(active));
    });
    pausePlayback();
    if (state.mode === "cut") {
      const first = currentRallyForTime(currentPlaybackTime());
      if (first < 0 && state.rallies[state.currentRally]) seekPlayback(state.rallies[state.currentRally].start);
    }
  }));

  refs.timeline.addEventListener("click", handleTimelinePointer);
  refs.timeline.addEventListener("keydown", (event) => {
    if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
    event.preventDefault();
    if (event.key === "Home") seekPlayback(0);
    else if (event.key === "End") seekPlayback(state.duration);
    else seekPlayback(currentPlaybackTime() + (event.key === "ArrowLeft" ? -5 : 5));
  });

  refs.rallyList.addEventListener("click", (event) => {
    const card = event.target.closest(".rally-card");
    if (!card) return;
    const index = Number(card.dataset.index);
    const action = event.target.closest("[data-action]")?.dataset.action;
    if (action === "toggle") {
      state.rallies[index].included = state.rallies[index].included === false;
      recordRallyOverride(state.rallies[index]);
      if (state.rallies[index].included === false && currentPlaybackTime() >= state.rallies[index].start && currentPlaybackTime() < state.rallies[index].end) {
        pausePlayback();
        const nextIndex = findIncludedIndex(index + 1);
        if (nextIndex >= 0) seekPlayback(state.rallies[nextIndex].start);
      }
      renderEditor();
      return;
    }
    if (action === "trim") {
      const button = event.target.closest("[data-action='trim']");
      adjustRally(index, button.dataset.edge, Number(button.dataset.delta));
      return;
    }
    if (action === "delete") {
      deleteRally(index);
      return;
    }
    if (state.currentRally === index) {
      pausePlayback();
      togglePlayback();
    } else {
      selectRally(index);
    }
  });

  refs.toggleAllButton.addEventListener("click", () => {
    pausePlayback();
    const allIncluded = state.rallies.length > 0 && state.rallies.every((rally) => rally.included !== false);
    state.rallies.forEach((rally) => {
      rally.included = !allIncluded;
      recordRallyOverride(rally);
    });
    const firstIncluded = findIncludedIndex(0);
    state.playbackRally = firstIncluded;
    if (firstIncluded >= 0) {
      state.currentRally = firstIncluded;
      seekPlayback(state.rallies[firstIncluded].start);
    }
    renderEditor();
  });
  refs.sensitivitySelect.addEventListener("change", () => applySensitivity(refs.sensitivitySelect.value));
  refs.addRallyButton.addEventListener("click", openSegmentDialog);
  refs.segmentClose.addEventListener("click", () => closeDialog(refs.segmentDialog));
  refs.segmentForm.addEventListener("submit", addSegment);
  refs.segmentDialog.addEventListener("close", () => document.body.classList.remove("is-modal-open"));

  refs.exportButton.addEventListener("click", openExportDialog);
  refs.exportClose.addEventListener("click", () => closeDialog(refs.exportDialog));
  refs.startExportButton.addEventListener("click", startExport);
  refs.cancelExportButton.addEventListener("click", () => {
    if (!state.exporting) return;
    refs.cancelExportButton.disabled = true;
    refs.cancelExportButton.textContent = "Cancelling…";
    state.exportController?.abort();
  });
  refs.downloadExportButton.addEventListener("click", () => {
    if (state.exportedBlob) downloadBlob(state.exportedBlob, state.exportedFilename);
  });
  refs.exportDoneButton.addEventListener("click", () => closeDialog(refs.exportDialog));
  refs.exportDialog.addEventListener("close", () => document.body.classList.remove("is-modal-open"));
  refs.exportDialog.addEventListener("cancel", (event) => {
    if (state.exporting) {
      event.preventDefault();
      state.exportController?.abort();
    }
  });
  refs.qualitySelect.addEventListener("change", () => { refs.fileExtension.textContent = exportExtension(); });

  for (const dialog of [refs.exportDialog, refs.segmentDialog]) {
    dialog.addEventListener("click", (event) => {
      const bounds = dialog.getBoundingClientRect();
      const outside = event.clientX < bounds.left || event.clientX > bounds.right || event.clientY < bounds.top || event.clientY > bounds.bottom;
      if (outside && dialog === refs.segmentDialog) closeDialog(dialog);
      if (outside && dialog === refs.exportDialog && !refs.exportClose.hidden) closeDialog(dialog);
    });
  }

  window.addEventListener("beforeunload", () => {
    if (state.sourceUrl) URL.revokeObjectURL(state.sourceUrl);
  });
}

bindEvents();
setView("upload");
