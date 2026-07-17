/**
 * Pure helpers for turning a stream of activity scores into editable rally
 * intervals. The module deliberately has no browser or media dependencies so
 * it can also run in a Web Worker and be covered by Node tests.
 */

const DEFAULTS = Object.freeze({
  gapBridge: 1.4,
  preRoll: 0.65,
  postRoll: 0.85,
  minDuration: 1.5,
  maxDuration: 45,
  minConfidence: 0,
});

const finiteNumber = (value, fallback = 0) => {
  const number = Number(value);
  return Number.isFinite(number) ? number : fallback;
};

const round = (value, places = 3) => {
  const factor = 10 ** places;
  return Math.round((value + Number.EPSILON) * factor) / factor;
};

/** Clamp a value to an inclusive range. Reversed bounds are accepted. */
export function clamp(value, min, max) {
  const first = finiteNumber(min);
  const second = finiteNumber(max, first);
  const lower = Math.min(first, second);
  const upper = Math.max(first, second);
  return Math.min(upper, Math.max(lower, finiteNumber(value, lower)));
}

/**
 * Return an interpolated percentile without mutating the input array.
 * `position` accepts either a fraction (0..1) or a percentage (0..100).
 * Non-finite values are ignored; an empty input returns 0.
 */
export function percentile(values, position) {
  if (!Array.isArray(values)) return 0;

  const sorted = values
    .map(Number)
    .filter(Number.isFinite)
    .sort((a, b) => a - b);

  if (sorted.length === 0) return 0;
  if (sorted.length === 1) return sorted[0];

  const requested = finiteNumber(position);
  const fraction = clamp(requested > 1 ? requested / 100 : requested, 0, 1);
  const index = (sorted.length - 1) * fraction;
  const lowerIndex = Math.floor(index);
  const upperIndex = Math.ceil(index);
  const weight = index - lowerIndex;

  return sorted[lowerIndex] * (1 - weight) + sorted[upperIndex] * weight;
}

/** Format a media timestamp as M:SS or H:MM:SS. */
export function formatTime(seconds) {
  const total = Math.max(0, Math.floor(finiteNumber(seconds)));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const remainder = total % 60;

  if (hours > 0) {
    return `${hours}:${String(minutes).padStart(2, "0")}:${String(remainder).padStart(2, "0")}`;
  }

  return `${minutes}:${String(remainder).padStart(2, "0")}`;
}

/** Format an elapsed duration using compact, human-readable units. */
export function formatDuration(seconds) {
  const total = Math.max(0, Math.round(finiteNumber(seconds)));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const remainder = total % 60;

  if (hours > 0) {
    return `${hours}h${minutes > 0 ? ` ${minutes}m` : ""}`;
  }
  if (minutes > 0) {
    return `${minutes}m${remainder > 0 ? ` ${remainder}s` : ""}`;
  }
  return `${remainder}s`;
}

/**
 * Return the chronological union of included rally intervals. UI summaries
 * and export planning can share this so overlapping edits are counted once.
 */
export function mergeRallyIntervals(rallies, duration = Infinity) {
  const limit = Number.isFinite(Number(duration)) && Number(duration) >= 0
    ? Number(duration)
    : Infinity;
  const intervals = (Array.isArray(rallies) ? rallies : [])
    .filter((rally) => rally && rally.included !== false && rally.include !== false)
    .map((rally) => ({
      start: Math.max(0, Number(rally.start)),
      end: Math.min(limit, Number(rally.end)),
    }))
    .filter((rally) => Number.isFinite(rally.start) && Number.isFinite(rally.end) && rally.end > rally.start)
    .sort((a, b) => a.start - b.start || a.end - b.end);

  const merged = [];
  for (const interval of intervals) {
    const previous = merged.at(-1);
    if (previous && interval.start <= previous.end) previous.end = Math.max(previous.end, interval.end);
    else merged.push({ ...interval });
  }
  return merged;
}

function optionNumber(options, names, fallback, minimum = 0) {
  for (const name of names) {
    if (Number.isFinite(Number(options?.[name]))) {
      return Math.max(minimum, Number(options[name]));
    }
  }
  return fallback;
}

