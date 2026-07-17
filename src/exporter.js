const MIME_TYPE_CANDIDATES = [
  'video/webm;codecs=vp9,opus',
  'video/webm;codecs=vp8,opus',
  'video/webm;codecs=vp8',
  'video/webm',
  'video/mp4;codecs=avc1.42E01E,mp4a.40.2',
  'video/mp4',
];

const FRAME_RATE = 30;
const TIME_EPSILON = 1 / (FRAME_RATE * 2);

/**
 * Return the best MediaRecorder container/codec supported by this browser.
 * An empty string means that MediaRecorder should choose its own default.
 */
export function chooseMimeType() {
  const Recorder = globalThis.MediaRecorder;

  if (!Recorder || typeof Recorder.isTypeSupported !== 'function') {
    return '';
  }

  return MIME_TYPE_CANDIDATES.find((type) => Recorder.isTypeSupported(type)) || '';
}

function emit(callback, value) {
  if (typeof callback !== 'function') return;

  try {
    callback(value);
  } catch {
    // Progress callbacks must not leave a recorder or media stream running.
  }
}

function toError(error, fallbackMessage) {
  if (error?.name === 'AbortError') return error;
  if (error instanceof Error) return error;
  if (error && error.message) return new Error(error.message);
  return new Error(fallbackMessage);
}

function abortError(signal) {
  if (signal?.reason?.name === 'AbortError') return signal.reason;
  return new DOMException('Video export cancelled.', 'AbortError');
}

function throwIfAborted(signal) {
  if (signal?.aborted) throw abortError(signal);
}

function withAbort(promise, signal) {
  if (!signal) return Promise.resolve(promise);
  throwIfAborted(signal);
  return new Promise((resolve, reject) => {
    const cleanup = () => signal.removeEventListener('abort', onAbort);
    const onAbort = () => {
      cleanup();
      reject(abortError(signal));
    };
    signal.addEventListener('abort', onAbort, { once: true });
    Promise.resolve(promise).then(
      (value) => { cleanup(); resolve(value); },
      (error) => { cleanup(); reject(error); },
    );
  });
}

function mediaError(video, fallbackMessage) {
  const detail = video.error?.message ||
    (video.error?.code ? `media error code ${video.error.code}` : '');
  return new Error(detail ? `${fallbackMessage}: ${detail}` : fallbackMessage);
}

function hasOwn(object, key) {
  return Object.prototype.hasOwnProperty.call(object, key);
}

function firstDefined(object, keys) {
  for (const key of keys) {
    if (object[key] !== undefined && object[key] !== null) return object[key];
  }
  return undefined;
}

function isIncluded(rally) {
  for (const key of ['included', 'include', 'selected', 'keep']) {
    if (hasOwn(rally, key)) return Boolean(rally[key]);
  }
  return true;
}

function normalizeRallies(rallies, sourceDuration) {
  if (!Array.isArray(rallies)) {
    throw new TypeError('rallies must be an array.');
  }

  const normalized = [];

  rallies.forEach((rally, index) => {
    if (!rally || typeof rally !== 'object' || !isIncluded(rally)) return;

    const rawStart = firstDefined(rally, [
      'start',
      'startTime',
      'startSeconds',
      'startSec',
      'from',
    ]);
    const rawEnd = firstDefined(rally, [
      'end',
      'endTime',
      'endSeconds',
      'endSec',
      'to',
    ]);
    const start = Number(rawStart);
    const end = Number(rawEnd);

    if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) {
      throw new TypeError(
        `Included rally at index ${index} must have finite start/end times with end after start.`,
      );
    }

    const clampedStart = Math.max(0, Math.min(sourceDuration, start));
    const clampedEnd = Math.max(0, Math.min(sourceDuration, end));

    if (clampedEnd > clampedStart) {
      normalized.push({ start: clampedStart, end: clampedEnd });
    }
  });

  normalized.sort((a, b) => a.start - b.start || a.end - b.end);

  // Treat overlapping detections as a union so source frames are not replayed.
  const merged = [];
  for (const segment of normalized) {
    const previous = merged[merged.length - 1];
    if (previous && segment.start <= previous.end + TIME_EPSILON) {
      previous.end = Math.max(previous.end, segment.end);
    } else {
      merged.push({ ...segment });
    }
  }

  if (!merged.length) {
    throw new Error('There are no included rallies within the source video.');
  }

  return merged;
}

