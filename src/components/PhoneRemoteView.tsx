import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  ChevronLeft,
  ChevronRight,
  Code2,
  Keyboard,
  Link2Off,
  Minus,
  Music,
  Play,
  Plus,
  SkipBack,
  SkipForward,
  Square,
} from 'lucide-react';
import { ANDROID_KOTLIN_REMOTE_TEMPLATE } from '../remote/androidKotlinTemplate';
import {
  getDefaultRemoteHost,
  getSavedRemotePin,
  PhoneRemoteClient,
  type PhoneConnectionSnapshot,
} from '../remote/phoneRemoteClient';
import {
  formatTimeMmSs,
  getAdjacentSongId,
  isBlackKey,
  midiNoteToName,
  PIANO_MAX_NOTE,
  PIANO_MIN_NOTE,
  stepBpm,
} from '../remote/remoteNavigation';
import type { RemoteSongSummary, RemoteStatePayload } from '../remote/remoteProtocol';

interface PhoneRemoteViewProps {
  initialPin?: string;
}

const KEYBOARD_SPAN = 15; // 15-key chromatic view (C to D+1) for mobile thumb play

const PREVIEW_SONGS: RemoteSongSummary[] = [
  { id: 'preview-1', name: 'Basuri V3 Highway Call', bpm: 128, durationSec: 36, noteCount: 94, minNote: 48, maxNote: 72 },
  { id: 'preview-2', name: 'Bansuri Pantura Mix', bpm: 136, durationSec: 44, noteCount: 128, minNote: 48, maxNote: 76 },
  { id: 'preview-3', name: 'Alzifa Nocturne Lead', bpm: 122, durationSec: 32, noteCount: 82, minNote: 50, maxNote: 74 },
  { id: 'preview-4', name: 'Java Express Fanfare', bpm: 140, durationSec: 41, noteCount: 112, minNote: 48, maxNote: 79 },
  { id: 'preview-5', name: 'Telolet Jaya Melody', bpm: 130, durationSec: 38, noteCount: 96, minNote: 48, maxNote: 72 },
];

