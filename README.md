# RallyCut

RallyCut is a dependency-free browser app for turning a full table-tennis phone recording into a short coaching reel. It combines sharp audio transients with low-resolution frame motion, groups those signals into rallies, and gives the player a fast review pass before export.

## Run it

```bash
npm run dev
```

Then open `http://127.0.0.1:4173`. No install step is required.

Useful checks:

```bash
npm run check
npm test
```

## Workflow

1. Drop an MP4, MOV, or WebM match recording into the upload card.
2. RallyCut analyzes impact audio and sampled frame motion entirely in the browser. Short files use direct audio decoding; larger phone recordings use a bounded-memory accelerated playback scan.
3. Review the condensed playback, keep or remove clips, trim either edge, or add a missed rally.
4. Export the selected intervals as one video using `MediaRecorder` and canvas capture.

The **Explore a sample match** action opens the complete editor without needing a video file.

## Privacy and practical limits

- The source video is referenced with a local object URL and is not uploaded.
- Larger recordings are scanned at an accelerated playback rate to avoid expanding an entire long audio track in memory, so they can take several minutes to analyze.
- Export runs approximately in real time because the selected intervals are re-recorded in the browser.
- Output is normally WebM in Chrome/Firefox and may be MP4 in Safari, depending on supported `MediaRecorder` codecs.
- Fixed, full-court recordings with audible ball contact produce the best automatic cuts. Detection is intentionally editable because echoes, spectators, camera shake, or background play can create uncertain boundaries.
