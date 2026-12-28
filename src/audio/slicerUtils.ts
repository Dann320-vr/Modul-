import type { HornSlice } from '../types/sound';

export const MAX_SLICES = 48;
export const MIN_SLICE_DURATION_SEC = 0.03;

function makeSliceId(index: number, startSec: number): string {
  return `slice-${index}-${Math.round(startSec * 1000)}`;
}

/**
 * Generates N equal-length slices spanning [0, durationSec].
 */
export function createEqualSlices(durationSec: number, count: number): HornSlice[] {
  const safeDur = Math.max(0.05, durationSec);
  const safeCount = Math.max(1, Math.min(MAX_SLICES, Math.floor(count)));
  const step = safeDur / safeCount;
  const slices: HornSlice[] = [];
  for (let i = 0; i < safeCount; i++) {
    const startSec = Number((i * step).toFixed(4));
    const endSec = i === safeCount - 1 ? Number(safeDur.toFixed(4)) : Number(((i + 1) * step).toFixed(4));
    slices.push({
      id: makeSliceId(i, startSec),
      startSec,
      endSec,
      gain: 1,
      pitchSemitones: 0,
      reverse: false,
    });
  }
  return slices;
}

/**
 * Computes a percentile (0..1) from a non-empty Float32Array without mutating it.
 */
function computePercentile(values: Float32Array, p: number): number {
  if (values.length === 0) return 0;
  const sorted = Float32Array.from(values).sort();
  const clamped = Math.max(0, Math.min(1, p));
  const idx = Math.min(sorted.length - 1, Math.floor(clamped * (sorted.length - 1)));
  return sorted[idx] ?? 0;
}

/**
 * Detects isolated horn notes separated by silent pauses (FL Studio Edison / Slicex style).
 * Uses a noise-floor-aware RMS envelope gate with hysteresis and hold-off so:
 *  - silent gaps between notes are skipped (trimmed startSec & endSec per note),
 *  - vibrato/flutter inside one sustained horn note never splits it into multiple slices.
 */