function waitForVideoEvent(video, eventName, errorMessage, signal) {
  return new Promise((resolve, reject) => {
    const cleanup = () => {
      video.removeEventListener(eventName, onEvent);
      video.removeEventListener('error', onError);
      signal?.removeEventListener('abort', onAbort);
    };
    const onEvent = () => {
      cleanup();
      resolve();
    };
    const onError = () => {
      cleanup();
      reject(mediaError(video, errorMessage));
    };
    const onAbort = () => {
      cleanup();
      reject(abortError(signal));
    };

    video.addEventListener(eventName, onEvent, { once: true });
    video.addEventListener('error', onError, { once: true });
    signal?.addEventListener('abort', onAbort, { once: true });
    if (signal?.aborted) onAbort();
  });
}

async function loadVideo(video, sourceUrl, signal) {
  throwIfAborted(signal);
  const metadataReady = video.readyState >= 1
    ? Promise.resolve()
    : waitForVideoEvent(video, 'loadedmetadata', 'Could not load the source video', signal);

  video.src = sourceUrl;
  video.load();
  await metadataReady;

  if (video.readyState < 2) {
    await waitForVideoEvent(video, 'loadeddata', 'Could not decode the source video', signal);
  }
  throwIfAborted(signal);

  if (!Number.isFinite(video.duration) || video.duration <= 0) {
    throw new Error('The source video does not have a finite duration.');
  }
  if (!video.videoWidth || !video.videoHeight) {
    throw new Error('The source video has no decodable picture track.');
  }
}

async function seekVideo(video, time, signal) {
  throwIfAborted(signal);
  if (Math.abs(video.currentTime - time) <= TIME_EPSILON && video.readyState >= 2) {
    return;
  }

  await new Promise((resolve, reject) => {
    const cleanup = () => {
      video.removeEventListener('seeked', onSeeked);
      video.removeEventListener('error', onError);
      signal?.removeEventListener('abort', onAbort);
    };
    const onSeeked = () => {
      cleanup();
      resolve();
    };
    const onError = () => {
      cleanup();
      reject(mediaError(video, 'Could not seek the source video'));
    };
    const onAbort = () => {
      cleanup();
      reject(abortError(signal));
    };

    video.addEventListener('seeked', onSeeked, { once: true });
    video.addEventListener('error', onError, { once: true });
    signal?.addEventListener('abort', onAbort, { once: true });
    if (signal?.aborted) {
      onAbort();
      return;
    }

    try {
      video.currentTime = time;
    } catch (error) {
      cleanup();
      reject(toError(error, 'Could not seek the source video.'));
    }
  });
}

function targetDimensions(video, width, height) {
  const parsedWidth = width === undefined ? undefined : Number(width);
  const parsedHeight = height === undefined ? undefined : Number(height);

  if (parsedWidth !== undefined && (!Number.isFinite(parsedWidth) || parsedWidth <= 0)) {
    throw new TypeError('width must be a positive number.');
  }
  if (parsedHeight !== undefined && (!Number.isFinite(parsedHeight) || parsedHeight <= 0)) {
    throw new TypeError('height must be a positive number.');
  }

  const aspectRatio = video.videoWidth / video.videoHeight;
  const outputWidth = parsedWidth ?? (parsedHeight ? parsedHeight * aspectRatio : video.videoWidth);
  const outputHeight = parsedHeight ?? (parsedWidth ? parsedWidth / aspectRatio : video.videoHeight);

  return {
    width: Math.max(1, Math.round(outputWidth)),
    height: Math.max(1, Math.round(outputHeight)),
  };
}