export function PhoneRemoteView({ initialPin = '' }: PhoneRemoteViewProps) {
  const clientRef = useRef<PhoneRemoteClient | null>(null);
  if (!clientRef.current) {
    clientRef.current = new PhoneRemoteClient();
  }
  const client = clientRef.current;

  const [hostInput, setHostInput] = useState<string>(() => getDefaultRemoteHost());
  const [pinInput, setPinInput] = useState<string>(() => initialPin || getSavedRemotePin());
  const [conn, setConn] = useState<PhoneConnectionSnapshot>({
    state: 'disconnected',
    error: null,
    host: '',
    pin: '',
  });
  const [remoteState, setRemoteState] = useState<RemoteStatePayload | null>(null);

  // Interactive local preview state when not connected to a live PC host
  const [previewSongId, setPreviewSongId] = useState<string>(PREVIEW_SONGS[0].id);
  const [previewBpmBySong, setPreviewBpmBySong] = useState<Record<string, number>>({});
  const [previewPlaying, setPreviewPlaying] = useState(false);
  const [previewPosSec, setPreviewPosSec] = useState(0);
  const [previewActiveNotes, setPreviewActiveNotes] = useState<number[]>([]);

  const [showKeyboard, setShowKeyboard] = useState(false);
  const [octaveOffset, setOctaveOffset] = useState(0);
  const [showPairingForm, setShowPairingForm] = useState(false);
  const [copiedKotlin, setCopiedKotlin] = useState(false);

  const pressedNotesRef = useRef(new Set<number>());
  const bpmHoldTimerRef = useRef<number | null>(null);
  const bpmLiveRef = useRef(128);

  useEffect(() => {
    const unsubConn = client.subscribeConnection(setConn);
    const unsubState = client.subscribeState(setRemoteState);
    const autoPin = initialPin || getSavedRemotePin();
    const autoHost = getDefaultRemoteHost();
    if (autoPin && autoHost) {
      client.connect(autoHost, autoPin);
    }
    return () => {
      unsubConn();
      unsubState();
      client.disconnect(false);
    };
  }, [client, initialPin]);

  const isConnected = conn.state === 'connected';

  // Local preview playback ticker when disconnected from PC
  const activePreviewSong = useMemo(
    () => PREVIEW_SONGS.find((s) => s.id === previewSongId) ?? PREVIEW_SONGS[0],
    [previewSongId]
  );

  useEffect(() => {
    if (isConnected || !previewPlaying) return;
    const timer = window.setInterval(() => {
      setPreviewPosSec((prev) => {
        const next = prev + 0.25;
        if (next >= activePreviewSong.durationSec) {
          setPreviewPlaying(false);
          return 0;
        }
        return next;
      });
    }, 250);
    return () => window.clearInterval(timer);
  }, [isConnected, previewPlaying, activePreviewSong.durationSec]);

  const songs = isConnected ? (remoteState?.songs ?? []) : PREVIEW_SONGS;
  const selectedSongId = isConnected ? (remoteState?.selectedSongId ?? null) : activePreviewSong.id;
  const currentSongName = isConnected
    ? (remoteState?.songName ?? 'No MIDI Loaded')
    : activePreviewSong.name;
  const currentBpm = isConnected
    ? (remoteState?.bpm ?? 120)
    : (previewBpmBySong[activePreviewSong.id] ?? activePreviewSong.bpm);
  const currentPosSec = isConnected ? (remoteState?.positionSec ?? 0) : previewPosSec;
  const currentDurationSec = isConnected
    ? (remoteState?.durationSec ?? 0)
    : activePreviewSong.durationSec;
  const isPlaying = isConnected ? Boolean(remoteState?.isPlaying) : previewPlaying;
  const isPaused = isConnected ? Boolean(remoteState?.isPaused) : false;

  useEffect(() => {
    bpmLiveRef.current = currentBpm;
  }, [currentBpm]);

  const releaseAllRemoteKeys = useCallback(() => {
    for (const note of pressedNotesRef.current) {
      if (isConnected) {
        client.sendCommand({ action: 'noteOff', note });
      }
    }
    pressedNotesRef.current.clear();
    setPreviewActiveNotes([]);
  }, [client, isConnected]);

  const stopBpmRepeat = useCallback(() => {
    if (bpmHoldTimerRef.current !== null) {
      window.clearInterval(bpmHoldTimerRef.current);
      bpmHoldTimerRef.current = null;
    }
  }, []);

  useEffect(() => {
    window.addEventListener('pointerup', releaseAllRemoteKeys);
    window.addEventListener('pointercancel', releaseAllRemoteKeys);
    window.addEventListener('pointerup', stopBpmRepeat);
    window.addEventListener('pointercancel', stopBpmRepeat);
    return () => {
      window.removeEventListener('pointerup', releaseAllRemoteKeys);
      window.removeEventListener('pointercancel', releaseAllRemoteKeys);
      window.removeEventListener('pointerup', stopBpmRepeat);
      window.removeEventListener('pointercancel', stopBpmRepeat);
      releaseAllRemoteKeys();
      stopBpmRepeat();
    };
  }, [releaseAllRemoteKeys, stopBpmRepeat]);

  const activeNotesSet = useMemo(
    () => new Set(isConnected ? (remoteState?.activeNotes ?? []) : previewActiveNotes),
    [isConnected, remoteState?.activeNotes, previewActiveNotes]
  );

  const keyboardStartNote = useMemo(() => {
    const base = isConnected ? (remoteState?.baseNote ?? 48) : 48;
    const raw = base + octaveOffset * 12;
    return Math.max(PIANO_MIN_NOTE, Math.min(PIANO_MAX_NOTE - KEYBOARD_SPAN + 1, raw));
  }, [isConnected, remoteState?.baseNote, octaveOffset]);

  const keyboardLayout = useMemo(() => {
    const whiteKeys: number[] = [];
    const blackKeys: Array<{ note: number; afterWhiteIndex: number }> = [];
    for (let i = 0; i < KEYBOARD_SPAN; i++) {
      const n = keyboardStartNote + i;
      if (isBlackKey(n)) {
        if (whiteKeys.length > 0) {
          blackKeys.push({ note: n, afterWhiteIndex: whiteKeys.length - 1 });
        }
      } else {
        whiteKeys.push(n);
      }
    }
    return { whiteKeys, blackKeys };
  }, [keyboardStartNote]);

  const handleSelectSong = (songId: string) => {
    if (isConnected) {
      client.sendCommand({ action: 'selectSong', songId });
      return;
    }
    setPreviewPlaying(false);
    setPreviewPosSec(0);
    setPreviewSongId(songId);
  };

  const handleStepSong = (direction: -1 | 1) => {
    const nextId = getAdjacentSongId(songs, selectedSongId, direction);
    if (nextId) {
      handleSelectSong(nextId);
    }
  };

  const handleNudgeBpm = (delta: number) => {
    const nextBpm = stepBpm(bpmLiveRef.current, delta);
    bpmLiveRef.current = nextBpm;
    if (isConnected) {
      client.sendCommand({ action: 'setBpm', bpm: nextBpm });
      return;
    }
    setPreviewBpmBySong((prev) => ({
      ...prev,
      [activePreviewSong.id]: nextBpm,
    }));
  };

  const handlePlayStop = () => {
    if (isConnected) {
      client.sendCommand({ action: 'playStop' });
      return;
    }
    if (previewPlaying) {
      setPreviewPlaying(false);
      setPreviewPosSec(0);
    } else {
      setPreviewPlaying(true);
    }
  };

  const startBpmHold = (delta: number) => {
    stopBpmRepeat();
    handleNudgeBpm(delta);
    bpmHoldTimerRef.current = window.setInterval(() => {
      handleNudgeBpm(delta);
    }, 140);
  };

  const handleKeyDown = (note: number) => {
    if (pressedNotesRef.current.has(note)) return;
    pressedNotesRef.current.add(note);
    if (isConnected) {
      client.sendCommand({ action: 'noteOn', note, velocity: 0.9 });
    } else {
      setPreviewActiveNotes(Array.from(pressedNotesRef.current));
    }
  };

  const handleKeyUp = (note: number) => {
    if (!pressedNotesRef.current.has(note)) return;
    pressedNotesRef.current.delete(note);
    if (isConnected) {
      client.sendCommand({ action: 'noteOff', note });
    } else {
      setPreviewActiveNotes(Array.from(pressedNotesRef.current));
    }
  };

  const copyKotlinCode = async () => {
    try {
      await navigator.clipboard.writeText(ANDROID_KOTLIN_REMOTE_TEMPLATE);
      setCopiedKotlin(true);
      window.setTimeout(() => setCopiedKotlin(false), 1800);
    } catch {
      // Ignore clipboard errors
    }
  };

  const progressPct =
    currentDurationSec > 0
      ? Math.max(0, Math.min(100, (currentPosSec / currentDurationSec) * 100))
      : 0;

  const isPlayingOrPaused = isPlaying || isPaused;
  const statusLabel = isPlaying ? 'Playing' : isPaused ? 'Paused' : 'Stopped';

  return (
    <div className="flex min-h-[100dvh] flex-col items-center justify-center bg-[#0E1013] text-[#F4F5F7] sm:p-6">
      {/* Phone Frame Container on desktop; full-bleed on mobile */}
      <div className="flex min-h-[100dvh] w-full flex-col bg-[#0E1013] sm:min-h-[760px] sm:max-w-[430px] sm:rounded-[28px] sm:border sm:border-white/[0.1] sm:shadow-2xl sm:overflow-hidden">
        {/* Compact Header Bar */}
        <header className="border-b border-white/[0.06] bg-[#16191E]/95 px-4 py-2.5 backdrop-blur-md">
          <div className="flex items-center justify-between gap-2">
            <span className="font-display text-lg font-bold tracking-tight text-[#F4F5F7] whitespace-nowrap">
              CabDeck Remote
            </span>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={copyKotlinCode}
                title="Copy Android Studio Kotlin layout code"
                className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-white/[0.08] bg-[#0E1013] px-2.5 text-xs font-medium text-[#D1D5DB] hover:bg-[#1D2128]"
              >
                {copiedKotlin ? (
                  <>
                    <Check className="h-3.5 w-3.5 text-emerald-400" aria-hidden="true" />
                    <span>Copied</span>
                  </>
                ) : (
                  <>
                    <Code2 className="h-3.5 w-3.5 text-amber-400" aria-hidden="true" />
                    <span>Kotlin</span>
                  </>
                )}
              </button>

              <button
                type="button"
                onClick={() => setShowPairingForm((v) => !v)}
                className="inline-flex h-9 items-center gap-2 rounded-lg border border-white/[0.08] bg-[#0E1013] px-3 font-mono text-xs tabular-nums hover:bg-[#1D2128]"
              >
                <span
                  className={
                    isConnected
                      ? 'text-emerald-400'
                      : conn.state === 'connecting'
                        ? 'text-amber-300'
                        : 'text-[#D1D5DB]'
                  }
                >
                  {isConnected ? 'PC Live' : conn.state === 'connecting' ? 'Connecting...' : 'Pair PC'}
                </span>
              </button>
            </div>
          </div>
        </header>

        {/* Main Phone Control Deck */}
        <main className="flex w-full flex-1 flex-col gap-3 p-4">
          {/* Collapsible PC Pairing Drawer */}
          {showPairingForm && (
            <section
              aria-label="PC connection pairing"
              className="rounded-2xl border border-white/[0.08] bg-[#16191E] p-3.5 space-y-2.5"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-[#E5E7EB]">
                  Connect to CabDeck PC (.exe)
                </span>
                {isConnected && (
                  <button
                    type="button"
                    onClick={() => {
                      client.disconnect(true);
                      setShowPairingForm(false);
                    }}
                    className="inline-flex h-8 items-center gap-1 rounded-md border border-white/[0.08] px-2.5 text-[11px] text-[#9CA3AF] hover:text-red-300"
                  >
                    <Link2Off className="h-3 w-3" aria-hidden="true" />
                    <span>Disconnect</span>
                  </button>
                )}
              </div>

              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  client.connect(hostInput, pinInput);
                  setShowPairingForm(false);
                }}
                className="grid grid-cols-1 gap-2 sm:grid-cols-[1fr_110px_auto]"
              >
                <input
                  type="text"
                  aria-label="PC host address"
                  placeholder="192.168.1.100:3840"
                  value={hostInput}
                  onChange={(e) => setHostInput(e.target.value)}
                  className="h-10 rounded-xl border border-white/[0.08] bg-[#0E1013] px-3 font-mono text-xs text-[#F4F5F7] focus-visible:outline-2 focus-visible:outline-amber-500"
                />
                <input
                  type="text"
                  inputMode="numeric"
                  aria-label="Pairing PIN"
                  placeholder="6-digit PIN"
                  value={pinInput}
                  onChange={(e) => setPinInput(e.target.value)}
                  className="h-10 rounded-xl border border-white/[0.08] bg-[#0E1013] px-2 text-center font-mono text-sm tracking-widest text-amber-400 focus-visible:outline-2 focus-visible:outline-amber-500"
                />
                <button
                  type="submit"
                  disabled={!hostInput.trim() || !pinInput.trim()}
                  className="h-10 rounded-xl bg-amber-500 px-3.5 text-xs font-semibold text-[#0E1013] transition-colors hover:bg-amber-400 disabled:opacity-50"
                >
                  Connect
                </button>
              </form>

              {conn.error && (
                <p role="alert" className="text-xs text-red-400">
                  {conn.error}
                </p>
              )}
            </section>
          )}

          {/* 1. Top Box: Song Title & Live Status */}
          <section
            aria-label="Current song title"
            className="rounded-2xl border border-white/[0.08] bg-[#16191E] p-4"
          >
            <h1 className="font-display truncate text-2xl font-bold tracking-tight text-[#F4F5F7]">
              {currentSongName}
            </h1>
            <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 font-mono text-xs text-[#9CA3AF] tabular-nums">
              <span className="font-medium text-amber-400">{currentBpm} BPM</span>
              <span aria-hidden="true">·</span>
              <span>
                {formatTimeMmSs(currentPosSec)} / {formatTimeMmSs(currentDurationSec)}
              </span>
              <span aria-hidden="true">·</span>
              <span className={isPlaying ? 'text-emerald-400' : 'text-[#9CA3AF]'}>
                {statusLabel}
              </span>
              {!isConnected && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="text-[#6B7280]">Preview</span>
                </>
              )}
            </div>
            <div className="mt-3 h-1.5 w-full overflow-hidden rounded-full bg-[#0E1013]">
              <div
                className="h-full bg-amber-500 transition-[width] duration-150"
                style={{ width: `${progressPct}%` }}
              />
            </div>
          </section>

          {/* 2. Middle Box: Song List and Can Select */}
          <section
            aria-label="Song list"
            className="flex min-h-[210px] flex-1 flex-col overflow-hidden rounded-2xl border border-white/[0.08] bg-[#16191E]"
          >
            <div className="flex items-center justify-between border-b border-white/[0.06] px-4 py-2.5">
              <span className="text-xs font-semibold text-[#D1D5DB]">Song List</span>
              <span className="font-mono text-xs text-[#9CA3AF] tabular-nums">
                {songs.length} {songs.length === 1 ? 'song' : 'songs'}
              </span>
            </div>

            <div className="flex-1 divide-y divide-white/[0.05] overflow-y-auto">
              {songs.length === 0 ? (
                <div className="flex h-full min-h-[160px] flex-col items-center justify-center px-6 py-8 text-center">
                  <Music className="h-6 w-6 text-[#6B7280]" aria-hidden="true" />
                  <p className="mt-2 text-xs font-medium text-[#D1D5DB]">
                    No MIDI songs loaded on PC yet
                  </p>
                </div>
              ) : (
                songs.map((song, idx) => {
                  const isSelected = song.id === selectedSongId;
                  const isSongPlaying = isSelected && isPlaying;
                  const rowBpm = isConnected
                    ? song.bpm
                    : (previewBpmBySong[song.id] ?? song.bpm);
                  return (
                    <button
                      key={song.id}
                      type="button"
                      onClick={() => handleSelectSong(song.id)}
                      className={`flex min-h-[54px] w-full items-center justify-between gap-3 px-4 py-2.5 text-left transition-colors ${
                        isSelected
                          ? 'bg-amber-500/15 text-[#F4F5F7]'
                          : 'text-[#D1D5DB] hover:bg-white/[0.04]'
                      }`}
                    >
                      <div className="flex min-w-0 items-center gap-3">
                        <span
                          className={`w-5 text-center font-mono text-xs tabular-nums ${
                            isSelected ? 'font-bold text-amber-400' : 'text-[#6B7280]'
                          }`}
                        >
                          {idx + 1}
                        </span>
                        <span
                          className={`truncate text-sm font-medium ${
                            isSongPlaying
                              ? 'text-amber-300'
                              : isSelected
                                ? 'text-[#F4F5F7]'
                                : 'text-[#E5E7EB]'
                          }`}
                        >
                          {song.name}
                        </span>
                      </div>
                      <span className="shrink-0 font-mono text-xs text-[#9CA3AF] tabular-nums">
                        {rowBpm} BPM · {formatTimeMmSs(song.durationSec)}
                      </span>
                    </button>
                  );
                })
              )}
            </div>
          </section>

          {/* 3. Centered Keyboard Button & Expandable Playable Keyboard */}
          <div className="space-y-2.5">
            <div className="flex justify-center">
              <button
                type="button"
                aria-expanded={showKeyboard}
                onClick={() => setShowKeyboard((v) => !v)}
                className={`inline-flex h-11 min-w-[136px] items-center justify-center gap-2 rounded-xl border px-4 text-xs font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-amber-500 ${
                  showKeyboard
                    ? 'border-amber-500/50 bg-amber-500/15 text-amber-300'
                    : 'border-white/[0.1] bg-[#16191E] text-[#E5E7EB] hover:bg-[#1D2128]'
                }`}
              >
                <Keyboard className="h-4 w-4" aria-hidden="true" />
                <span>Keyboard</span>
              </button>
            </div>

            {showKeyboard && (
              <section
                aria-label="Remote wireless keyboard"
                className="space-y-2 rounded-2xl border border-white/[0.08] bg-[#16191E] p-3"
              >
                <div className="flex items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => setOctaveOffset((o) => Math.max(-4, o - 1))}
                    aria-label="Lower octave"
                    className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-white/[0.08] bg-[#0E1013] text-[#E5E7EB] hover:bg-[#1D2128]"
                  >
                    <ChevronLeft className="h-4 w-4" aria-hidden="true" />
                  </button>
                  <span className="font-mono text-xs text-[#9CA3AF] tabular-nums">
                    {midiNoteToName(keyboardStartNote)} –{' '}
                    {midiNoteToName(keyboardStartNote + KEYBOARD_SPAN - 1)}
                  </span>
                  <button
                    type="button"
                    onClick={() => setOctaveOffset((o) => Math.min(4, o + 1))}
                    aria-label="Higher octave"
                    className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-white/[0.08] bg-[#0E1013] text-[#E5E7EB] hover:bg-[#1D2128]"
                  >
                    <ChevronRight className="h-4 w-4" aria-hidden="true" />
                  </button>
                </div>

                <div className="relative h-28 select-none rounded-xl border border-white/[0.08] bg-[#0E1013] p-1">
                  <div className="relative flex h-full w-full gap-[2px]">
                    {keyboardLayout.whiteKeys.map((note) => {
                      const isActive = activeNotesSet.has(note);
                      return (
                        <button
                          key={note}
                          type="button"
                          aria-label={`Play ${midiNoteToName(note)}`}
                          onPointerDown={() => handleKeyDown(note)}
                          onPointerUp={() => handleKeyUp(note)}
                          onPointerLeave={() => handleKeyUp(note)}
                          onPointerCancel={() => handleKeyUp(note)}
                          className={`flex flex-1 items-end justify-center rounded-b-md pb-1.5 font-mono text-[10px] transition-colors ${
                            isActive
                              ? 'bg-amber-400 font-bold text-[#0E1013]'
                              : 'bg-[#E5E7EB] text-[#4B5563] active:bg-amber-300'
                          }`}
                        >
                          {midiNoteToName(note)}
                        </button>
                      );
                    })}

                    {keyboardLayout.blackKeys.map(({ note, afterWhiteIndex }) => {
                      const isActive = activeNotesSet.has(note);
                      const whiteW = 100 / Math.max(1, keyboardLayout.whiteKeys.length);
                      const leftPct = (afterWhiteIndex + 1) * whiteW - whiteW * 0.34;
                      const widthPct = whiteW * 0.68;
                      return (
                        <button
                          key={note}
                          type="button"
                          aria-label={`Play ${midiNoteToName(note)}`}
                          onPointerDown={(e) => {
                            e.stopPropagation();
                            handleKeyDown(note);
                          }}
                          onPointerUp={(e) => {
                            e.stopPropagation();
                            handleKeyUp(note);
                          }}
                          onPointerLeave={() => handleKeyUp(note)}
                          onPointerCancel={() => handleKeyUp(note)}
                          style={{ left: `${leftPct}%`, width: `${widthPct}%` }}
                          className={`absolute top-0 z-10 h-[58%] rounded-b-md border transition-colors ${
                            isActive
                              ? 'border-amber-300 bg-amber-500'
                              : 'border-black bg-[#111317] active:bg-amber-500'
                          }`}
                        />
                      );
                    })}
                  </div>
                </div>
              </section>
            )}
          </div>

          {/* 4. Bottom 5 Circular Controls: 2- (BPM-), 1- (Prev), Play/Stop, 1+ (Next), 2+ (BPM+) */}
          <section
            aria-label="Remote transport and BPM deck"
            className="mt-auto flex items-center justify-around gap-1.5 rounded-2xl border border-white/[0.08] bg-[#16191E] px-3 py-4"
          >
            {/* 2- : BPM Decrease */}
            <button
              type="button"
              aria-label="Decrease BPM"
              onPointerDown={() => startBpmHold(-1)}
              onPointerUp={stopBpmRepeat}
              onPointerLeave={stopBpmRepeat}
              onPointerCancel={stopBpmRepeat}
              className="flex h-14 w-14 shrink-0 flex-col items-center justify-center rounded-full border border-white/[0.1] bg-[#0E1013] text-[#E5E7EB] transition-transform active:scale-95 hover:bg-[#1D2128]"
            >
              <Minus className="h-4 w-4" aria-hidden="true" />
              <span className="font-mono text-[10px] text-[#9CA3AF]">BPM</span>
            </button>

            {/* 1- : Previous Song */}
            <button
              type="button"
              aria-label="Previous song"
              disabled={songs.length === 0}
              onClick={() => handleStepSong(-1)}
              className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full border border-white/[0.1] bg-[#1D2128] text-[#E5E7EB] transition-transform active:scale-95 hover:bg-[#262B34] disabled:opacity-40"
            >
              <SkipBack className="h-4 w-4 fill-current" aria-hidden="true" />
            </button>

            {/* Center Large Circle : Play / Stop */}
            <button
              type="button"
              aria-label={isPlayingOrPaused ? 'Stop playback' : 'Play MIDI'}
              onClick={handlePlayStop}
              className={`flex h-[76px] w-[76px] shrink-0 flex-col items-center justify-center gap-0.5 rounded-full font-semibold transition-transform active:scale-95 focus-visible:outline-2 focus-visible:outline-offset-2 ${
                isPlayingOrPaused
                  ? 'border-2 border-red-400/70 bg-red-500/20 text-red-200 hover:bg-red-500/30 focus-visible:outline-red-400'
                  : 'bg-amber-500 text-[#0E1013] hover:bg-amber-400 focus-visible:outline-amber-400'
              }`}
            >
              {isPlayingOrPaused ? (
                <>
                  <Square className="h-5 w-5 fill-current" aria-hidden="true" />
                  <span className="text-[11px] font-bold">Stop</span>
                </>
              ) : (
                <>
                  <Play className="h-6 w-6 fill-current" aria-hidden="true" />
                  <span className="text-[11px] font-bold">Play</span>
                </>
              )}
            </button>

            {/* 1+ : Next Song */}
            <button
              type="button"
              aria-label="Next song"
              disabled={songs.length === 0}
              onClick={() => handleStepSong(1)}
              className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full border border-white/[0.1] bg-[#1D2128] text-[#E5E7EB] transition-transform active:scale-95 hover:bg-[#262B34] disabled:opacity-40"
            >
              <SkipForward className="h-4 w-4 fill-current" aria-hidden="true" />
            </button>

            {/* 2+ : BPM Increase */}
            <button
              type="button"
              aria-label="Increase BPM"
              onPointerDown={() => startBpmHold(1)}
              onPointerUp={stopBpmRepeat}
              onPointerLeave={stopBpmRepeat}
              onPointerCancel={stopBpmRepeat}
              className="flex h-14 w-14 shrink-0 flex-col items-center justify-center rounded-full border border-white/[0.1] bg-[#0E1013] text-[#E5E7EB] transition-transform active:scale-95 hover:bg-[#1D2128]"
            >
              <Plus className="h-4 w-4" aria-hidden="true" />
              <span className="font-mono text-[10px] text-[#9CA3AF]">BPM</span>
            </button>
          </section>
        </main>
      </div>
    </div>
  );
}
