import {
  parseRemoteCommand,
  type RemoteBridgeStatus,
  type RemoteCommand,
  type RemoteStatePayload,
} from './remoteProtocol';

interface DesktopBridgeInfo {
  port: number;
  lanUrls: string[];
  pin: string;
  hostSecret: string;
  wsPath: string;
  androidClients: number;
}

interface CabDeckDesktopApi {
  isDesktop?: boolean;
  getRemoteInfo: () => Promise<DesktopBridgeInfo | null>;
  regeneratePin: () => Promise<string | null>;
}

declare global {
  interface Window {
    cabdeckDesktop?: CabDeckDesktopApi;
  }
}

type StatusListener = (status: RemoteBridgeStatus) => void;
type CommandListener = (cmd: RemoteCommand) => void;

class RemoteBridgeClient {
  private ws: WebSocket | null = null;
  private reconnectTimer: number | null = null;
  private started = false;
  private hostSecret = '';
  private wsConnectBase = '';
  private latestState: RemoteStatePayload | null = null;
  private lastKeySignature = '';
  private lastSentAt = 0;
  private pendingTimer: number | null = null;

  private status: RemoteBridgeStatus = {
    available: false,
    connectedToBridge: false,
    androidClients: 0,
    pin: '',
    lanUrls: [],
    port: null,
    wsPath: '/ws/remote',
  };

  private statusListeners = new Set<StatusListener>();
  private commandListeners = new Set<CommandListener>();

  start() {
    if (this.started || typeof window === 'undefined') return;
    this.started = true;
    void this.initConnection();
  }

  private emitStatus() {
    const snap = { ...this.status, lanUrls: [...this.status.lanUrls] };
    for (const fn of this.statusListeners) {
      fn(snap);
    }
  }

  private async fetchBridgeConfig(): Promise<DesktopBridgeInfo | null> {
    if (window.cabdeckDesktop?.getRemoteInfo) {
      try {
        const info = await window.cabdeckDesktop.getRemoteInfo();
        if (info && info.hostSecret) {
          this.wsConnectBase = `ws://127.0.0.1:${info.port}${info.wsPath}`;
          return info;
        }
      } catch {
        // Fallback below
      }
    }

    try {
      const res = await fetch('/api/remote/host-info', { credentials: 'same-origin' });
      if (!res.ok) return null;
      const data = (await res.json()) as DesktopBridgeInfo & { ok?: boolean };
      if (!data?.ok || !data.hostSecret) return null;
      const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const wsPath = data.wsPath || '/ws/remote';
      const fallbackUrl = `${proto}//${window.location.host}${wsPath}`;
      this.wsConnectBase = fallbackUrl;
      return {
        ...data,
        lanUrls: data.lanUrls && data.lanUrls.length > 0 ? data.lanUrls : [fallbackUrl],
      };
    } catch {
      return null;
    }
  }

  private async initConnection() {
    const info = await this.fetchBridgeConfig();
    if (!info) {
      this.status = {
        ...this.status,
        available: false,
        connectedToBridge: false,
      };
      this.emitStatus();
      this.scheduleReconnect();
      return;
    }

    this.hostSecret = info.hostSecret;
    this.status = {
      available: true,
      connectedToBridge: false,
      androidClients: info.androidClients ?? 0,
      pin: info.pin,
      lanUrls: info.lanUrls ?? [],
      port: info.port ?? null,
      wsPath: info.wsPath || '/ws/remote',
    };
    this.emitStatus();
    this.openSocket();
  }