function normalizeSamples(samples, videoDuration) {
  const cleaned = (Array.isArray(samples) ? samples : [])
    .map((sample) => ({
      time: Number(sample?.time),
      score: Number(sample?.score),
    }))
    .filter(
      (sample) =>
        Number.isFinite(sample.time) &&
        Number.isFinite(sample.score) &&
        sample.time >= 0 &&
        sample.time <= videoDuration,
    )
    .sort((a, b) => a.time - b.time || b.score - a.score);

  // Several analyzers can report the same instant. A maximum preserves a
  // short hit instead of diluting it while making cluster boundaries unique.
  const deduplicated = [];
  for (const sample of cleaned) {
    const previous = deduplicated.at(-1);
    if (previous && Math.abs(previous.time - sample.time) < 1e-9) {
      previous.score = Math.max(previous.score, sample.score);
    } else {
      deduplicated.push(sample);
    }
  }
  return deduplicated;
}

function automaticThreshold(scores) {
  if (scores.length === 0) return Infinity;

  const floor = percentile(scores, 0.5);
  const high = percentile(scores, 0.9);
  const peak = Math.max(...scores);

  // The floor/peak blend remains useful when active frames occupy more than
  // ten percent of the stream and avoids treating an all-zero stream as live.
  if (peak <= 0) return Number.EPSILON;
  const spread = Math.max(0, Math.max(high, peak * 0.82) - floor);
  return floor + spread * 0.42;
}

function createStableId(start, end) {
  const startMillis = Math.round(start * 1000).toString(36);
  const endMillis = Math.round(end * 1000).toString(36);
  return `rally-${startMillis}-${endMillis}`;
}

function confidenceFor(samples, threshold, allScores) {
  if (samples.length === 0) return 0;

  const scores = samples.map((sample) => sample.score);
  const peak = Math.max(...scores);
  const mean = scores.reduce((sum, score) => sum + score, 0) / scores.length;
  const ceiling = Math.max(peak, percentile(allScores, 0.95), threshold + 1e-6);
  const strength = clamp((mean - threshold) / (ceiling - threshold), 0, 1);
  const peakStrength = clamp((peak - threshold) / (ceiling - threshold), 0, 1);

  return round(clamp(0.55 + strength * 0.3 + peakStrength * 0.15, 0, 1), 2);
}

function splitToMaximum(start, end, maximum) {
  const length = end - start;
  if (!Number.isFinite(maximum) || length <= maximum) return [[start, end]];

  const count = Math.ceil(length / maximum);
  const chunkLength = length / count;
  return Array.from({ length: count }, (_, index) => [
    start + chunkLength * index,
    index === count - 1 ? end : start + chunkLength * (index + 1),
  ]);
}

/**
 * Detect active table-tennis intervals from `{ time, score }` samples.
 *
 * Supported options (aliases in parentheses):
 * - threshold (`activityThreshold`)
 * - gapBridge (`maxGap`, `bridgeGap`)
 * - preRoll / postRoll
 * - minDuration (`minRallyDuration`)
 * - maxDuration (`maxRallyDuration`)
 * - minConfidence
 */
