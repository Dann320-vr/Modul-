import type { RemoteCommand, RemoteStatePayload } from './remoteProtocol';

export type PhoneConnectionState =
  | 'disconnected'
  | 'connecting'
  | 'connected'
  | 'auth_error';

export interface PhoneConnectionSnapshot {
  state: PhoneConnectionState;
  error: string | null;
  host: string;
  pin: string;
}

const STORAGE_HOST_KEY = 'cabdeck:phone-remote:host:v1';
const STORAGE_PIN_KEY = 'cabdeck:phone-remote:pin:v1';

export function getDefaultRemoteHost(): string {
  if (typeof window === 'undefined') return '';
  try {
    const saved = window.localStorage.getItem(STORAGE_HOST_KEY);
    if (saved && saved.trim().length > 0) {
      return saved.trim();
    }
    const isCapacitorNative = Boolean(
      (window as unknown as { Capacitor?: { isNativePlatform?: () => boolean } }).Capacitor?.isNativePlatform?.()
    );
    if (
      !isCapacitorNative &&
      window.location.protocol !== 'file:' &&
      window.location.host &&
      window.location.hostname !== 'localhost' &&
      window.location.hostname !== '127.0.0.1'
    ) {
      return window.location.host;
    }
    return '';
  } catch {
    return '';
  }
}

export function getSavedRemotePin(): string {
  if (typeof window === 'undefined') return '';
  try {
    return window.localStorage.getItem(STORAGE_PIN_KEY) || '';
  } catch {
    return '';
  }
}

export function saveRemoteCredentials(host: string, pin: string) {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(STORAGE_HOST_KEY, host);
    window.localStorage.setItem(STORAGE_PIN_KEY, pin);
  } catch {
    // Ignore storage errors
  }
}

export function clearSavedRemotePin() {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.removeItem(STORAGE_PIN_KEY);
  } catch {
    // Ignore
  }
}

export class PhoneRemoteClient {
  private ws: WebSocket | null = null;
  private reconnectTimer: number | null = null;
  private intentionalClose = false;
  private host = '';
  private pin = '';

  private conn: PhoneConnectionSnapshot = {
    state: 'disconnected',
    error: null,
    host: '',
    pin: '',
  };

  private remoteState: RemoteStatePayload | null = null;
  private connListeners = new Set<(snap: PhoneConnectionSnapshot) => void>();
  private stateListeners = new Set<(state: RemoteStatePayload | null) => void>();

  private emitConn() {
    const snap = { ...this.conn };
    for (const fn of this.connListeners) {
      fn(snap);
    }
  }

  private emitState() {
    for (const fn of this.stateListeners) {
      fn(this.remoteState);
    }
  }

  connect(hostInput: string, pinInput: string) {
    const cleanHost = hostInput.trim().replace(/^https?:\/\//i, '').replace(/^wss?:\/\//i, '').replace(/\/.*$/, '');
    const cleanPin = pinInput.trim();
    if (!cleanHost || !cleanPin) return;

    this.disconnect(false);
    this.intentionalClose = false;
    this.host = cleanHost;
    this.pin = cleanPin;
    saveRemoteCredentials(cleanHost, cleanPin);

    this.conn = {
      state: 'connecting',
      error: null,
      host: cleanHost,
      pin: cleanPin,
    };
    this.emitConn();
    this.openSocket();
  }

  private openSocket() {
    if (!this.host || !this.pin) return;
    const isHttps = typeof window !== 'undefined' && window.location.protocol === 'https:';
    const wsProto = isHttps ? 'wss:' : 'ws:';
    const url = `${wsProto}//${this.host}/ws/remote`;

    try {
      const ws = new WebSocket(url);
      this.ws = ws;

      ws.onopen = () => {
        ws.send(JSON.stringify({ type: 'auth', pin: this.pin }));
      };

      ws.onmessage = (event) => {
        try {
          const msg = JSON.parse(String(event.data || '{}')) as {
            type?: string;
            error?: string;
            state?: RemoteStatePayload | null;
            payload?: RemoteStatePayload;
          };

          if (msg.type === 'welcome') {
            this.conn = {
              state: 'connected',
              error: null,
              host: this.host,
              pin: this.pin,
            };
            this.emitConn();
            if (msg.state) {
              this.remoteState = msg.state;
              this.emitState();
            } else {
              this.sendCommand({ action: 'getState' });
            }
            return;
          }

          if (msg.type === 'state' && msg.payload) {
            this.remoteState = msg.payload;
            this.emitState();
            return;
          }

          if (msg.type === 'error') {
            this.intentionalClose = true;
            clearSavedRemotePin();
            this.conn = {
              state: 'auth_error',
              error: msg.error || 'Invalid pairing PIN. Check CabDeck PC Settings.',
              host: this.host,
              pin: this.pin,
            };
            this.emitConn();
            ws.close();
          }
        } catch {
          // Ignore malformed message
        }
      };

      ws.onclose = () => {
        if (this.ws === ws) {
          this.ws = null;
        }
        if (this.intentionalClose || this.conn.state === 'auth_error') {
          return;
        }
        this.conn = {
          ...this.conn,
          state: 'disconnected',
          error: 'Connection lost. Reconnecting...',
        };
        this.emitConn();
        this.scheduleReconnect();
      };

      ws.onerror = () => {
        // onclose handles reconnect
      };
    } catch {
      this.conn = {
        ...this.conn,
        state: 'disconnected',
        error: 'Could not reach PC host.',
      };
      this.emitConn();
      this.scheduleReconnect();
    }
  }

  private scheduleReconnect() {
    if (this.reconnectTimer !== null || this.intentionalClose) return;
    this.reconnectTimer = window.setTimeout(() => {
      this.reconnectTimer = null;
      if (!this.intentionalClose && this.host && this.pin) {
        this.conn = { ...this.conn, state: 'connecting' };
        this.emitConn();
        this.openSocket();
      }
    }, 2200);
  }

  disconnect(clearState = true) {
    this.intentionalClose = true;
    if (this.reconnectTimer !== null) {
      window.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.ws) {
      try {
        this.ws.close();
      } catch {
        // Ignore
      }
      this.ws = null;
    }
    this.conn = {
      ...this.conn,
      state: 'disconnected',
      error: null,
    };
    this.emitConn();
    if (clearState) {
      this.remoteState = null;
      this.emitState();
    }
  }

  sendCommand(cmd: RemoteCommand) {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return false;
    try {
      this.ws.send(JSON.stringify({ type: 'command', ...cmd }));
      return true;
    } catch {
      return false;
    }
  }

  subscribeConnection(listener: (snap: PhoneConnectionSnapshot) => void): () => void {
    this.connListeners.add(listener);
    listener({ ...this.conn });
    return () => {
      this.connListeners.delete(listener);
    };
  }

  subscribeState(listener: (state: RemoteStatePayload | null) => void): () => void {
    this.stateListeners.add(listener);
    listener(this.remoteState);
    return () => {
      this.stateListeners.delete(listener);
    };
  }
}
