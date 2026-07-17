import assert from "node:assert/strict";
import test from "node:test";

import {
  buildDemoRallies,
  clamp,
  detectRallies,
  formatDuration,
  formatTime,
  mergeRallyIntervals,
  percentile,
} from "../src/detector.js";

test("formatTime produces media timestamps and handles invalid input", () => {
  assert.equal(formatTime(0), "0:00");
  assert.equal(formatTime(65.9), "1:05");
  assert.equal(formatTime(3661), "1:01:01");
  assert.equal(formatTime(-12), "0:00");
  assert.equal(formatTime(Number.NaN), "0:00");
});

test("formatDuration produces compact human-readable labels", () => {
  assert.equal(formatDuration(14.6), "15s");
  assert.equal(formatDuration(60), "1m");
  assert.equal(formatDuration(125), "2m 5s");
  assert.equal(formatDuration(7380), "2h 3m");
});

test("clamp supports reversed bounds and percentile interpolates a copy", () => {
  assert.equal(clamp(12, 0, 10), 10);
  assert.equal(clamp(4, 10, 0), 4);
  assert.equal(clamp(Number.NaN, 2, 8), 2);

  const values = [40, 10, 30, 20];
  assert.equal(percentile(values, 0.5), 25);
  assert.equal(percentile(values, 75), 32.5);
  assert.deepEqual(values, [40, 10, 30, 20]);
  assert.equal(percentile([], 0.5), 0);
});

test("detectRallies bridges short gaps and applies bounded roll", () => {
  const samples = [
    { time: 0, score: 0.05 },
    { time: 1, score: 0.08 },
    { time: 2, score: 0.8 },
    { time: 3, score: 0.72 },
    { time: 4, score: 0.1 },
    { time: 5, score: 0.91 },
    { time: 6, score: 0.83 },
    { time: 7, score: 0.09 },
  ];

  const rallies = detectRallies(samples, 8, {
    threshold: 0.5,
    gapBridge: 2.1,
    preRoll: 0.5,
    postRoll: 0.75,
    minDuration: 1,
    maxDuration: 20,
  });

  assert.equal(rallies.length, 1);
  assert.equal(rallies[0].start, 1.5);
  assert.equal(rallies[0].end, 6.75);
  assert.equal(rallies[0].duration, 5.25);
  assert.equal(rallies[0].sampleCount, 4);
  assert.ok(rallies[0].confidence >= 0 && rallies[0].confidence <= 1);
});

test("detectRallies filters tiny clips and splits clips at maxDuration", () => {
  const samples = Array.from({ length: 13 }, (_, time) => ({ time, score: 0.9 }));
  const rallies = detectRallies(samples, 12, {
    threshold: 0.5,
    gapBridge: 1.1,
    preRoll: 0,
    postRoll: 0,
    minDuration: 2,
    maxDuration: 5,
  });

  assert.equal(rallies.length, 3);
  assert.ok(rallies.every((rally) => rally.duration <= 5));
  assert.deepEqual(
    rallies.map(({ start, end }) => [start, end]),
    [
      [0, 4],
      [4, 8],
      [8, 12],
    ],
  );

  assert.deepEqual(
    detectRallies([{ time: 4, score: 1 }], 10, {
      threshold: 0.5,
      preRoll: 0.1,
      postRoll: 0.1,
      minDuration: 1,
    }),
    [],
  );
});

test("detected IDs are stable and malformed samples are ignored", () => {
  const samples = [
    { time: 1, score: 0.8 },
    { time: Number.NaN, score: 1 },
    { time: 2, score: 0.9 },
    { time: 7, score: 0.95 },
    { time: 8, score: 0.88 },
  ];
  const options = {
    threshold: 0.5,
    gapBridge: 1.1,
    preRoll: 0.25,
    postRoll: 0.5,
    minDuration: 1,
  };

  const first = detectRallies(samples, 10, options);
  const second = detectRallies([...samples].reverse(), 10, options);
  assert.equal(first.length, 2);
  assert.deepEqual(
    first.map((rally) => rally.id),
    second.map((rally) => rally.id),
  );
});

test("buildDemoRallies is deterministic, bounded, and useful at default length", () => {
  const first = buildDemoRallies();
  const second = buildDemoRallies(1382);

  assert.deepEqual(first, second);
  assert.ok(first.length > 20);
  assert.ok(first.every((rally) => rally.start >= 0 && rally.end <= 1382));
  assert.ok(first.every((rally) => rally.duration > 0));
  assert.equal(new Set(first.map((rally) => rally.id)).size, first.length);
  assert.deepEqual(buildDemoRallies(1), []);
});

test("mergeRallyIntervals unions overlaps and ignores excluded clips", () => {
  const merged = mergeRallyIntervals([
    { start: 10, end: 15, included: true },
    { start: 14, end: 19, included: true },
    { start: 22, end: 30, included: false },
    { start: -4, end: 2, included: true },
    { start: 28, end: 42, included: true },
  ], 36);

  assert.deepEqual(merged, [
    { start: 0, end: 2 },
    { start: 10, end: 19 },
    { start: 28, end: 36 },
  ]);
});