export function detectTransientSlices(
  samples: ArrayLike<number>,
  sampleRate: number,
  sensitivity: number, // 0..100 (higher = catches quieter/closer notes)
  maxSlices = MAX_SLICES
): HornSlice[] {
  const safeRate = Math.max(1000, sampleRate);
  const totalLen = samples.length;
  const durationSec = totalLen / safeRate;
  if (totalLen === 0 || durationSec <= MIN_SLICE_DURATION_SEC) {
    return createEqualSlices(Math.max(MIN_SLICE_DURATION_SEC, durationSec), 1);
  }

  // 10ms RMS window with 5ms hop gives tight note boundaries without jitter
  const windowSize = Math.max(32, Math.floor(safeRate * 0.01));
  const hopSize = Math.max(16, Math.floor(safeRate * 0.005));
  const frameCount = Math.max(1, Math.floor((totalLen - 1) / hopSize) + 1);
  const rawEnergy = new Float32Array(frameCount);
  let maxEnergy = 0;

  for (let f = 0; f < frameCount; f++) {
    const start = f * hopSize;
    const end = Math.min(totalLen, start + windowSize);
    let sumSq = 0;
    for (let i = start; i < end; i++) {
      const v = samples[i] ?? 0;
      sumSq += v * v;
    }
    const rms = Math.sqrt(sumSq / Math.max(1, end - start));
    rawEnergy[f] = rms;
    if (rms > maxEnergy) maxEnergy = rms;
  }

  if (maxEnergy < 1e-4) {
    return createEqualSlices(durationSec, Math.min(8, maxSlices));
  }

  // Light 3-frame smoothing removes single-cycle ripple while preserving attack/release edges
  const energy = new Float32Array(frameCount);
  for (let f = 0; f < frameCount; f++) {
    const prev = rawEnergy[Math.max(0, f - 1)] ?? 0;
    const curr = rawEnergy[f] ?? 0;
    const next = rawEnergy[Math.min(frameCount - 1, f + 1)] ?? 0;
    energy[f] = (prev + curr * 2 + next) * 0.25;
  }

  // Estimate peak & background noise floor robustly so hiss in silent gaps is ignored
  const p98 = computePercentile(energy, 0.98);
  const refPeak = Math.max(p98, maxEnergy * 0.65);
  const p15 = computePercentile(energy, 0.15);
  const noiseFloor = p15 < refPeak * 0.28 ? p15 : 0;
  const dynamicRange = Math.max(1e-5, refPeak - noiseFloor);

  // Sensitivity 0..100: higher detects quieter notes & shorter gaps
  const sensNorm = Math.max(0, Math.min(100, sensitivity)) / 100;
  const openRatio = 0.24 - sensNorm * 0.20; // 0.24 (low) -> 0.13 (55%) -> 0.04 (high)
  const closeRatio = openRatio * 0.42; // Strong hysteresis prevents note chatter
  const openThreshold = noiseFloor + dynamicRange * openRatio;
  const closeThreshold = noiseFloor + dynamicRange * closeRatio;
  const trimThreshold = noiseFloor + dynamicRange * (closeRatio * 0.35);

  const frameSec = hopSize / safeRate;
  const minSilenceFrames = Math.max(3, Math.round((0.08 - sensNorm * 0.06) / frameSec)); // ~80ms -> 47ms@55 -> 20ms
  const minNoteFrames = Math.max(4, Math.round((0.1 - sensNorm * 0.065) / frameSec)); // ~100ms -> 64ms@55 -> 35ms
  const preRollFrames = Math.max(1, Math.round(0.025 / frameSec)); // look back up to 25ms for true note start
  const startPadSamples = Math.floor(safeRate * 0.002);
  const endPadSamples = Math.floor(safeRate * 0.008);
  const snapRadius = Math.max(8, Math.floor(safeRate * 0.004));

  const regions: Array<{ startFrame: number; endFrame: number }> = [];
  let inNote = false;
  let noteStartFrame = 0;
  let lastLoudFrame = 0;
  let silentCount = 0;

  for (let f = 0; f < frameCount; f++) {
    const val = energy[f] ?? 0;
    if (!inNote) {
      if (val >= openThreshold) {
        // Walk back briefly to include the soft attack right after silence
        const prevEnd = regions.length > 0 ? regions[regions.length - 1].endFrame + 1 : 0;
        let startF = f;
        const limit = Math.max(prevEnd, f - preRollFrames);
        while (startF > limit && (energy[startF - 1] ?? 0) > trimThreshold) {
          startF--;
        }
        inNote = true;
        noteStartFrame = startF;
        lastLoudFrame = f;
        silentCount = 0;
      }
    } else {
      if (val >= closeThreshold) {
        lastLoudFrame = f;
        silentCount = 0;
      } else {
        silentCount++;
        if (silentCount >= minSilenceFrames) {
          // Close the note at the last active frame (excluding the trailing silence)
          let endF = lastLoudFrame;
          const tailLimit = Math.min(f, lastLoudFrame + Math.max(1, Math.floor(minSilenceFrames * 0.35)));
          while (endF < tailLimit && (energy[endF + 1] ?? 0) > trimThreshold) {
            endF++;
          }
          if (endF - noteStartFrame + 1 >= minNoteFrames) {
            regions.push({ startFrame: noteStartFrame, endFrame: endF });
          }
          inNote = false;
          silentCount = 0;
        }
      }
    }
  }

  // Close trailing note cleanly if the audio ends while a note is still sounding
  if (inNote) {
    let endF = lastLoudFrame;
    const tailLimit = Math.min(frameCount - 1, lastLoudFrame + preRollFrames);
    while (endF < tailLimit && (energy[endF + 1] ?? 0) > trimThreshold) {
      endF++;
    }
    if (endF - noteStartFrame + 1 >= minNoteFrames) {
      regions.push({ startFrame: noteStartFrame, endFrame: endF });
    }
  }

  if (regions.length > 0) {
    const limit = Math.min(MAX_SLICES, maxSlices);
    const slices: HornSlice[] = [];
    let prevEndSample = 0;

    for (let i = 0; i < regions.length && slices.length < limit; i++) {
      const reg = regions[i];
      const rawStartSample = Math.max(prevEndSample, reg.startFrame * hopSize - startPadSamples);
      const rawEndSample = Math.min(totalLen, reg.endFrame * hopSize + windowSize + endPadSamples);
      const startSample = findNearestZeroCrossing(samples, rawStartSample, snapRadius);
      const endSample = findNearestZeroCrossing(samples, rawEndSample, snapRadius);

      const safeStartSample = Math.max(prevEndSample, startSample);
      const safeEndSample = Math.min(totalLen, Math.max(safeStartSample + 1, endSample));
      const roughStartSec = safeStartSample / safeRate;
      const endSec = Number((safeEndSample / safeRate).toFixed(4));
      const instantStartSec = findInstantSliceStartSec(samples, safeRate, roughStartSec, endSec);
      const startSec = Number(Math.max(prevEndSample / safeRate, instantStartSec).toFixed(4));

      if (endSec - startSec >= MIN_SLICE_DURATION_SEC) {
        slices.push({
          id: makeSliceId(slices.length, startSec),
          startSec,
          endSec,
          gain: 1,
          pitchSemitones: 0,
          reverse: false,
        });
        prevEndSample = safeEndSample;
      }
    }

    if (slices.length > 0) {
      return slices;
    }
  }

  // Fallback for completely continuous audio with no silent pauses:
  // return one trimmed region spanning the active audio instead of splitting one note arbitrarily.
  let firstActive = 0;
  let lastActive = frameCount - 1;
  while (firstActive < frameCount - 1 && (energy[firstActive] ?? 0) < closeThreshold) firstActive++;
  while (lastActive > firstActive && (energy[lastActive] ?? 0) < closeThreshold) lastActive--;
  const startSec = Number(Math.max(0, (firstActive * hopSize) / safeRate).toFixed(4));
  const endSec = Number(
    Math.min(durationSec, Math.max(startSec + MIN_SLICE_DURATION_SEC, (lastActive * hopSize + windowSize) / safeRate)).toFixed(4)
  );
  return [
    {
      id: makeSliceId(0, startSec),
      startSec,
      endSec,
      gain: 1,
      pitchSemitones: 0,
      reverse: false,
    },
  ];
}

