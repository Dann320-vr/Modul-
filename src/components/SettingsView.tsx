import { Play, RotateCcw, Speaker } from 'lucide-react';
import { DEFAULT_AUDIO_FX_SETTINGS } from '../audio/dspMath';
import { teloletEngine } from '../audio/teloletEngine';
import { AndroidRemotePanel } from './AndroidRemotePanel';
import { ParametricEq2Panel } from './ParametricEq2Panel';
import { Reverb2Panel } from './Reverb2Panel';
import type { AudioEffectsSettings } from '../types/sound';

interface SettingsViewProps {
  fxSettings: AudioEffectsSettings;
  onChangeFx: (next: AudioEffectsSettings) => void;
  supportsOutputRouting: boolean;
  outputDevices: MediaDeviceInfo[];
  selectedOutputId: string;
  onChangeOutputDevice: (deviceId: string) => void;
  onRefreshOutputDevices: () => void;
}

export function SettingsView({
  fxSettings,
  onChangeFx,
  supportsOutputRouting,
  outputDevices,
  selectedOutputId,
  onChangeOutputDevice,
  onRefreshOutputDevices,
}: SettingsViewProps) {
  return (
    <div className="space-y-5">
      {/* Studio Master FX Header */}
      <section
        aria-label="Audio effects settings"
        className="flex flex-col gap-3 rounded-xl border border-white/[0.08] bg-[#16191E] p-4 sm:flex-row sm:items-center sm:justify-between sm:p-5"
      >
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-[#F4F5F7] sm:text-3xl">
            Audio FX &amp; Settings
          </h1>
          <p className="mt-0.5 text-xs text-[#9CA3AF] sm:text-sm">
            Master Parametric EQ 2 and Reeverb 2 chain applied live to all Telolet voices and MIDI playback.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => teloletEngine.triggerTestHornBurst()}
            className="inline-flex h-10 items-center gap-2 rounded-lg bg-amber-500 px-4 text-sm font-semibold text-[#0E1013] whitespace-nowrap transition-colors hover:bg-amber-400 focus-visible:outline-2 focus-visible:outline-amber-400"
          >
            <Play className="h-4 w-4 fill-current" aria-hidden="true" />
            <span>Test Horn Trio</span>
          </button>

          <button
            type="button"
            onClick={() => onChangeFx(DEFAULT_AUDIO_FX_SETTINGS)}
            className="inline-flex h-10 items-center gap-1.5 rounded-lg border border-white/[0.08] bg-[#1D2128] px-3.5 text-xs font-medium text-[#D1D5DB] whitespace-nowrap transition-colors hover:bg-[#262B34]"
          >
            <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Reset All FX</span>
          </button>
        </div>
      </section>

      {/* FL Studio Parametric EQ 2 */}
      <ParametricEq2Panel
        settings={fxSettings.eq}
        onChange={(eq) => onChangeFx({ ...fxSettings, eq })}
      />

      {/* FL Studio Fruity Reeverb 2 */}
      <Reverb2Panel
        settings={fxSettings.reverb}
        onChange={(reverb) => onChangeFx({ ...fxSettings, reverb })}
      />

      {/* Android Wireless Remote Bridge */}
      <AndroidRemotePanel />

      {/* Audio Output Device Routing (when browser supports setSinkId) */}
      {supportsOutputRouting && (
        <section
          aria-label="Audio output device"
          className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-white/[0.08] bg-[#16191E] p-4 sm:p-5"
        >
          <div className="flex items-center gap-2.5">
            <Speaker className="h-4 w-4 text-amber-400" aria-hidden="true" />
            <div>
              <h2 className="text-sm font-semibold text-[#F4F5F7]">Audio Output Device</h2>
              <p className="text-xs text-[#9CA3AF]">
                Route CabDeck audio to a specific speaker, headset, or DAC.
              </p>
            </div>
          </div>

          <select
            aria-label="Audio output device"
            value={selectedOutputId}
            onFocus={onRefreshOutputDevices}
            onChange={(e) => onChangeOutputDevice(e.target.value)}
            className="h-10 max-w-xs rounded-lg border border-white/[0.08] bg-[#0E1013] px-3 text-xs text-[#F4F5F7] focus-visible:outline-2 focus-visible:outline-amber-500"
          >
            <option value="default">System Default Output</option>
            {outputDevices.map((dev, idx) => (
              <option key={dev.deviceId || idx} value={dev.deviceId}>
                {dev.label || `Audio Output ${idx + 1}`}
              </option>
            ))}
          </select>
        </section>
      )}
    </div>
  );
}