  private openSocket() {
    if (!this.wsConnectBase || !this.hostSecret) return;
    if (this.ws && (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING)) {
      return;
    }

    const sep = this.wsConnectBase.includes('?') ? '&' : '?';
    const url = `${this.wsConnectBase}${sep}role=host&hostToken=${encodeURIComponent(this.hostSecret)}`;
    try {
      const ws = new WebSocket(url);
      this.ws = ws;

      ws.onopen = () => {
        this.status = { ...this.status, connectedToBridge: true };
        this.emitStatus();
        if (this.latestState) {
          this.flushStateNow(this.latestState);
        }
      };

      ws.onmessage = (event) => {
        try {
          const msg = JSON.parse(String(event.data || '{}')) as {
            type?: string;
            androidClients?: number;
            pin?: string;
            payload?: unknown;
          };
          if (msg.type === 'presence') {
            this.status = {
              ...this.status,
              androidClients: typeof msg.androidClients === 'number' ? msg.androidClients : this.status.androidClients,
              pin: typeof msg.pin === 'string' && msg.pin ? msg.pin : this.status.pin,
            };
            this.emitStatus();
            return;
          }
          if (msg.type === 'command') {
            const cmd = parseRemoteCommand(msg.payload);
            if (cmd) {
              if (cmd.action === 'getState' && this.latestState) {
                this.flushStateNow(this.latestState);
              }
              for (const fn of this.commandListeners) {
                fn(cmd);
              }
            }
          }
        } catch {
          // Ignore malformed frame
        }
      };

      ws.onclose = () => {
        if (this.ws === ws) {
          this.ws = null;
        }
        this.status = { ...this.status, connectedToBridge: false };
        this.emitStatus();
        this.scheduleReconnect();
      };

      ws.onerror = () => {
        // Closed handler handles reconnect
      };
    } catch {
      this.scheduleReconnect();
    }
  }

  private scheduleReconnect() {
    if (this.reconnectTimer !== null) return;
    this.reconnectTimer = window.setTimeout(() => {
      this.reconnectTimer = null;
      void this.initConnection();
    }, 3000);
  }

  private flushStateNow(state: RemoteStatePayload) {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    this.lastSentAt = Date.now();
    try {
      this.ws.send(JSON.stringify({ type: 'state', payload: state }));
    } catch {
      // Ignore closed socket
    }
  }

  sendState(state: RemoteStatePayload) {
    this.latestState = state;
    const keySig = [
      state.selectedSongId,
      state.isPlaying,
      state.isPaused,
      state.bpm,
      state.transpose,
      state.loop,
      state.baseNote,
      state.autoFit48,
      state.voiceMode,
      state.volume.toFixed(2),
      state.muted,
      state.eq.enabled,
      state.reverb.enabled,
      state.reverb.wetPct,
      state.songs.length,
    ].join('|');

    const now = Date.now();
    const importantChange = keySig !== this.lastKeySignature;
    this.lastKeySignature = keySig;

    if (importantChange || now - this.lastSentAt >= 120) {
      if (this.pendingTimer !== null) {
        window.clearTimeout(this.pendingTimer);
        this.pendingTimer = null;
      }
      this.flushStateNow(state);
      return;
    }

    if (this.pendingTimer === null) {
      this.pendingTimer = window.setTimeout(() => {
        this.pendingTimer = null;
        if (this.latestState) {
          this.flushStateNow(this.latestState);
        }
      }, 120);
    }
  }

  async regeneratePin(): Promise<string | null> {
    if (window.cabdeckDesktop?.regeneratePin) {
      const next = await window.cabdeckDesktop.regeneratePin();
      if (next) {
        this.status = { ...this.status, pin: next, androidClients: 0 };
        this.emitStatus();
      }
      return next;
    }
    try {
      const res = await fetch('/api/remote/regenerate-pin', {
        method: 'POST',
        credentials: 'same-origin',
      });
      if (!res.ok) return null;
      const data = (await res.json()) as { ok?: boolean; pin?: string };
      if (data?.pin) {
        this.status = { ...this.status, pin: data.pin, androidClients: 0 };
        this.emitStatus();
        return data.pin;
      }
    } catch {
      // Ignore error
    }
    return null;
  }

  getStatus(): RemoteBridgeStatus {
    return { ...this.status, lanUrls: [...this.status.lanUrls] };
  }

  subscribeStatus(listener: StatusListener): () => void {
    this.start();
    this.statusListeners.add(listener);
    listener(this.getStatus());
    return () => {
      this.statusListeners.delete(listener);
    };
  }

  subscribeCommands(listener: CommandListener): () => void {
    this.start();
    this.commandListeners.add(listener);
    return () => {
      this.commandListeners.delete(listener);
    };
  }
}

export const remoteBridgeClient = new RemoteBridgeClient();