/**
 * Finds the exact instant-trigger start time inside [startSec, endSec] by skipping
 * quiet leading ramp-in/silence (up to maxSkipSec) until the signal crosses 12% of the
 * slice's local peak, snapped just before to the nearest zero crossing.
 */
export function findInstantSliceStartSec(
  samples: ArrayLike<number>,
  sampleRate: number,
  startSec: number,
  endSec: number,
  maxSkipSec = 0.08
): number {
  const safeRate = Math.max(1000, sampleRate);
  const totalLen = samples.length;
  if (totalLen === 0) return startSec;

  const startIdx = Math.max(0, Math.min(totalLen - 1, Math.floor(startSec * safeRate)));
  const endIdx = Math.max(startIdx + 1, Math.min(totalLen, Math.floor(endSec * safeRate)));
  const maxSkipIdx = Math.min(endIdx - Math.max(1, Math.floor(safeRate * 0.02)), startIdx + Math.floor(maxSkipSec * safeRate));
  if (maxSkipIdx <= startIdx) return Number((startIdx / safeRate).toFixed(4));

  // Measure local peak across the slice (or first 0.25s for very long slices)
  const peakEnd = Math.min(endIdx, startIdx + Math.floor(safeRate * 0.25));
  let peak = 0;
  for (let i = startIdx; i < peakEnd; i++) {
    const a = Math.abs(samples[i] ?? 0);
    if (a > peak) peak = a;
  }
  if (peak < 1e-4) return Number((startIdx / safeRate).toFixed(4));

  const threshold = peak * 0.14;
  let hitIdx = startIdx;
  for (let i = startIdx; i < maxSkipIdx; i++) {
    if (Math.abs(samples[i] ?? 0) >= threshold) {
      hitIdx = i;
      break;
    }
  }
  if (hitIdx <= startIdx + 2) return Number((startIdx / safeRate).toFixed(4));

  const zeroRadius = Math.max(8, Math.floor(safeRate * 0.002));
  const snapped = findNearestZeroCrossing(samples, Math.max(startIdx, hitIdx - Math.floor(zeroRadius * 0.5)), zeroRadius);
  const clamped = Math.max(startIdx, Math.min(maxSkipIdx, snapped));
  return Number((clamped / safeRate).toFixed(4));
}

/**
 * Finds the sample index nearest to a zero crossing within searchRadius.
 */
