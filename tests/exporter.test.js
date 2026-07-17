import assert from "node:assert/strict";
import test from "node:test";

import { chooseMimeType, exportRallies } from "../src/exporter.js";

test("chooseMimeType selects the first supported recording format", () => {
  const original = globalThis.MediaRecorder;
  globalThis.MediaRecorder = class FakeRecorder {
    static isTypeSupported(type) {
      return type === "video/webm;codecs=vp8,opus" || type === "video/webm";
    }
  };

  try {
    assert.equal(chooseMimeType(), "video/webm;codecs=vp8,opus");
  } finally {
    if (original === undefined) delete globalThis.MediaRecorder;
    else globalThis.MediaRecorder = original;
  }
});

test("exportRallies reports its browser-only requirement in Node", async () => {
  await assert.rejects(
    exportRallies({ sourceUrl: "blob:test", rallies: [{ start: 0, end: 2 }] }),
    /browser document/i,
  );
});

test("exportRallies honors an already-aborted export signal", async () => {
  const originals = {
    document: globalThis.document,
    MediaRecorder: globalThis.MediaRecorder,
    MediaStream: globalThis.MediaStream,
  };
  globalThis.document = {};
  globalThis.MediaRecorder = class FakeRecorder {};
  globalThis.MediaStream = class FakeStream {};
  const controller = new AbortController();
  controller.abort();

  try {
    await assert.rejects(
      exportRallies({
        sourceUrl: "blob:test",
        rallies: [{ start: 0, end: 2 }],
        signal: controller.signal,
      }),
      (error) => error?.name === "AbortError",
    );
  } finally {
    for (const [key, value] of Object.entries(originals)) {
      if (value === undefined) delete globalThis[key];
      else globalThis[key] = value;
    }
  }
});
