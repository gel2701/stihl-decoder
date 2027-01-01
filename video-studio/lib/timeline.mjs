/**
 * Timeline mapping: source time <-> output time after silence removal,
 * intro card and outro card.
 */
import { round } from './util.mjs';

export function computeKeptSegments(duration, silences = [], removeSilence = false, { pad = 0.15 } = {}) {
  const safeDuration = Math.max(0.1, Number(duration) || 0.1);
  if (!removeSilence || !Array.isArray(silences) || silences.length === 0) {
    return [{ start: 0, end: round(safeDuration) }];
  }
  const gaps = [];
  for (const s of [...silences].sort((a, b) => a.start - b.start)) {
    const gapStart = Math.max(0, Number(s.start) + pad);
    const gapEnd = Math.min(safeDuration, Number(s.end) - pad);
    if (gapEnd - gapStart >= 0.25) gaps.push({ start: gapStart, end: gapEnd });
  }
  if (!gaps.length) return [{ start: 0, end: round(safeDuration) }];
  // Never remove more than 40% of the video: the instruction content stays intact.
  const totalGap = gaps.reduce((sum, g) => sum + (g.end - g.start), 0);
  if (totalGap > safeDuration * 0.4) {
    return [{ start: 0, end: round(safeDuration) }];
  }
  const merged = [];
  for (const gap of gaps) {
    const last = merged[merged.length - 1];
    if (last && gap.start <= last.end + 0.05) last.end = Math.max(last.end, gap.end);
    else merged.push({ ...gap });
  }
  const kept = [];
  let cursor = 0;
  for (const gap of merged) {
    if (gap.start > cursor) kept.push({ start: round(cursor), end: round(gap.start) });
    cursor = Math.max(cursor, gap.end);
  }
  if (cursor < safeDuration) kept.push({ start: round(cursor), end: round(safeDuration) });
  return kept.filter((s) => s.end - s.start > 0.05);
}

export function buildTimeline({ duration, silences, removeSilence, introSeconds = 0, outroSeconds = 0 }) {
  const kept = computeKeptSegments(duration, silences, removeSilence);
  const offsets = [];
  let acc = 0;
  for (const seg of kept) {
    offsets.push({ ...seg, outputStart: round(acc), outputEnd: round(acc + (seg.end - seg.start)) });
    acc += seg.end - seg.start;
  }
  const contentDuration = acc;
  const totalDuration = round(introSeconds + contentDuration + outroSeconds);
  const removed = [];
  let cursor = 0;
  for (const seg of kept) {
    if (seg.start > cursor) removed.push({ start: round(cursor), end: round(seg.start) });
    cursor = seg.end;
  }
  if (cursor < duration) removed.push({ start: round(cursor), end: round(duration) });

  function mapSourceToOutput(t, { clampToContent = true } = {}) {
    const time = Math.min(Math.max(0, Number(t) || 0), duration);
    for (let i = 0; i < kept.length; i += 1) {
      const seg = kept[i];
      if (time < seg.start) {
        // Inside a removed gap: map to the start of the next kept segment.
        return round(introSeconds + offsets[i].outputStart);
      }
      if (time <= seg.end) {
        return round(introSeconds + offsets[i].outputStart + (time - seg.start));
      }
    }
    const last = offsets[offsets.length - 1];
    return round(introSeconds + (clampToContent ? last.outputEnd : contentDuration));
  }

  return {
    kept,
    offsets,
    removed,
    introSeconds,
    outroSeconds,
    contentDuration: round(contentDuration),
    totalDuration,
    removedSeconds: round(duration - contentDuration),
    mapSourceToOutput
  };
}