export function findNearestZeroCrossing(
  samples: ArrayLike<number>,
  centerIndex: number,
  searchRadius: number
): number {
  const start = Math.max(1, centerIndex - searchRadius);
  const end = Math.min(samples.length - 1, centerIndex + searchRadius);
  let bestIdx = Math.max(0, Math.min(samples.length - 1, centerIndex));
  let bestDist = Number.POSITIVE_INFINITY;

  for (let i = start; i <= end; i++) {
    const prev = samples[i - 1] ?? 0;
    const curr = samples[i] ?? 0;
    if ((prev <= 0 && curr >= 0) || (prev >= 0 && curr <= 0)) {
      const dist = Math.abs(i - centerIndex);
      if (dist < bestDist) {
        bestDist = dist;
        bestIdx = i;
      }
    }
  }
  return bestIdx;
}

/**
 * Converts sorted start marker times into contiguous non-overlapping HornSlices.
 */
export function markersToSlices(markers: number[], durationSec: number): HornSlice[] {
  const safeDur = Math.max(MIN_SLICE_DURATION_SEC, durationSec);
  const uniqueSorted = Array.from(
    new Set(
      markers
        .map((m) => Number(Math.max(0, Math.min(safeDur - MIN_SLICE_DURATION_SEC, m)).toFixed(4)))
    )
  ).sort((a, b) => a - b);

  if (uniqueSorted.length === 0 || uniqueSorted[0] > 0.005) {
    uniqueSorted.unshift(0);
  }

  const trimmed = uniqueSorted.slice(0, MAX_SLICES);
  return trimmed.map((startSec, i) => ({
    id: makeSliceId(i, startSec),
    startSec,
    endSec:
      i === trimmed.length - 1
        ? Number(safeDur.toFixed(4))
        : Number(trimmed[i + 1].toFixed(4)),
    gain: 1,
    pitchSemitones: 0,
    reverse: false,
  }));
}

/**
 * Inserts a new slice boundary at timeSec by splitting the slice that contains it.
 */
export function splitSliceAtTime(
  slices: HornSlice[],
  timeSec: number,
  durationSec: number
): HornSlice[] {
  if (slices.length >= MAX_SLICES) return slices;
  const targetIdx = slices.findIndex((s) => timeSec > s.startSec && timeSec < s.endSec);
  if (targetIdx === -1) return slices;

  const target = slices[targetIdx];
  const clamped = Math.max(
    target.startSec + MIN_SLICE_DURATION_SEC,
    Math.min(target.endSec - MIN_SLICE_DURATION_SEC, timeSec)
  );
  if (clamped - target.startSec < MIN_SLICE_DURATION_SEC || target.endSec - clamped < MIN_SLICE_DURATION_SEC) {
    return slices;
  }

  const splitTime = Number(Math.min(durationSec, clamped).toFixed(4));
  const left: HornSlice = { ...target, endSec: splitTime };
  const right: HornSlice = {
    id: makeSliceId(targetIdx + 1, splitTime),
    startSec: splitTime,
    endSec: target.endSec,
    gain: target.gain,
    pitchSemitones: target.pitchSemitones,
    reverse: target.reverse,
  };

  return [...slices.slice(0, targetIdx), left, right, ...slices.slice(targetIdx + 1)];
}

function getTimeBoundsForSlice(
  slices: HornSlice[],
  sliceIndex: number,
  durationSec: number
): { minStart: number; maxEnd: number } {
  const curr = slices[sliceIndex];
  if (!curr) return { minStart: 0, maxEnd: Math.max(MIN_SLICE_DURATION_SEC, durationSec) };
  let minStart = 0;
  let maxEnd = Math.max(curr.endSec, durationSec);

  for (let i = 0; i < slices.length; i++) {
    if (i === sliceIndex) continue;
    const other = slices[i];
    if (other.endSec <= curr.startSec + 0.0005 && other.endSec > minStart) {
      minStart = other.endSec;
    }
    if (other.startSec >= curr.endSec - 0.0005 && other.startSec < maxEnd) {
      maxEnd = other.startSec;
    }
  }
  return { minStart, maxEnd };
}

/**
 * Moves a slice's startSec independently without dragging neighboring slices into silence.
 * Respects time-adjacent neighbors even when slices have been reordered.
 */
export function moveSliceStart(
  slices: HornSlice[],
  sliceIndex: number,
  newStartSec: number
): HornSlice[] {
  if (sliceIndex < 0 || sliceIndex >= slices.length) return slices;
  const curr = slices[sliceIndex];
  const { minStart } = getTimeBoundsForSlice(slices, sliceIndex, curr.endSec);
  const maxAllowed = curr.endSec - MIN_SLICE_DURATION_SEC;
  if (minStart >= maxAllowed) return slices;

  const clamped = Number(Math.max(minStart, Math.min(maxAllowed, newStartSec)).toFixed(4));
  const next = slices.slice();
  next[sliceIndex] = { ...curr, startSec: clamped };
  return next;
}

