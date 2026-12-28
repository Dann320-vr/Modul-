export interface ScheduledVoiceTiming {
  eventIndex: number;
  scheduledStart: number;
  manual: boolean;
  generation: number;
}

export interface SpeedChangePlan {
  currentPosSec: number;
  newSongStartCtxTime: number;
  cutoffCtxTime: number;
  nextEventIndex: number;
  cancelIndices: number[];
}

/**
 * Computes a click-free, zero-dropout rescheduling plan when BPM changes mid-playback.
 * Keeps voices already inside or past the active audio render quantum, cancels only
 * future unstarted voices, and returns the exact earliest event index to reschedule
 * so chords are never skipped or double-triggered.
 */
export function planSpeedChange<T extends ScheduledVoiceTiming>(params: {
  voices: readonly T[];
  nowCtxTime: number;
  songStartCtxTime: number;
  oldSpeed: number;
  newSpeed: number;
  currentNextEventIndex: number;
  currentGeneration: number;
  renderQuantumSafetySec?: number;
}): SpeedChangePlan {
  const {
    voices,
    nowCtxTime,
    songStartCtxTime,
    oldSpeed,
    newSpeed,
    currentNextEventIndex,
    currentGeneration,
    renderQuantumSafetySec = 0.006,
  } = params;

  const safeOldSpeed = Math.max(0.25, Math.min(4, oldSpeed));
  const safeNewSpeed = Math.max(0.25, Math.min(4, newSpeed));
  const currentPosSec = Math.max(0, (nowCtxTime - songStartCtxTime) * safeOldSpeed);
  const newSongStartCtxTime = nowCtxTime - currentPosSec / safeNewSpeed;
  const cutoffCtxTime = nowCtxTime + renderQuantumSafetySec;

  const cancelIndices: number[] = [];
  let minCanceledEventIndex = Number.POSITIVE_INFINITY;

  for (let i = 0; i < voices.length; i++) {
    const v = voices[i];
    if (v.manual) continue;
    if (v.scheduledStart > cutoffCtxTime) {
      cancelIndices.push(i);
      if (v.generation === currentGeneration && v.eventIndex < minCanceledEventIndex) {
        minCanceledEventIndex = v.eventIndex;
      }
    }
  }

  const nextEventIndex =
    Number.isFinite(minCanceledEventIndex) ? minCanceledEventIndex : currentNextEventIndex;

  return {
    currentPosSec,
    newSongStartCtxTime,
    cutoffCtxTime,
    nextEventIndex,
    cancelIndices,
  };
}
