import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { X } from 'lucide-react';
import { TopBar } from './components/TopBar';
import { TeloletView } from './components/TeloletView';
import { SettingsView } from './components/SettingsView';
import { PhoneRemoteView } from './components/PhoneRemoteView';
import { audioEngine } from './audio/audioEngine';
import { teloletEngine } from './audio/teloletEngine';
import {
  loadAudioEffectsFromStorage,
  saveAudioEffectsToStorage,
} from './audio/dspMath';
import { parseRemoteLaunchParams } from './remote/remoteNavigation';
import type {
  AppView,
  AudioEffectsSettings,
  PersistedPreferences,
} from './types/sound';
import {
  loadPreferencesFromStorage,
  savePreferencesToStorage,
} from './utils/audioUtils';

const MOBILE_VIEWS: { id: AppView; label: string }[] = [
  { id: 'telolet', label: 'Telolet' },
  { id: 'settings', label: 'Settings' },
];

function isCapacitorNativeApp(): boolean {
  if (typeof window === 'undefined') return false;
  return Boolean(
    (window as unknown as { Capacitor?: { isNativePlatform?: () => boolean } }).Capacitor?.isNativePlatform?.()
  );
}

function isElectronDesktopApp(): boolean {
  if (typeof window === 'undefined') return false;
  return Boolean(
    (window as unknown as { cabdeckDesktop?: { isDesktop?: boolean } }).cabdeckDesktop?.isDesktop
  );
}

function isPcModeRequested(pathname: string, search: string): boolean {
  const params = new URLSearchParams(search || '');
  const cleanPath = (pathname || '/').replace(/\/+$/, '') || '/';
  const pcParam = params.get('pc');
  return pcParam === '1' || pcParam === 'true' || cleanPath === '/pc';
}