function drawVideoFrame(context, video, canvas) {
  const sourceWidth = video.videoWidth;
  const sourceHeight = video.videoHeight;
  const scale = Math.min(canvas.width / sourceWidth, canvas.height / sourceHeight);
  const drawWidth = sourceWidth * scale;
  const drawHeight = sourceHeight * scale;
  const x = (canvas.width - drawWidth) / 2;
  const y = (canvas.height - drawHeight) / 2;

  context.fillStyle = '#000';
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.drawImage(video, x, y, drawWidth, drawHeight);
}

function createOffscreenElements() {
  const parent = document.body || document.documentElement;
  if (!parent) throw new Error('A document root is required to export video.');

  const host = document.createElement('div');
  const video = document.createElement('video');
  const canvas = document.createElement('canvas');

  host.setAttribute('aria-hidden', 'true');
  host.style.cssText = [
    'position:fixed',
    'left:-10000px',
    'top:0',
    'width:1px',
    'height:1px',
    'overflow:hidden',
    'opacity:0',
    'pointer-events:none',
  ].join(';');

  video.preload = 'auto';
  video.playsInline = true;
  video.controls = false;
  video.crossOrigin = 'anonymous';
  video.setAttribute('playsinline', '');
  canvas.setAttribute('aria-hidden', 'true');

  host.append(video, canvas);
  parent.appendChild(host);

  return { host, video, canvas };
}

function prepareWebAudio(video) {
  const AudioContextClass = globalThis.AudioContext || globalThis.webkitAudioContext;
  if (!AudioContextClass) return null;

  let context;
  let source;
  let destination;

  try {
    context = new AudioContextClass();
    source = context.createMediaElementSource(video);
    destination = context.createMediaStreamDestination();
    source.connect(destination);

    // Invoke resume while exportRallies still has the calling click's activation.
    const resumePromise = context.state === 'suspended'
      ? Promise.resolve(context.resume())
      : Promise.resolve();
    // It is awaited after metadata loads; mark it handled immediately as well.
    resumePromise.catch(() => {});

    return {
      context,
      destination,
      resumePromise,
      source,
      tracks: destination.stream.getAudioTracks(),
    };
  } catch {
    try { source?.disconnect(); } catch { /* no-op */ }
    try { context?.close(); } catch { /* no-op */ }
    return null;
  }
}

async function getAudioCapture(video, preparedWebAudio, signal) {
  if (preparedWebAudio) {
    try {
      const resumeTimeout = new Promise((_, reject) => {
        globalThis.setTimeout(() => reject(new Error('AudioContext resume timed out.')), 3000);
      });
      await withAbort(Promise.race([preparedWebAudio.resumePromise, resumeTimeout]), signal);
      if (preparedWebAudio.context.state === 'suspended') {
        throw new Error('AudioContext remained suspended.');
      }
      if (preparedWebAudio.tracks.length) return preparedWebAudio;
    } catch (error) {
      try { preparedWebAudio.source.disconnect(); } catch { /* no-op */ }
      try { await preparedWebAudio.context.close(); } catch { /* no-op */ }
      if (error?.name === 'AbortError') throw error;
    }
  }

  throwIfAborted(signal);

  const capture = video.captureStream || video.mozCaptureStream;
  if (typeof capture === 'function') {
    try {
      const stream = capture.call(video);
      const tracks = stream?.getAudioTracks?.() || [];
      if (tracks.length) return { stream, tracks };
      stream?.getTracks?.().forEach((track) => track.stop());
    } catch {
      // Fall through to a useful unsupported error.
    }
  }

  throw new Error('Audio capture is not supported by this browser. Try exporting without audio.');
}

function createRecorder(stream, mimeType) {
  try {
    return mimeType
      ? new MediaRecorder(stream, { mimeType })
      : new MediaRecorder(stream);
  } catch (firstError) {
    if (mimeType) {
      try {
        return new MediaRecorder(stream);
      } catch {
        // Report the more informative original codec error below.
      }
    }
    throw toError(firstError, 'Could not create a video recorder.');
  }
}