export function detectRallies(samples, duration, options = {}) {
  const requestedDuration = finiteNumber(duration);
  const lastSampleTime = Array.isArray(samples)
    ? Math.max(0, ...samples.map((sample) => finiteNumber(sample?.time)))
    : 0;
  const videoDuration = Math.max(0, requestedDuration || lastSampleTime);
  if (videoDuration <= 0) return [];

  const normalized = normalizeSamples(samples, videoDuration);
  if (normalized.length === 0) return [];

  const scores = normalized.map((sample) => sample.score);
  const explicitThreshold = [options.threshold, options.activityThreshold].find((value) =>
    Number.isFinite(Number(value)),
  );
  const threshold =
    explicitThreshold === undefined ? automaticThreshold(scores) : Number(explicitThreshold);
  const gapBridge = optionNumber(
    options,
    ["gapBridge", "maxGap", "bridgeGap", "maxIdleGap"],
    DEFAULTS.gapBridge,
  );
  const preRoll = optionNumber(options, ["preRoll"], DEFAULTS.preRoll);
  const postRoll = optionNumber(options, ["postRoll"], DEFAULTS.postRoll);
  const minDuration = optionNumber(
    options,
    ["minDuration", "minRallyDuration"],
    DEFAULTS.minDuration,
  );
  const maxDuration = optionNumber(
    options,
    ["maxDuration", "maxRallyDuration"],
    DEFAULTS.maxDuration,
    Number.EPSILON,
  );
  const minConfidence = clamp(
    optionNumber(options, ["minConfidence"], DEFAULTS.minConfidence),
    0,
    1,
  );

  const active = normalized.filter((sample) => sample.score >= threshold);
  if (active.length === 0) return [];

  const clusters = [];
  let cluster = [active[0]];
  for (let index = 1; index < active.length; index += 1) {
    const sample = active[index];
    const previous = active[index - 1];
    if (sample.time - previous.time <= gapBridge) {
      cluster.push(sample);
    } else {
      clusters.push(cluster);
      cluster = [sample];
    }
  }
  clusters.push(cluster);

  const rallies = [];
  for (const activeSamples of clusters) {
    const rawStart = activeSamples[0].time;
    const rawEnd = activeSamples.at(-1).time;
    const paddedStart = clamp(rawStart - preRoll, 0, videoDuration);
    const paddedEnd = clamp(rawEnd + postRoll, 0, videoDuration);

    for (const [chunkStart, chunkEnd] of splitToMaximum(
      paddedStart,
      paddedEnd,
      maxDuration,
    )) {
      const start = round(chunkStart);
      const end = round(chunkEnd);
      const clipDuration = round(end - start);
      if (clipDuration < minDuration || clipDuration <= 0) continue;

      const chunkSamples = activeSamples.filter(
        (sample) => sample.time >= chunkStart && sample.time <= chunkEnd,
      );
      const relevantSamples = chunkSamples.length > 0 ? chunkSamples : activeSamples;
      const confidence = confidenceFor(relevantSamples, threshold, scores);
      if (confidence < minConfidence) continue;

      const peakScore = Math.max(...relevantSamples.map((sample) => sample.score));
      const averageScore =
        relevantSamples.reduce((sum, sample) => sum + sample.score, 0) /
        relevantSamples.length;

      rallies.push({
        id: createStableId(start, end),
        start,
        end,
        duration: clipDuration,
        confidence,
        peakScore: round(peakScore),
        averageScore: round(averageScore),
        sampleCount: relevantSamples.length,
      });
    }
  }

  return rallies;
}

/**
 * Build deterministic, realistically irregular intervals for an upload/demo
 * state before a real analyzer has produced samples.
 */
export function buildDemoRallies(duration = 1382) {
  const videoDuration = Math.max(0, finiteNumber(duration));
  if (videoDuration < 2) return [];

  // A local seeded generator makes fixtures stable without overriding or
  // depending on global Math.random.
  let seed = 0x19c0ffee;
  const random = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 0x100000000;
  };

  const rallies = [];
  let cursor = Math.min(7, videoDuration * 0.04);
  while (cursor < videoDuration - 1.5) {
    cursor += 12 + random() * 24;
    if (cursor >= videoDuration - 1.5) break;

    const rallyLength = 3.2 + random() * 9.8;
    const start = round(cursor);
    const end = round(Math.min(videoDuration, start + rallyLength));
    if (end - start < 1.5) break;

    const confidence = round(0.82 + random() * 0.16, 2);
    rallies.push({
      id: createStableId(start, end),
      start,
      end,
      duration: round(end - start),
      confidence,
      peakScore: round(0.78 + random() * 0.21),
      averageScore: round(0.64 + random() * 0.2),
      sampleCount: Math.max(2, Math.round((end - start) * 2)),
    });
    cursor = end;
  }

  return rallies;
}