/**
 * Moves a slice's endSec independently without dragging neighboring slices into silence.
 * Respects time-adjacent neighbors even when slices have been reordered.
 */
export function moveSliceEnd(
  slices: HornSlice[],
  sliceIndex: number,
  newEndSec: number,
  durationSec: number
): HornSlice[] {
  if (sliceIndex < 0 || sliceIndex >= slices.length) return slices;
  const curr = slices[sliceIndex];
  const minAllowed = curr.startSec + MIN_SLICE_DURATION_SEC;
  const { maxEnd } = getTimeBoundsForSlice(slices, sliceIndex, durationSec);
  if (minAllowed >= maxEnd) return slices;

  const clamped = Number(Math.max(minAllowed, Math.min(maxEnd, newEndSec)).toFixed(4));
  const next = slices.slice();
  next[sliceIndex] = { ...curr, endSec: clamped };
  return next;
}

/**
 * Moves the boundary between slice[boundaryIndex - 1] and slice[boundaryIndex].
 */
export function moveSliceBoundary(
  slices: HornSlice[],
  boundaryIndex: number,
  newTimeSec: number
): HornSlice[] {
  if (boundaryIndex <= 0 || boundaryIndex >= slices.length) return slices;
  return moveSliceSharedBoundary(slices, boundaryIndex - 1, boundaryIndex, newTimeSec);
}

/**
 * Moves a shared time boundary between any two slices (left.endSec == right.startSec),
 * safe even after slice slots have been reordered.
 */
export function moveSliceSharedBoundary(
  slices: HornSlice[],
  leftIndex: number,
  rightIndex: number,
  newTimeSec: number
): HornSlice[] {
  if (
    leftIndex < 0 ||
    rightIndex < 0 ||
    leftIndex >= slices.length ||
    rightIndex >= slices.length ||
    leftIndex === rightIndex
  ) {
    return slices;
  }
  const prev = slices[leftIndex];
  const curr = slices[rightIndex];
  const minAllowed = prev.startSec + MIN_SLICE_DURATION_SEC;
  const maxAllowed = curr.endSec - MIN_SLICE_DURATION_SEC;
  if (minAllowed >= maxAllowed) return slices;

  const clamped = Number(Math.max(minAllowed, Math.min(maxAllowed, newTimeSec)).toFixed(4));
  const next = slices.slice();
  next[leftIndex] = { ...prev, endSec: clamped };
  next[rightIndex] = { ...curr, startSec: clamped };
  return next;
}

/**
 * Slides an entire slice window (startSec & endSec) in time while preserving its exact duration
 * and clamping cleanly against time-adjacent slices.
 */
export function moveSliceWindow(
  slices: HornSlice[],
  sliceIndex: number,
  deltaSec: number,
  durationSec: number
): HornSlice[] {
  if (sliceIndex < 0 || sliceIndex >= slices.length || !Number.isFinite(deltaSec)) {
    return slices;
  }
  const curr = slices[sliceIndex];
  const span = Math.max(MIN_SLICE_DURATION_SEC, curr.endSec - curr.startSec);
  const { minStart, maxEnd } = getTimeBoundsForSlice(slices, sliceIndex, durationSec);
  const maxStart = Math.max(minStart, maxEnd - span);
  const nextStart = Number(
    Math.max(minStart, Math.min(maxStart, curr.startSec + deltaSec)).toFixed(4)
  );
  const nextEnd = Number(Math.min(maxEnd, nextStart + span).toFixed(4));
  if (Math.abs(nextStart - curr.startSec) < 0.00005 && Math.abs(nextEnd - curr.endSec) < 0.00005) {
    return slices;
  }
  const next = slices.slice();
  next[sliceIndex] = { ...curr, startSec: nextStart, endSec: nextEnd };
  return next;
}

/**
 * Moves a whole slice section from one slot index to another (e.g. Slice 12 -> Slice 10),
 * shifting intervening slice slots while preserving each slice's audio window & settings.
 */