function transitionRecorder(recorder, eventName, action, errorMessage, signal) {
  return new Promise((resolve, reject) => {
    const cleanup = () => {
      recorder.removeEventListener(eventName, onDone);
      recorder.removeEventListener('error', onError);
      signal?.removeEventListener('abort', onAbort);
    };
    const onDone = () => {
      cleanup();
      resolve();
    };
    const onError = (event) => {
      cleanup();
      reject(toError(event.error, errorMessage));
    };
    const onAbort = () => {
      cleanup();
      reject(abortError(signal));
    };

    recorder.addEventListener(eventName, onDone, { once: true });
    recorder.addEventListener('error', onError, { once: true });
    signal?.addEventListener('abort', onAbort, { once: true });

    if (signal?.aborted) {
      onAbort();
      return;
    }

    try {
      action();
    } catch (error) {
      cleanup();
      reject(toError(error, errorMessage));
    }
  });
}

function pauseRecorder(recorder, signal) {
  if (recorder.state !== 'recording') return Promise.resolve();
  return transitionRecorder(
    recorder,
    'pause',
    () => recorder.pause(),
    'Could not pause the video recorder.',
    signal,
  );
}

function resumeRecorder(recorder, signal) {
  if (recorder.state !== 'paused') return Promise.resolve();
  return transitionRecorder(
    recorder,
    'resume',
    () => recorder.resume(),
    'Could not resume the video recorder.',
    signal,
  );
}

function stopRecorder(recorder, signal) {
  if (recorder.state === 'inactive') return Promise.resolve();
  return transitionRecorder(
    recorder,
    'stop',
    () => recorder.stop(),
    'Could not finish the video recording.',
    signal,
  );
}

function playSegment({
  video,
  canvas,
  context,
  segment,
  completedDuration,
  totalDuration,
  onProgress,
  recorderError,
  signal,
}) {
  return new Promise((resolve, reject) => {
    let animationFrameId = null;
    let videoFrameId = null;
    let settled = false;

    const cleanup = () => {
      video.removeEventListener('ended', onEnded);
      video.removeEventListener('error', onError);
      signal?.removeEventListener('abort', onAbort);
      if (animationFrameId !== null) {
        if (typeof globalThis.cancelAnimationFrame === 'function') {
          globalThis.cancelAnimationFrame(animationFrameId);
        } else {
          globalThis.clearTimeout(animationFrameId);
        }
      }
      if (videoFrameId !== null) video.cancelVideoFrameCallback?.(videoFrameId);
    };

    const finish = (error) => {
      if (settled) return;
      settled = true;
      video.pause();
      cleanup();
      if (error) reject(error);
      else resolve();
    };

    const onEnded = () => finish();
    const onError = () => finish(mediaError(video, 'The source video failed during export'));
    const onAbort = () => finish(abortError(signal));

    const scheduleFrame = () => {
      if (typeof video.requestVideoFrameCallback === 'function') {
        videoFrameId = video.requestVideoFrameCallback(render);
      } else if (typeof globalThis.requestAnimationFrame === 'function') {
        animationFrameId = globalThis.requestAnimationFrame(render);
      } else {
        animationFrameId = globalThis.setTimeout(render, 1000 / FRAME_RATE);
      }
    };

    const render = () => {
      if (settled) return;
      animationFrameId = null;
      videoFrameId = null;

      if (recorderError()) {
        finish(recorderError());
        return;
      }

      try {
        drawVideoFrame(context, video, canvas);
      } catch (error) {
        finish(new Error(
          `Could not draw the source video. Check that its URL permits cross-origin media access. ${
            error?.message || ''
          }`.trim(),
        ));
        return;
      }

      const elapsed = Math.max(0, Math.min(segment.end - segment.start, video.currentTime - segment.start));
      emit(onProgress, Math.min(1, (completedDuration + elapsed) / totalDuration));

      if (video.currentTime >= segment.end - TIME_EPSILON || video.ended) {
        finish();
      } else {
        scheduleFrame();
      }
    };

    video.addEventListener('ended', onEnded, { once: true });
    video.addEventListener('error', onError, { once: true });
    signal?.addEventListener('abort', onAbort, { once: true });

    if (signal?.aborted) {
      onAbort();
      return;
    }

    scheduleFrame();
    try {
      const playing = video.play();
      if (playing && typeof playing.catch === 'function') {
        playing.catch((error) => finish(toError(
          error,
          'Video playback was blocked. Start export from a user gesture.',
        )));
      }
    } catch (error) {
      finish(toError(error, 'Video playback was blocked. Start export from a user gesture.'));
    }
  });
}

