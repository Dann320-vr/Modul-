import { useEffect, useState } from 'react';
import { Check, ChevronDown, ChevronUp, Copy, RefreshCw, Smartphone } from 'lucide-react';
import { remoteBridgeClient } from '../remote/remoteClient';
import { ANDROID_PROTOCOL_DOC, type RemoteBridgeStatus } from '../remote/remoteProtocol';

export function AndroidRemotePanel() {
  const [status, setStatus] = useState<RemoteBridgeStatus>(() => remoteBridgeClient.getStatus());
  const [copiedField, setCopiedField] = useState<string | null>(null);
  const [showDocs, setShowDocs] = useState(false);

  useEffect(() => {
    return remoteBridgeClient.subscribeStatus(setStatus);
  }, []);

  const copyValue = async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedField(key);
      window.setTimeout(() => {
        setCopiedField((prev) => (prev === key ? null : prev));
      }, 1800);
    } catch {
      // Ignore clipboard restrictions
    }
  };

  const primaryUrl = status.lanUrls[0] ?? 'ws://localhost:3840/ws/remote';
  const fullUrlWithPin = status.pin ? `${primaryUrl}?pin=${status.pin}` : primaryUrl;

  return (
    <section
      aria-label="Android wireless remote bridge"
      className="rounded-xl border border-white/[0.08] bg-[#16191E] p-4 sm:p-5 space-y-4"
    >
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-start gap-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-white/[0.08] bg-[#0E1013] text-amber-400">
            <Smartphone className="h-5 w-5" aria-hidden="true" />
          </div>
          <div>
            <h2 className="text-base font-semibold text-[#F4F5F7]">
              Android Wireless Remote Bridge
            </h2>
            <p className="mt-0.5 text-xs text-[#9CA3AF]">
              Connect your custom Android app over local Wi-Fi via WebSocket or HTTP JSON to control playback, BPM, keys, and FX.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 font-mono text-xs tabular-nums shrink-0">
          <span className={status.connectedToBridge ? 'text-emerald-400' : 'text-[#9CA3AF]'}>
            {status.connectedToBridge ? 'Bridge Active' : 'Connecting...'}
          </span>
          <span aria-hidden="true" className="text-[#4B5563]">·</span>
          <span className={status.androidClients > 0 ? 'text-amber-300' : 'text-[#9CA3AF]'}>
            {status.androidClients} {status.androidClients === 1 ? 'Android device' : 'Android devices'}
          </span>
        </div>
      </div>

      <div className="grid gap-3 md:grid-cols-2">
        {/* WebSocket Endpoint */}
        <div className="min-w-0 rounded-lg border border-white/[0.08] bg-[#0E1013] p-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-medium text-[#9CA3AF]">WebSocket Endpoint</span>
            <button
              type="button"
              onClick={() => copyValue('url', fullUrlWithPin)}
              className="inline-flex h-7 shrink-0 items-center gap-1.5 rounded border border-white/[0.08] bg-[#1D2128] px-2.5 text-[11px] font-medium text-[#E5E7EB] hover:bg-[#262B34]"
            >
              {copiedField === 'url' ? (
                <>
                  <Check className="h-3 w-3 text-emerald-400" aria-hidden="true" />
                  <span>Copied URL+PIN</span>
                </>
              ) : (
                <>
                  <Copy className="h-3 w-3" aria-hidden="true" />
                  <span>Copy URL + PIN</span>
                </>
              )}
            </button>
          </div>
          <p className="mt-2 truncate font-mono text-xs text-[#F4F5F7] select-all">
            {primaryUrl}
          </p>
          {status.lanUrls.length > 1 && (
            <p className="mt-1 truncate font-mono text-[11px] text-[#6B7280]">
              Also: {status.lanUrls.slice(1).join(' · ')}
            </p>
          )}
        </div>

        {/* Pairing PIN */}
        <div className="min-w-0 rounded-lg border border-white/[0.08] bg-[#0E1013] p-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-medium text-[#9CA3AF]">Pairing PIN</span>
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => copyValue('pin', status.pin)}
                disabled={!status.pin}
                className="inline-flex h-7 shrink-0 items-center gap-1.5 rounded border border-white/[0.08] bg-[#1D2128] px-2.5 text-[11px] font-medium text-[#E5E7EB] hover:bg-[#262B34] disabled:opacity-50"
              >
                {copiedField === 'pin' ? (
                  <>
                    <Check className="h-3 w-3 text-emerald-400" aria-hidden="true" />
                    <span>Copied</span>
                  </>
                ) : (
                  <>
                    <Copy className="h-3 w-3" aria-hidden="true" />
                    <span>Copy PIN</span>
                  </>
                )}
              </button>
              <button
                type="button"
                onClick={() => void remoteBridgeClient.regeneratePin()}
                className="inline-flex h-7 shrink-0 items-center gap-1 rounded border border-white/[0.08] bg-[#1D2128] px-2.5 text-[11px] font-medium text-[#D1D5DB] hover:bg-[#262B34]"
              >
                <RefreshCw className="h-3 w-3" aria-hidden="true" />
                <span>New PIN</span>
              </button>
            </div>
          </div>
          <p className="mt-2 font-mono text-lg font-semibold tracking-widest text-amber-400 tabular-nums select-all">
            {status.pin || '------'}
          </p>
        </div>
      </div>

      {/* Collapsible Android App API / Protocol Reference */}
      <div className="border-t border-white/[0.06] pt-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => setShowDocs((prev) => !prev)}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-[#D1D5DB] hover:text-amber-300"
          >
            {showDocs ? (
              <ChevronUp className="h-4 w-4" aria-hidden="true" />
            ) : (
              <ChevronDown className="h-4 w-4" aria-hidden="true" />
            )}
            <span>Android App API &amp; JSON Commands</span>
          </button>

          <button
            type="button"
            onClick={() => copyValue('spec', JSON.stringify(ANDROID_PROTOCOL_DOC, null, 2))}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-white/[0.08] bg-[#1D2128] px-3 text-xs font-medium text-[#D1D5DB] hover:bg-[#262B34]"
          >
            {copiedField === 'spec' ? (
              <>
                <Check className="h-3.5 w-3.5 text-emerald-400" aria-hidden="true" />
                <span>Copied JSON Spec</span>
              </>
            ) : (
              <>
                <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Copy Protocol Spec</span>
              </>
            )}
          </button>
        </div>

        {showDocs && (
          <div className="mt-3 space-y-2 break-words rounded-lg border border-white/[0.06] bg-[#0B0D10] p-3 font-mono text-[11px] text-[#9CA3AF]">
            <p className="text-[#E5E7EB]">
              1. WebSocket connect:{' '}
              <span className="break-all text-amber-300">{fullUrlWithPin}</span>
            </p>
            <p>
              2. Or send JSON after connect:{' '}
              <span className="break-all text-[#D1D5DB]">{`{"type":"auth","pin":"${status.pin || '123456'}"}`}</span>
            </p>
            <p>
              3. Send commands:{' '}
              <span className="break-all text-[#D1D5DB]">{`{"type":"command","action":"play"}`}</span> ·{' '}
              <span className="break-all text-[#D1D5DB]">{`{"action":"setBpm","bpm":135}`}</span> ·{' '}
              <span className="break-all text-[#D1D5DB]">{`{"action":"triggerKey","note":48,"durationMs":320}`}</span>
            </p>
            <p>
              4. HTTP REST fallback:{' '}
              <span className="break-all text-[#D1D5DB]">
                POST /api/remote/command (Header: X-CabDeck-Pin) · GET /api/remote/state · GET /api/remote/ping
              </span>
            </p>
          </div>
        )}
      </div>
    </section>
  );
}