export default function App() {
  const initialLaunch = useMemo(
    () =>
      typeof window !== 'undefined'
        ? parseRemoteLaunchParams(window.location.pathname, window.location.search)
        : { isRemoteMode: false, initialPin: '' },
    []
  );
  const isNativeMobile = useMemo(() => isCapacitorNativeApp(), []);
  const isElectronDesktop = useMemo(() => isElectronDesktopApp(), []);
  const isExplicitPc = useMemo(
    () =>
      typeof window !== 'undefined' &&
      isPcModeRequested(window.location.pathname, window.location.search),
    []
  );
  const isRemoteOnly =
    isNativeMobile || initialLaunch.isRemoteMode || (!isElectronDesktop && !isExplicitPc);

  const [prefs, setPrefs] = useState<PersistedPreferences>(() => loadPreferencesFromStorage());
  const [fxSettings, setFxSettings] = useState<AudioEffectsSettings>(() =>
    loadAudioEffectsFromStorage()
  );
  const [activeView, setActiveView] = useState<AppView>('telolet');
  const [notice, setNotice] = useState<{ type: 'error' | 'info'; message: string } | null>(null);
  const [outputDevices, setOutputDevices] = useState<MediaDeviceInfo[]>([]);
  const supportsOutputRouting = useMemo(() => audioEngine.supportsOutputSelection(), []);
  const noticeTimerRef = useRef<number | null>(null);

  const showNotice = useCallback((message: string, type: 'error' | 'info' = 'info') => {
    setNotice({ type, message });
    if (noticeTimerRef.current) {
      window.clearTimeout(noticeTimerRef.current);
    }
    noticeTimerRef.current = window.setTimeout(() => {
      setNotice(null);
    }, 3500);
  }, []);

  // Persist user preferences in localStorage
  useEffect(() => {
    if (isRemoteOnly) return;
    savePreferencesToStorage(prefs);
    audioEngine.setVolume(prefs.volume, prefs.muted);
  }, [prefs, isRemoteOnly]);

  // Persist and apply master EQ + Reverb 2 FX settings
  useEffect(() => {
    if (isRemoteOnly) return;
    saveAudioEffectsToStorage(fxSettings);
    teloletEngine.setAudioEffectsSettings(fxSettings);
  }, [fxSettings, isRemoteOnly]);

  const refreshOutputDevices = useCallback(async () => {
    if (!navigator.mediaDevices?.enumerateDevices) return;
    try {
      const devices = await navigator.mediaDevices.enumerateDevices();
      setOutputDevices(devices.filter((d) => d.kind === 'audiooutput'));
    } catch {
      // Ignore permission or browser restriction errors
    }
  }, []);

  useEffect(() => {
    if (!isRemoteOnly && supportsOutputRouting) {
      refreshOutputDevices();
    }
  }, [isRemoteOnly, supportsOutputRouting, refreshOutputDevices]);

  const handleStopSoundboard = useCallback(() => {
    audioEngine.stopAll();
  }, []);

  const handleVolumeChange = useCallback((value: number) => {
    const clamped = Math.max(0, Math.min(1, value));
    setPrefs((prev) => ({ ...prev, volume: clamped, muted: clamped === 0 }));
  }, []);

  const handleToggleMute = useCallback(() => {
    setPrefs((prev) => ({ ...prev, muted: !prev.muted }));
  }, []);

  const handleSetMuted = useCallback((muted: boolean) => {
    setPrefs((prev) => ({ ...prev, muted }));
  }, []);

  const handleChangeOutputDevice = useCallback(
    async (deviceId: string) => {
      const ok = await audioEngine.setOutputDevice(deviceId);
      setPrefs((prev) => ({ ...prev, outputDeviceId: ok ? deviceId : 'default' }));
      if (!ok && deviceId !== 'default') {
        showNotice('Could not switch output device in this browser.', 'error');
      }
    },
    [showNotice]
  );

  if (isRemoteOnly) {
    return <PhoneRemoteView initialPin={initialLaunch.initialPin} />;
  }

  return (
    <div id="top" className="min-h-screen bg-[#0E1013] text-[#F4F5F7]">
      <TopBar activeView={activeView} onChangeView={setActiveView} />

      <main className="mx-auto max-w-6xl space-y-4 px-4 py-4 pb-14 sm:space-y-6 sm:px-6 sm:py-6 lg:px-8">
        {/* Compact mobile view switch */}
        <div
          role="tablist"
          aria-label="App view"
          className="grid grid-cols-2 gap-1 rounded-lg border border-white/[0.08] bg-[#16191E] p-1 sm:hidden"
        >
          {MOBILE_VIEWS.map((tab) => {
            const isActive = activeView === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={isActive}
                onClick={() => setActiveView(tab.id)}
                className={`h-10 rounded-md text-xs font-medium transition-colors ${
                  isActive
                    ? 'bg-[#262B34] text-[#F4F5F7]'
                    : 'text-[#9CA3AF] hover:text-[#F4F5F7]'
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </div>

        {/* Inline feedback banner */}
        {notice && (
          <div
            role={notice.type === 'error' ? 'alert' : 'status'}
            className={`flex items-center justify-between gap-3 rounded-lg border px-4 py-2.5 text-sm ${
              notice.type === 'error'
                ? 'border-red-500/40 bg-red-500/10 text-red-200'
                : 'border-amber-500/30 bg-amber-500/10 text-amber-100'
            }`}
          >
            <span>{notice.message}</span>
            <button
              type="button"
              onClick={() => setNotice(null)}
              aria-label="Dismiss message"
              className="inline-flex h-8 w-8 items-center justify-center rounded-md hover:bg-white/10"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        )}

        <div
          className={activeView === 'telolet' ? 'space-y-4 sm:space-y-6' : 'hidden'}
          aria-hidden={activeView !== 'telolet'}
        >
          <TeloletView
            volume={prefs.volume}
            muted={prefs.muted}
            outputDeviceId={prefs.outputDeviceId}
            fxSettings={fxSettings}
            onUpdateFx={setFxSettings}
            onVolumeChange={handleVolumeChange}
            onToggleMute={handleToggleMute}
            onSetMuted={handleSetMuted}
            onStopSoundboard={handleStopSoundboard}
          />
        </div>

        {activeView === 'settings' ? (
          <SettingsView
            fxSettings={fxSettings}
            onChangeFx={setFxSettings}
            supportsOutputRouting={supportsOutputRouting}
            outputDevices={outputDevices}
            selectedOutputId={prefs.outputDeviceId}
            onChangeOutputDevice={handleChangeOutputDevice}
            onRefreshOutputDevices={refreshOutputDevices}
          />
        ) : null}

        {/* Quiet footer note */}
        <footer className="border-t border-white/[0.06] pt-5 text-xs text-[#6B7280]">
          <p>
            CabDeck plays locally through your own speaker or headphones only. Custom audio files stay stored inside this browser.
          </p>
        </footer>
      </main>
    </div>
  );
}