function stopTracks(stream, stoppedTracks) {
  stream?.getTracks?.().forEach((track) => {
    if (stoppedTracks.has(track)) return;
    stoppedTracks.add(track);
    try { track.stop(); } catch { /* no-op */ }
  });
}

/**
 * Export the included rally intervals as one chronological video Blob.
 * Rally times are expressed in seconds. Supported selection flags are
 * `included`, `include`, `selected`, and `keep` (included by default).
 */
export async function exportRallies({
  sourceUrl,
  rallies,
  width,
  height,
  keepAudio = true,
  onProgress,
  onPhase,
  signal,
} = {}) {
  if (typeof document === 'undefined') {
    throw new Error('Video export requires a browser document.');
  }
  if (typeof globalThis.MediaRecorder !== 'function') {
    throw new Error('MediaRecorder is not supported by this browser.');
  }
  if (typeof globalThis.MediaStream !== 'function') {
    throw new Error('MediaStream is not supported by this browser.');
  }
  if (typeof sourceUrl !== 'string' || !sourceUrl.trim()) {
    throw new TypeError('sourceUrl must be a non-empty URL string.');
  }
  throwIfAborted(signal);

  let host;
  let video;
  let canvas;
  let canvasStream;
  let outputStream;
  let audioCapture;
  let preparedWebAudio;
  let recorder;
  let recorderError = null;
  const stoppedTracks = new Set();

  emit(onProgress, 0);
  emit(onPhase, 'loading');

  try {
    ({ host, video, canvas } = createOffscreenElements());

    if (typeof canvas.captureStream !== 'function') {
      throw new Error('Canvas video capture is not supported by this browser.');
    }

    video.muted = !keepAudio;
    if (keepAudio) preparedWebAudio = prepareWebAudio(video);

    await loadVideo(video, sourceUrl, signal);
    const segments = normalizeRallies(rallies, video.duration);
    const dimensions = targetDimensions(video, width, height);
    canvas.width = dimensions.width;
    canvas.height = dimensions.height;

    const context = canvas.getContext('2d', { alpha: false });
    if (!context) throw new Error('A 2D canvas context is required to export video.');

    emit(onPhase, 'preparing');
    await seekVideo(video, segments[0].start, signal);
    drawVideoFrame(context, video, canvas);

    canvasStream = canvas.captureStream(FRAME_RATE);
    const videoTracks = canvasStream.getVideoTracks();
    if (!videoTracks.length) {
      throw new Error('The browser could not create a canvas video track.');
    }

    outputStream = new MediaStream();
    outputStream.addTrack(videoTracks[0]);

    if (keepAudio) {
      audioCapture = await getAudioCapture(video, preparedWebAudio, signal);
      preparedWebAudio = audioCapture === preparedWebAudio ? null : preparedWebAudio;
      // Web Audio reroutes playback to its MediaStream destination. Native
      // capture does not, so mute the hidden source element in that fallback.
      video.muted = !audioCapture.context;
      for (const track of audioCapture.tracks) outputStream.addTrack(track);
    }

    const mimeType = chooseMimeType();
    recorder = createRecorder(outputStream, mimeType);
    const chunks = [];

    recorder.addEventListener('dataavailable', (event) => {
      if (event.data?.size) chunks.push(event.data);
    });
    recorder.addEventListener('error', (event) => {
      recorderError = toError(event.error, 'The video recorder failed.');
    });

    recorder.start(1000);
    emit(onPhase, 'recording');

    const totalDuration = segments.reduce((sum, segment) => sum + segment.end - segment.start, 0);
    let completedDuration = 0;

    for (let index = 0; index < segments.length; index += 1) {
      throwIfAborted(signal);
      const segment = segments[index];

      if (index > 0) {
        await seekVideo(video, segment.start, signal);
        drawVideoFrame(context, video, canvas);
        await resumeRecorder(recorder, signal);
      }

      await playSegment({
        video,
        canvas,
        context,
        segment,
        completedDuration,
        totalDuration,
        onProgress,
        recorderError: () => recorderError,
        signal,
      });

      completedDuration += segment.end - segment.start;
      emit(onProgress, Math.min(1, completedDuration / totalDuration));

      if (index < segments.length - 1) {
        await pauseRecorder(recorder, signal);
      }
    }

    emit(onPhase, 'finalizing');
    throwIfAborted(signal);
    await stopRecorder(recorder, signal);
    if (recorderError) throw recorderError;
    if (!chunks.length) throw new Error('The browser produced no encoded video data.');

    const outputType = recorder.mimeType || mimeType || chunks[0].type || 'video/webm';
    const blob = new Blob(chunks, { type: outputType });
    if (!blob.size) throw new Error('The browser produced an empty video file.');

    emit(onProgress, 1);
    emit(onPhase, 'complete');
    return blob;
  } catch (error) {
    emit(onPhase, error?.name === 'AbortError' ? 'cancelled' : 'error');
    throw toError(error, 'Could not export rallies.');
  } finally {
    video?.pause?.();

    if (recorder && recorder.state !== 'inactive') {
      try { recorder.stop(); } catch { /* no-op */ }
    }

    stopTracks(outputStream, stoppedTracks);
    stopTracks(canvasStream, stoppedTracks);
    stopTracks(audioCapture?.stream, stoppedTracks);
    audioCapture?.tracks?.forEach((track) => {
      if (!stoppedTracks.has(track)) {
        stoppedTracks.add(track);
        try { track.stop(); } catch { /* no-op */ }
      }
    });

    const webAudio = audioCapture?.context ? audioCapture : preparedWebAudio;
    if (webAudio) {
      try { webAudio.source?.disconnect(); } catch { /* no-op */ }
      try { await webAudio.context.close(); } catch { /* no-op */ }
    }

    if (video) {
      try {
        video.removeAttribute('src');
        video.load();
      } catch {
        // no-op
      }
    }
    host?.remove();
  }
}

/** Trigger a normal browser download for an exported Blob. */
export function downloadBlob(blob, filename) {
  if (typeof document === 'undefined' ||
      typeof globalThis.URL?.createObjectURL !== 'function' ||
      typeof globalThis.URL?.revokeObjectURL !== 'function') {
    throw new Error('Blob downloads are not supported in this environment.');
  }
  if (!blob || typeof blob.size !== 'number') {
    throw new TypeError('blob must be a Blob-like object.');
  }

  const parent = document.body || document.documentElement;
  if (!parent) throw new Error('A document root is required to download a Blob.');

  const objectUrl = globalThis.URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = objectUrl;
  const defaultFilename = String(blob.type || '').includes('mp4')
    ? 'table-tennis-rallies.mp4'
    : 'table-tennis-rallies.webm';
  link.download = String(filename || defaultFilename);
  link.style.display = 'none';

  try {
    parent.appendChild(link);
    link.click();
  } catch (error) {
    globalThis.URL.revokeObjectURL(objectUrl);
    throw toError(error, 'Could not start the video download.');
  } finally {
    link.remove();
  }

  // Give Safari time to consume the URL after the synthetic click.
  globalThis.setTimeout(() => globalThis.URL.revokeObjectURL(objectUrl), 1000);
}
