import { useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent } from 'react';
import {
  Check,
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
  Upload,
  X,
} from 'lucide-react';
import { ANDROID_KOTLIN_REMOTE_TEMPLATE } from '../remote/androidKotlinTemplate';
import { parseUploadedMidiBytes, type ParsedMobileMidi } from '../remote/midiFileParser';
import {
  getDefaultRemoteHost,
  getSavedRemotePin,
  PhoneRemoteClient,
  type PhoneConnectionSnapshot,
} from '../remote/phoneRemoteClient';
import {
  buildActiveOnlyPianoLayout,
  formatTimeMmSs,
  getAdjacentSongId,
  midiNoteToName,
  resolvePlayableKeyboardNotes,
  stepBpm,
} from '../remote/remoteNavigation';
import type { RemoteSongSummary, RemoteStatePayload } from '../remote/remoteProtocol';

interface PhoneRemoteViewProps {
  initialPin?: string;
}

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

  // Mobile-uploaded MIDI tracks (empty by default when disconnected)
  const [mobileSongs, setMobileSongs] = useState<ParsedMobileMidi[]>([]);
  const [selectedMobileId, setSelectedMobileId] = useState<string | null>(null);
  const [mobileBpmBySong, setMobileBpmBySong] = useState<Record<string, number>>({});
  const [mobilePlaying, setMobilePlaying] = useState(false);
  const [mobilePosSec, setMobilePosSec] = useState(0);
  const [localActiveNotes, setLocalActiveNotes] = useState<number[]>([]);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [uploadNotice, setUploadNotice] = useState<string | null>(null);

  const [showKeyboard, setShowKeyboard] = useState(false);
  const [keyboardFitMode, setKeyboardFitMode] = useState<'fit' | 'wide'>('fit');
  const [isPortraitViewport, setIsPortraitViewport] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.innerWidth < window.innerHeight : false
  );
  const [showPairingForm, setShowPairingForm] = useState(false);
  const [copiedKotlin, setCopiedKotlin] = useState(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const pressedNotesRef = useRef(new Set<number>());
  const bpmHoldTimerRef = useRef<number | null>(null);
  const bpmLiveRef = useRef(120);
  const syncedUploadIdsRef = useRef(new Set<string>());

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

  useEffect(() => {
    if (conn.state === 'connected') {
      setShowPairingForm(false);
    }
  }, [conn.state]);

  // Auto-sync any queued mobile MIDI uploads once PC connects
  useEffect(() => {
    if (!isConnected || mobileSongs.length === 0) return;
    let pushedCount = 0;
    for (const song of mobileSongs) {
      if (syncedUploadIdsRef.current.has(song.id)) continue;
      const sent = client.sendCommand({
        action: 'uploadMidi',
        name: song.name,
        fileName: song.fileName,
        dataBase64: song.dataBase64,
        bpm: song.bpm,
        durationSec: song.durationSec,
      });
      if (sent) {
        syncedUploadIdsRef.current.add(song.id);
        pushedCount++;
      }
    }
    if (pushedCount > 0) {
      setUploadNotice(`Sent ${pushedCount} MIDI ${pushedCount === 1 ? 'file' : 'files'} to CabDeck PC`);
    }
  }, [isConnected, mobileSongs, client]);

  const activeMobileSong = useMemo(
    () => mobileSongs.find((s) => s.id === selectedMobileId) ?? mobileSongs[0] ?? null,
    [mobileSongs, selectedMobileId]
  );

  // Local playback progress ticker when playing a mobile-uploaded MIDI offline
  useEffect(() => {
    if (isConnected || !mobilePlaying || !activeMobileSong) return;
    const timer = window.setInterval(() => {
      setMobilePosSec((prev) => {
        const next = prev + 0.25;
        if (next >= activeMobileSong.durationSec) {
          setMobilePlaying(false);
          return 0;
        }
        return next;
      });
    }, 250);
    return () => window.clearInterval(timer);
  }, [isConnected, mobilePlaying, activeMobileSong]);

  const songs: RemoteSongSummary[] = isConnected ? (remoteState?.songs ?? []) : mobileSongs;
  const selectedSongId = isConnected
    ? (remoteState?.selectedSongId ?? null)
    : (activeMobileSong?.id ?? null);
  const currentSongName = isConnected
    ? (remoteState?.songName ?? 'No MIDI Loaded')
    : (activeMobileSong?.name ?? 'Not Connected');
  const currentBpm = isConnected
    ? (remoteState?.bpm ?? 120)
    : activeMobileSong
      ? (mobileBpmBySong[activeMobileSong.id] ?? activeMobileSong.bpm)
      : 120;
  const currentPosSec = isConnected ? (remoteState?.positionSec ?? 0) : mobilePosSec;
  const currentDurationSec = isConnected
    ? (remoteState?.durationSec ?? 0)
    : (activeMobileSong?.durationSec ?? 0);
  const isPlaying = isConnected ? Boolean(remoteState?.isPlaying) : mobilePlaying;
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
    setLocalActiveNotes([]);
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
    () => new Set(isConnected ? (remoteState?.activeNotes ?? []) : localActiveNotes),
    [isConnected, remoteState?.activeNotes, localActiveNotes]
  );

  const playableKeyboardNotes = useMemo(
    () => resolvePlayableKeyboardNotes(isConnected, remoteState, 48, 48),
    [isConnected, remoteState]
  );

  const keyboardLayout = useMemo(
    () => buildActiveOnlyPianoLayout(playableKeyboardNotes),
    [playableKeyboardNotes]
  );

  // Track viewport orientation & lock screen to landscape while keyboard mode is open
  useEffect(() => {
    const syncOrientation = () => {
      setIsPortraitViewport(window.innerWidth < window.innerHeight);
    };
    syncOrientation();
    window.addEventListener('resize', syncOrientation);
    window.addEventListener('orientationchange', syncOrientation);
    return () => {
      window.removeEventListener('resize', syncOrientation);
      window.removeEventListener('orientationchange', syncOrientation);
    };
  }, []);

  useEffect(() => {
    if (!showKeyboard) return;
    const orientationApi = screen?.orientation as
      | (ScreenOrientation & { lock?: (mode: string) => Promise<void>; unlock?: () => void })
      | undefined;
    try {
      orientationApi?.lock?.('landscape')?.catch?.(() => {});
    } catch {
      // Orientation lock not allowed in desktop preview; CSS rotation fallback handles portrait viewports
    }

    const handleKeyDownEscape = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setShowKeyboard(false);
      }
    };
    window.addEventListener('keydown', handleKeyDownEscape);

    return () => {
      window.removeEventListener('keydown', handleKeyDownEscape);
      releaseAllRemoteKeys();
      try {
        orientationApi?.unlock?.();
      } catch {
        // Ignore unlock errors
      }
    };
  }, [showKeyboard, releaseAllRemoteKeys]);

  const handleSelectSong = (songId: string) => {
    if (isConnected) {
      client.sendCommand({ action: 'selectSong', songId });
      return;
    }
    setMobilePlaying(false);
    setMobilePosSec(0);
    setSelectedMobileId(songId);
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
    if (activeMobileSong) {
      setMobileBpmBySong((prev) => ({
        ...prev,
        [activeMobileSong.id]: nextBpm,
      }));
    }
  };

  const handlePlayStop = () => {
    if (isConnected) {
      client.sendCommand({ action: 'playStop' });
      return;
    }
    if (!activeMobileSong) return;
    if (mobilePlaying) {
      setMobilePlaying(false);
      setMobilePosSec(0);
    } else {
      setMobilePlaying(true);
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
      setLocalActiveNotes(Array.from(pressedNotesRef.current));
    }
  };

  const handleKeyUp = (note: number) => {
    if (!pressedNotesRef.current.has(note)) return;
    pressedNotesRef.current.delete(note);
    if (isConnected) {
      client.sendCommand({ action: 'noteOff', note });
    } else {
      setLocalActiveNotes(Array.from(pressedNotesRef.current));
    }
  };

  const handleMobileMidiUpload = async (event: ChangeEvent<HTMLInputElement>) => {
    const files = event.target.files;
    if (!files || files.length === 0) return;
    setUploadError(null);
    setUploadNotice(null);

    const parsedList: ParsedMobileMidi[] = [];
    const errors: string[] = [];

    for (const file of Array.from(files)) {
      try {
        const buffer = await file.arrayBuffer();
        const parsed = parseUploadedMidiBytes(file.name, new Uint8Array(buffer));
        parsedList.push(parsed);
      } catch (err) {
        errors.push(`${file.name}: ${err instanceof Error ? err.message : 'Invalid MIDI file'}`);
      }
    }

    event.target.value = '';

    if (errors.length > 0) {
      setUploadError(errors[0]);
    }
    if (parsedList.length === 0) return;

    if (isConnected) {
      let sentCount = 0;
      for (const midi of parsedList) {
        const sent = client.sendCommand({
          action: 'uploadMidi',
          name: midi.name,
          fileName: midi.fileName,
          dataBase64: midi.dataBase64,
          bpm: midi.bpm,
          durationSec: midi.durationSec,
        });
        if (sent) {
          syncedUploadIdsRef.current.add(midi.id);
          sentCount++;
        }
      }
      if (sentCount > 0) {
        setUploadNotice(`Uploaded ${sentCount} MIDI ${sentCount === 1 ? 'file' : 'files'} to PC`);
      }
    } else {
      setMobileSongs((prev) => [...prev, ...parsedList]);
      setSelectedMobileId(parsedList[0].id);
      setMobilePlaying(false);
      setMobilePosSec(0);
      setUploadNotice(
        `Added ${parsedList.length} MIDI ${parsedList.length === 1 ? 'file' : 'files'} (will sync when PC pairs)`
      );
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
  const statusLabel = !isConnected
    ? activeMobileSong
      ? mobilePlaying
        ? 'Playing (Mobile)'
        : 'Queued'
      : 'Disconnected'
    : isPlaying
      ? 'Playing'
      : isPaused
        ? 'Paused'
        : 'Stopped';

  return (
    <div className="relative flex min-h-[100dvh] flex-col items-center justify-start overflow-y-auto overflow-x-hidden bg-[#0E1013] text-[#F4F5F7] sm:justify-center sm:p-6">
      {/* Blurred Fullscreen Workshop Background Photo */}
      <div className="pointer-events-none fixed inset-0 z-0 overflow-hidden" aria-hidden="true">
        <img
          src="./assets/aistudio/crg_0c0d75ab.jpg"
          alt=""
          className="h-full w-full scale-105 object-cover blur-[5px]"
        />
        <div className="absolute inset-0 bg-[#0E1013]/72" />
      </div>

      {/* Phone Frame Container on desktop; full scrollable deck on mobile */}
      <div className="relative z-10 flex min-h-[100dvh] w-full flex-col bg-[#0E1013]/45 backdrop-blur-[2px] sm:max-h-[92dvh] sm:min-h-[740px] sm:max-w-[430px] sm:overflow-y-auto sm:rounded-[28px] sm:border sm:border-white/[0.12] sm:shadow-2xl">
        {/* Compact Header Bar */}
        <header className="border-b border-white/[0.08] bg-[#16191E]/85 px-4 py-2.5 backdrop-blur-md">
          <div className="flex items-center justify-between gap-2">
            <span className="font-display whitespace-nowrap text-lg font-bold tracking-tight text-[#F4F5F7]">
              CabDeck Remote
            </span>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={copyKotlinCode}
                title="Copy Android Studio Kotlin layout code"
                className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-white/[0.1] bg-[#0E1013]/85 px-2.5 text-xs font-medium text-[#D1D5DB] hover:bg-[#1D2128]"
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
                className="inline-flex h-9 items-center gap-2 rounded-lg border border-white/[0.1] bg-[#0E1013]/85 px-3 font-mono text-xs tabular-nums hover:bg-[#1D2128]"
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
              className="space-y-2.5 rounded-2xl border border-white/[0.1] bg-[#16191E]/88 p-3.5 backdrop-blur-md"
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
                  const normalized = client.connect(hostInput, pinInput);
                  if (normalized) {
                    setHostInput(normalized);
                  }
                }}
                className="grid grid-cols-1 gap-2 sm:grid-cols-[1fr_110px_auto]"
              >
                <input
                  type="text"
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                  aria-label="PC host address"
                  placeholder="192.168.1.100:3840"
                  value={hostInput}
                  onChange={(e) => setHostInput(e.target.value)}
                  className="h-10 rounded-xl border border-white/[0.1] bg-[#0E1013]/90 px-3 font-mono text-xs text-[#F4F5F7] focus-visible:outline-2 focus-visible:outline-amber-500"
                />
                <input
                  type="text"
                  inputMode="numeric"
                  aria-label="Pairing PIN"
                  placeholder="6-digit PIN"
                  value={pinInput}
                  onChange={(e) => setPinInput(e.target.value)}
                  className="h-10 rounded-xl border border-white/[0.1] bg-[#0E1013]/90 px-2 text-center font-mono text-sm tracking-widest text-amber-400 focus-visible:outline-2 focus-visible:outline-amber-500"
                />
                <button
                  type="submit"
                  disabled={!hostInput.trim() || !pinInput.trim()}
                  className="h-10 rounded-xl bg-amber-500 px-3.5 text-xs font-semibold text-[#0E1013] transition-colors hover:bg-amber-400 disabled:opacity-50"
                >
                  {conn.state === 'connecting' ? 'Connecting...' : 'Connect'}
                </button>
              </form>

              {conn.error && (
                <p role="alert" className="text-xs leading-relaxed text-red-400">
                  {conn.error}
                </p>
              )}
            </section>
          )}

          {!showPairingForm && conn.error && (
            <button
              type="button"
              onClick={() => setShowPairingForm(true)}
              role="alert"
              className="w-full rounded-xl border border-red-500/35 bg-red-950/70 px-3.5 py-2 text-left text-xs leading-relaxed text-red-200 backdrop-blur-sm"
            >
              {conn.error}
            </button>
          )}

          {/* 1. Top Box: Song Title & Live Status */}
          <section
            aria-label="Current song title"
            className="rounded-2xl border border-white/[0.1] bg-[#16191E]/85 p-4 backdrop-blur-md"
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
            </div>
            <div className="mt-3 h-1.5 w-full overflow-hidden rounded-full bg-[#0E1013]/85">
              <div
                className="h-full bg-amber-500 transition-[width] duration-150"
                style={{ width: `${progressPct}%` }}
              />
            </div>
          </section>

          {/* 2. Middle Box: Scrollable Default-Size Song List & Upload MIDI from Mobile */}
          <section
            aria-label="Song list"
            className="flex h-[240px] shrink-0 flex-col overflow-hidden rounded-2xl border border-white/[0.1] bg-[#16191E]/85 backdrop-blur-md"
          >
            <div className="flex items-center justify-between gap-2 border-b border-white/[0.08] px-4 py-2.5">
              <div className="flex items-center gap-2">
                <span className="text-xs font-semibold text-[#D1D5DB]">Song List</span>
                <span className="font-mono text-xs text-[#9CA3AF] tabular-nums">
                  {songs.length} {songs.length === 1 ? 'song' : 'songs'}
                </span>
              </div>

              <div>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".mid,.midi,audio/midi,audio/x-midi"
                  multiple
                  aria-label="Upload MIDI file from mobile"
                  onChange={handleMobileMidiUpload}
                  className="hidden"
                />
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-amber-500/40 bg-amber-500/15 px-2.5 text-xs font-medium text-amber-300 transition-colors hover:bg-amber-500/25"
                >
                  <Upload className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Upload MIDI</span>
                </button>
              </div>
            </div>

            {uploadError && (
              <p role="alert" className="border-b border-red-500/25 bg-red-950/60 px-4 py-2 text-xs text-red-300">
                {uploadError}
              </p>
            )}
            {uploadNotice && !uploadError && (
              <p className="border-b border-emerald-500/20 bg-emerald-950/45 px-4 py-1.5 text-xs text-emerald-300">
                {uploadNotice}
              </p>
            )}

            <div className="flex-1 divide-y divide-white/[0.06] overflow-y-auto">
              {songs.length === 0 ? (
                <div className="flex h-full min-h-[160px] flex-col items-center justify-center px-6 py-8 text-center">
                  <Music className="h-6 w-6 text-[#6B7280]" aria-hidden="true" />
                  <p className="mt-2 text-xs font-medium text-[#D1D5DB]">
                    {isConnected ? 'No MIDI songs loaded on PC yet' : 'Not connected — song list is empty'}
                  </p>
                  <p className="mt-1 text-[11px] text-[#9CA3AF]">
                    {isConnected
                      ? 'Tap Upload MIDI above to send a .mid file from your phone'
                      : 'Pair PC above or tap Upload MIDI to load a .mid file'}
                  </p>
                </div>
              ) : (
                songs.map((song, idx) => {
                  const isSelected = song.id === selectedSongId;
                  const isSongPlaying = isSelected && isPlaying;
                  const rowBpm = isConnected
                    ? song.bpm
                    : (mobileBpmBySong[song.id] ?? song.bpm);
                  return (
                    <button
                      key={song.id}
                      type="button"
                      onClick={() => handleSelectSong(song.id)}
                      className={`flex min-h-[54px] w-full items-center justify-between gap-3 px-4 py-2.5 text-left transition-colors ${
                        isSelected
                          ? 'bg-amber-500/20 text-[#F4F5F7]'
                          : 'text-[#D1D5DB] hover:bg-white/[0.05]'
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

          {/* 3. Centered Landscape Keyboard Launch Button */}
          <div className="flex justify-center">
            <button
              type="button"
              aria-expanded={showKeyboard}
              onClick={() => setShowKeyboard(true)}
              className={`inline-flex h-11 min-w-[160px] items-center justify-center gap-2 rounded-xl border px-4 text-xs font-semibold backdrop-blur-md transition-colors focus-visible:outline-2 focus-visible:outline-amber-500 ${
                showKeyboard
                  ? 'border-amber-500/50 bg-amber-500/20 text-amber-300'
                  : 'border-white/[0.12] bg-[#16191E]/85 text-[#E5E7EB] hover:bg-[#1D2128]'
              }`}
            >
              <Keyboard className="h-4 w-4" aria-hidden="true" />
              <span>Keyboard</span>
            </button>
          </div>

          {/* 4. Bottom 5 Circular Controls: 2- (BPM-), 1- (Prev), Play/Stop, 1+ (Next), 2+ (BPM+) */}
          <section
            aria-label="Remote transport and BPM deck"
            className="mt-auto flex items-center justify-around gap-1.5 rounded-2xl border border-white/[0.1] bg-[#16191E]/85 px-3 py-4 backdrop-blur-md"
          >
            {/* 2- : BPM Decrease */}
            <button
              type="button"
              aria-label="Decrease BPM"
              onPointerDown={() => startBpmHold(-1)}
              onPointerUp={stopBpmRepeat}
              onPointerLeave={stopBpmRepeat}
              onPointerCancel={stopBpmRepeat}
              className="flex h-14 w-14 shrink-0 flex-col items-center justify-center rounded-full border border-white/[0.12] bg-[#0E1013]/90 text-[#E5E7EB] transition-transform active:scale-95 hover:bg-[#1D2128]"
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
              className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full border border-white/[0.12] bg-[#1D2128]/90 text-[#E5E7EB] transition-transform active:scale-95 hover:bg-[#262B34] disabled:opacity-40"
            >
              <SkipBack className="h-4 w-4 fill-current" aria-hidden="true" />
            </button>

            {/* Center Large Circle : Play / Stop */}
            <button
              type="button"
              aria-label={isPlayingOrPaused ? 'Stop playback' : 'Play MIDI'}
              disabled={!isConnected && !activeMobileSong}
              onClick={handlePlayStop}
              className={`flex h-[76px] w-[76px] shrink-0 flex-col items-center justify-center gap-0.5 rounded-full font-semibold transition-transform active:scale-95 focus-visible:outline-2 focus-visible:outline-offset-2 disabled:opacity-45 ${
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
              className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full border border-white/[0.12] bg-[#1D2128]/90 text-[#E5E7EB] transition-transform active:scale-95 hover:bg-[#262B34] disabled:opacity-40"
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
              className="flex h-14 w-14 shrink-0 flex-col items-center justify-center rounded-full border border-white/[0.12] bg-[#0E1013]/90 text-[#E5E7EB] transition-transform active:scale-95 hover:bg-[#1D2128]"
            >
              <Plus className="h-4 w-4" aria-hidden="true" />
              <span className="font-mono text-[10px] text-[#9CA3AF]">BPM</span>
            </button>
          </section>
        </main>
      </div>

      {/* Fullscreen Landscape Active-Only Piano Keyboard Overlay */}
      {showKeyboard && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Landscape piano keyboard"
          data-testid="landscape-keyboard-modal"
          data-orientation={isPortraitViewport ? 'rotated-landscape' : 'native-landscape'}
          style={
            isPortraitViewport
              ? {
                  width: '100dvh',
                  height: '100dvw',
                  transform: 'translate(-50%, -50%) rotate(90deg)',
                }
              : undefined
          }
          className={`fixed z-50 flex flex-col bg-[#0B0D10]/95 backdrop-blur-md ${
            isPortraitViewport ? 'top-1/2 left-1/2' : 'inset-0'
          }`}
        >
          {/* Compact Landscape Header Bar */}
          <div className="flex h-12 shrink-0 items-center justify-between gap-2 border-b border-white/[0.08] bg-[#16191E]/90 px-3">
            <div className="flex min-w-0 items-center gap-2.5">
              <button
                type="button"
                onClick={() => setShowKeyboard(false)}
                aria-label="Close landscape keyboard"
                className="inline-flex h-8 shrink-0 items-center gap-1 rounded-lg border border-white/[0.12] bg-[#0E1013] px-2.5 text-xs font-semibold text-[#F4F5F7] hover:bg-[#232933]"
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Exit</span>
              </button>

              <span className="truncate text-xs font-semibold text-[#F4F5F7]">
                {currentSongName}
              </span>
              <span className="hidden font-mono text-[11px] text-amber-400 sm:inline tabular-nums">
                {currentBpm} BPM
              </span>
            </div>

            <div className="flex shrink-0 items-center gap-2">
              <span
                data-testid="landscape-active-keys-info"
                className="font-mono text-[11px] text-amber-300 tabular-nums"
              >
                {keyboardLayout.notes.length > 0 &&
                keyboardLayout.minNote !== null &&
                keyboardLayout.maxNote !== null
                  ? `${keyboardLayout.notes.length} Active Keys · ${midiNoteToName(keyboardLayout.minNote)}–${midiNoteToName(keyboardLayout.maxNote)}`
                  : '0 Active Keys'}
              </span>

              {keyboardLayout.whiteKeys.length > 10 && (
                <div
                  role="group"
                  aria-label="Keyboard width mode"
                  className="inline-flex rounded-lg border border-white/[0.1] bg-[#0E1013] p-0.5 text-[11px]"
                >
                  <button
                    type="button"
                    onClick={() => setKeyboardFitMode('fit')}
                    aria-pressed={keyboardFitMode === 'fit'}
                    className={`h-6 rounded-md px-2 font-medium ${
                      keyboardFitMode === 'fit'
                        ? 'bg-amber-500 font-semibold text-[#0E1013]'
                        : 'text-[#9CA3AF] hover:text-[#F4F5F7]'
                    }`}
                  >
                    Fit
                  </button>
                  <button
                    type="button"
                    onClick={() => setKeyboardFitMode('wide')}
                    aria-pressed={keyboardFitMode === 'wide'}
                    className={`h-6 rounded-md px-2 font-medium ${
                      keyboardFitMode === 'wide'
                        ? 'bg-amber-500 font-semibold text-[#0E1013]'
                        : 'text-[#9CA3AF] hover:text-[#F4F5F7]'
                    }`}
                  >
                    Wide
                  </button>
                </div>
              )}

              <button
                type="button"
                aria-label={isPlayingOrPaused ? 'Stop playback' : 'Play MIDI'}
                disabled={!isConnected && !activeMobileSong}
                onClick={handlePlayStop}
                className={`inline-flex h-8 items-center gap-1 rounded-lg px-2.5 text-xs font-semibold disabled:opacity-40 ${
                  isPlayingOrPaused
                    ? 'border border-red-400/60 bg-red-500/20 text-red-200'
                    : 'bg-amber-500 text-[#0E1013] hover:bg-amber-400'
                }`}
              >
                {isPlayingOrPaused ? (
                  <>
                    <Square className="h-3 w-3 fill-current" aria-hidden="true" />
                    <span>Stop</span>
                  </>
                ) : (
                  <>
                    <Play className="h-3 w-3 fill-current" aria-hidden="true" />
                    <span>Play</span>
                  </>
                )}
              </button>
            </div>
          </div>

          {/* Active-Only Full Landscape Piano Keys (no inactive keys added) */}
          <div className="flex-1 overflow-x-auto overflow-y-hidden p-2 sm:p-3">
            {keyboardLayout.notes.length === 0 ? (
              <div className="flex h-full items-center justify-center rounded-xl border border-white/[0.08] bg-[#16191E]/80 text-center">
                <p className="text-xs text-[#9CA3AF]">
                  No active keys available on CabDeck PC right now.
                </p>
              </div>
            ) : keyboardLayout.whiteKeys.length === 0 ? (
              <div className="relative flex h-full w-full gap-1 select-none touch-none rounded-xl border border-white/[0.1] bg-[#0E1013] p-1.5">
                {keyboardLayout.blackKeys.map(({ note }) => {
                  const isActive = activeNotesSet.has(note);
                  const noteName = midiNoteToName(note);
                  return (
                    <button
                      key={note}
                      type="button"
                      data-active-key-note={note}
                      aria-label={`Play ${noteName}`}
                      onPointerDown={() => handleKeyDown(note)}
                      onPointerUp={() => handleKeyUp(note)}
                      onPointerLeave={() => handleKeyUp(note)}
                      onPointerCancel={() => handleKeyUp(note)}
                      className={`flex flex-1 items-end justify-center rounded-b-lg border pb-3 font-mono text-xs transition-colors ${
                        isActive
                          ? 'border-amber-300 bg-amber-500 font-bold text-[#0E1013]'
                          : 'border-white/15 bg-[#16191E] text-[#E5E7EB] active:bg-amber-500'
                      }`}
                    >
                      {noteName}
                    </button>
                  );
                })}
              </div>
            ) : (
              <div
                style={{
                  minWidth: `${Math.max(
                    100,
                    keyboardLayout.whiteKeys.length * (keyboardFitMode === 'wide' ? 46 : 22)
                  )}px`,
                }}
                className="relative h-full w-full select-none touch-none rounded-xl border border-white/[0.1] bg-[#0E1013] p-1.5"
              >
                <div className="relative flex h-full w-full gap-[2px]">
                  {keyboardLayout.whiteKeys.map((note, idx) => {
                    const isActive = activeNotesSet.has(note);
                    const noteName = midiNoteToName(note);
                    const showLabel =
                      note % 12 === 0 ||
                      idx === 0 ||
                      idx === keyboardLayout.whiteKeys.length - 1 ||
                      keyboardLayout.whiteKeys.length <= 18;
                    return (
                      <button
                        key={note}
                        type="button"
                        data-active-key-note={note}
                        aria-label={`Play ${noteName}`}
                        onPointerDown={() => handleKeyDown(note)}
                        onPointerUp={() => handleKeyUp(note)}
                        onPointerLeave={() => handleKeyUp(note)}
                        onPointerCancel={() => handleKeyUp(note)}
                        className={`flex flex-1 items-end justify-center rounded-b-md pb-2 font-mono text-[10px] leading-none transition-colors ${
                          keyboardFitMode === 'fit' ? 'min-w-[18px]' : 'min-w-[42px]'
                        } ${
                          isActive
                            ? 'bg-amber-400 font-bold text-[#0E1013]'
                            : 'bg-[#E5E7EB] text-[#4B5563] active:bg-amber-300'
                        }`}
                      >
                        {showLabel ? noteName : ''}
                      </button>
                    );
                  })}

                  {keyboardLayout.blackKeys.map(({ note, afterWhiteIndex }) => {
                    const isActive = activeNotesSet.has(note);
                    const noteName = midiNoteToName(note);
                    const whiteW = 100 / Math.max(1, keyboardLayout.whiteKeys.length);
                    const leftPct =
                      afterWhiteIndex < 0
                        ? 0
                        : (afterWhiteIndex + 1) * whiteW - whiteW * 0.34;
                    const widthPct = whiteW * 0.68;
                    return (
                      <button
                        key={note}
                        type="button"
                        data-active-key-note={note}
                        aria-label={`Play ${noteName}`}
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
                        title={noteName}
                        className={`absolute top-0 z-10 flex h-[58%] items-end justify-center rounded-b-md border pb-1 font-mono text-[8px] transition-colors ${
                          isActive
                            ? 'border-amber-300 bg-amber-500 font-bold text-[#0E1013]'
                            : 'border-black bg-[#111317] text-[#9CA3AF] active:bg-amber-500'
                        }`}
                      >
                        {keyboardLayout.whiteKeys.length <= 18 ? noteName : ''}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