export function reorderSlice(
  slices: HornSlice[],
  fromIndex: number,
  toIndex: number
): HornSlice[] {
  if (slices.length <= 1) return slices;
  const from = Math.max(0, Math.min(slices.length - 1, Math.round(fromIndex)));
  const to = Math.max(0, Math.min(slices.length - 1, Math.round(toIndex)));
  if (from === to) return slices;
  const next = slices.slice();
  const [moved] = next.splice(from, 1);
  next.splice(to, 0, moved);
  return next;
}

/**
 * Removes slice at index. If neighboring slices were separated by silence, the slice is
 * simply dropped so silent gaps remain excluded; if contiguous, merges into neighbor.
 */
export function removeSliceAtIndex(slices: HornSlice[], index: number): HornSlice[] {
  if (slices.length <= 1 || index < 0 || index >= slices.length) return slices;
  const allTouching = slices.every(
    (s, i) => i === 0 || Math.abs(s.startSec - slices[i - 1].endSec) < 0.002
  );

  const next = slices.slice();
  if (!allTouching) {
    next.splice(index, 1);
    return next;
  }

  const target = slices[index];
  if (index === 0) {
    next[1] = { ...next[1], startSec: target.startSec };
    next.splice(0, 1);
  } else {
    next[index - 1] = { ...next[index - 1], endSec: target.endSec };
    next.splice(index, 1);
  }
  return next;
}

/**
 * Maps a slice range into a reversed AudioBuffer offset & duration.
 */
export function getReversedSegmentRange(
  totalDurationSec: number,
  startSec: number,
  endSec: number
): { startOffset: number; playDuration: number } {
  const safeStart = Math.max(0, Math.min(totalDurationSec, startSec));
  const safeEnd = Math.max(safeStart + 0.01, Math.min(totalDurationSec, endSec));
  return {
    startOffset: Math.max(0, totalDurationSec - safeEnd),
    playDuration: safeEnd - safeStart,
  };
}

/**
 * Resolves the starting MIDI note (0..108) for a slicer slot.
 * - 'same': aligns with the active song's 1st note
 * - 'after-slicer1': continues immediately after Slicer 1's last slice (using slicer1BaseNote)
 * - 'custom': uses the user-chosen customBaseNote clamped to 0..108
 */
export function resolveSlicerSlotBaseNote(
  songBaseNote: number,
  slicer1SliceCount: number,
  mode: 'same' | 'after-slicer1' | 'custom' = 'same',
  customBaseNote = 48,
  slicer1BaseNote?: number
): number {
  const clampedSong = Math.max(0, Math.min(108, Math.round(songBaseNote)));
  if (mode === 'after-slicer1') {
    const s1Base =
      slicer1BaseNote !== undefined
        ? Math.max(0, Math.min(108, Math.round(slicer1BaseNote)))
        : clampedSong;
    return Math.max(0, Math.min(108, s1Base + Math.max(0, Math.round(slicer1SliceCount))));
  }
  if (mode === 'custom') {
    return Math.max(0, Math.min(108, Math.round(customBaseNote)));
  }
  return clampedSong;
}

/**
 * Computes the combined keyboard span (minNote..maxNote) covered by active slicer slots.
 */
export function getCombinedSlicerRange(
  slot1: { active: boolean; baseNote: number; count: number },
  slot2: { active: boolean; baseNote: number; count: number },
  fallbackBaseNote: number,
  fallbackCount = 48
): { minNote: number; maxNote: number; keyCount: number } {
  const ranges: Array<{ start: number; end: number }> = [];
  if (slot1.active && slot1.count > 0) {
    const start = Math.max(0, Math.min(108, slot1.baseNote));
    const end = Math.min(108, start + slot1.count - 1);
    ranges.push({ start, end });
  }
  if (slot2.active && slot2.count > 0) {
    const start = Math.max(0, Math.min(108, slot2.baseNote));
    const end = Math.min(108, start + slot2.count - 1);
    ranges.push({ start, end });
  }
  if (ranges.length === 0) {
    const start = Math.max(0, Math.min(108, fallbackBaseNote));
    const end = Math.min(108, start + Math.max(1, fallbackCount) - 1);
    return { minNote: start, maxNote: end, keyCount: Math.max(1, end - start + 1) };
  }
  const minNote = Math.min(...ranges.map((r) => r.start));
  const maxNote = Math.max(...ranges.map((r) => r.end));
  return { minNote, maxNote, keyCount: Math.max(1, maxNote - minNote + 1) };
}

