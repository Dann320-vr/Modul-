import crypto from 'node:crypto';
import os from 'node:os';

const WS_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
const MAX_FRAME_BYTES = 2 * 1024 * 1024;
const MAX_HTTP_BODY_BYTES = 2 * 1024 * 1024;

function safeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

export function getLanIpv4Addresses() {
  const ifaces = os.networkInterfaces();
  const ips = [];
  for (const name of Object.keys(ifaces)) {
    for (const info of ifaces[name] || []) {
      if (info && info.family === 'IPv4' && !info.internal) {
        ips.push(info.address);
      }
    }
  }
  return Array.from(new Set(ips));
}

export function encodeWsFrame(opcode, payloadBuf) {
  const len = payloadBuf.length;
  let header;
  if (len < 126) {
    header = Buffer.alloc(2);
    header[0] = 0x80 | (opcode & 0x0f);
    header[1] = len;
  } else if (len < 65536) {
    header = Buffer.alloc(4);
    header[0] = 0x80 | (opcode & 0x0f);
    header[1] = 126;
    header.writeUInt16BE(len, 2);
  } else {
    header = Buffer.alloc(10);
    header[0] = 0x80 | (opcode & 0x0f);
    header[1] = 127;
    header.writeBigUInt64BE(BigInt(len), 2);
  }
  return Buffer.concat([header, payloadBuf]);
}

export function sendWsJson(socket, obj) {
  if (!socket || socket.destroyed || !socket.writable) return;
  try {
    const payload = Buffer.from(JSON.stringify(obj), 'utf8');
    socket.write(encodeWsFrame(0x1, payload));
  } catch {
    // Ignore closed socket writes
  }
}

function generatePin() {
  const envPin = typeof process.env.CABDECK_REMOTE_PIN === 'string'
    ? process.env.CABDECK_REMOTE_PIN.trim()
    : '';
  if (envPin.length >= 4 && envPin.length <= 32) {
    return envPin;
  }
  return String(crypto.randomInt(100000, 1000000));
}

export function attachCabDeckRemoteBridge(server, options = {}) {
  const wsPath = options.wsPath || '/ws/remote';
  let pin = generatePin();
  const hostSecret = crypto.randomBytes(24).toString('hex');

  let hostSocket = null;
  let latestState = null;
  const androidSockets = new Set();

  function getInfo(port) {
    const lanIps = getLanIpv4Addresses();
    const resolvedPort = typeof port === 'number' ? port : options.port ?? null;
    const lanUrls = resolvedPort
      ? lanIps.map((ip) => `ws://${ip}:${resolvedPort}${wsPath}`)
      : [];
    return {
      pin,
      hostSecret,
      wsPath,
      port: resolvedPort,
      lanUrls,
      androidClients: androidSockets.size,
    };
  }

  function regeneratePin() {
    pin = String(crypto.randomInt(100000, 1000000));
    for (const sock of androidSockets) {
      try {
        sock.write(encodeWsFrame(0x8, Buffer.alloc(0)));
        sock.end();
      } catch {
        sock.destroy();
      }
    }
    androidSockets.clear();
    broadcastPresence();
    return pin;
  }

  function broadcastPresence() {
    if (hostSocket) {
      sendWsJson(hostSocket, {
        type: 'presence',
        androidClients: androidSockets.size,
        pin,
      });
    }
  }

  function broadcastState(state) {
    latestState = state;
    for (const client of androidSockets) {
      sendWsJson(client, { type: 'state', payload: state });
    }
  }

  function dispatchCommandToHost(cmd) {
    if (!hostSocket || hostSocket.destroyed) {
      return false;
    }
    sendWsJson(hostSocket, { type: 'command', payload: cmd });
    return true;
  }

  function verifyPinFromReq(req, parsedUrl) {
    const qPin = parsedUrl?.searchParams.get('pin') || '';
    const hdrPin =
      (typeof req.headers['x-cabdeck-pin'] === 'string' && req.headers['x-cabdeck-pin']) ||
      (typeof req.headers.authorization === 'string' &&
      req.headers.authorization.startsWith('Bearer ')
        ? req.headers.authorization.slice(7).trim()
        : '');
    const candidate = qPin || hdrPin;
    return safeEqual(candidate, pin);
  }

  function handleHttpRequest(req, res) {
    const parsedUrl = new URL(req.url || '/', 'http://localhost');

    if (req.method === 'GET' && parsedUrl.pathname === '/api/remote/ping') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          ok: true,
          app: 'CabDeck',
          protocol: 'cabdeck-remote-v1',
          hostReady: Boolean(hostSocket && !hostSocket.destroyed),
        })
      );
      return true;
    }

    if (req.method === 'GET' && parsedUrl.pathname === '/api/remote/state') {
      if (!verifyPinFromReq(req, parsedUrl)) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: 'Invalid pairing PIN' }));
        return true;
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, state: latestState }));
      return true;
    }

    if (req.method === 'POST' && parsedUrl.pathname === '/api/remote/command') {
      if (!verifyPinFromReq(req, parsedUrl)) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: 'Invalid pairing PIN' }));
        return true;
      }
      let bytes = 0;
      const chunks = [];
      req.on('data', (chunk) => {
        bytes += chunk.length;
        if (bytes > MAX_HTTP_BODY_BYTES) {
          req.destroy();
          return;
        }
        chunks.push(chunk);
      });
      req.on('end', () => {
        try {
          const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
          if (!body || typeof body !== 'object' || typeof body.action !== 'string') {
            res.writeHead(400, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ ok: false, error: 'Missing command action' }));
            return;
          }
          const delivered = dispatchCommandToHost(body);
          if (!delivered) {
            res.writeHead(503, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ ok: false, error: 'PC player window is not active' }));
            return;
          }
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ok: true, action: body.action }));
        } catch {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ok: false, error: 'Invalid JSON payload' }));
        }
      });
      return true;
    }

    return false;
  }

  server.on('upgrade', (req, socket) => {
    const parsedUrl = new URL(req.url || '/', 'http://localhost');
    if (parsedUrl.pathname !== wsPath) {
      return;
    }

    const secKey = req.headers['sec-websocket-key'];
    if (typeof secKey !== 'string' || !secKey) {
      socket.write('HTTP/1.1 400 Bad Request\r\n\r\n');
      socket.destroy();
      return;
    }

    const roleParam = parsedUrl.searchParams.get('role');
    const hostTokenParam = parsedUrl.searchParams.get('hostToken') || '';
    const isHost = roleParam === 'host' && safeEqual(hostTokenParam, hostSecret);
    let authed = isHost || verifyPinFromReq(req, parsedUrl);

    const accept = crypto
      .createHash('sha1')
      .update(secKey + WS_GUID)
      .digest('base64');

    socket.write(
      [
        'HTTP/1.1 101 Switching Protocols',
        'Upgrade: websocket',
        'Connection: Upgrade',
        `Sec-WebSocket-Accept: ${accept}`,
        '\r\n',
      ].join('\r\n')
    );

    if (isHost) {
      if (hostSocket && hostSocket !== socket && !hostSocket.destroyed) {
        hostSocket.destroy();
      }
      hostSocket = socket;
      broadcastPresence();
    } else if (authed) {
      androidSockets.add(socket);
      broadcastPresence();
      sendWsJson(socket, {
        type: 'welcome',
        protocol: 'cabdeck-remote-v1',
        state: latestState,
      });
    } else {
      sendWsJson(socket, { type: 'auth_required', protocol: 'cabdeck-remote-v1' });
    }

    let recvBuffer = Buffer.alloc(0);

    const cleanup = () => {
      if (hostSocket === socket) {
        hostSocket = null;
      }
      if (androidSockets.delete(socket)) {
        broadcastPresence();
      }
    };

    socket.on('close', cleanup);
    socket.on('end', cleanup);
    socket.on('error', cleanup);

    socket.on('data', (chunk) => {
      recvBuffer = Buffer.concat([recvBuffer, chunk]);
      if (recvBuffer.length > MAX_FRAME_BYTES * 2) {
        socket.destroy();
        return;
      }

      while (recvBuffer.length >= 2) {
        const b0 = recvBuffer[0];
        const b1 = recvBuffer[1];
        const opcode = b0 & 0x0f;
        const masked = (b1 & 0x80) !== 0;
        let payloadLen = b1 & 0x7f;
        let offset = 2;

        if (payloadLen === 126) {
          if (recvBuffer.length < 4) break;
          payloadLen = recvBuffer.readUInt16BE(2);
          offset = 4;
        } else if (payloadLen === 127) {
          if (recvBuffer.length < 10) break;
          const bigLen = recvBuffer.readBigUInt64BE(2);
          if (bigLen > BigInt(MAX_FRAME_BYTES)) {
            socket.destroy();
            return;
          }
          payloadLen = Number(bigLen);
          offset = 10;
        }

        if (payloadLen > MAX_FRAME_BYTES) {
          socket.destroy();
          return;
        }

        const maskLen = masked ? 4 : 0;
        if (recvBuffer.length < offset + maskLen + payloadLen) break;

        let payload = recvBuffer.subarray(offset + maskLen, offset + maskLen + payloadLen);
        if (masked) {
          const mask = recvBuffer.subarray(offset, offset + 4);
          const unmasked = Buffer.alloc(payloadLen);
          for (let i = 0; i < payloadLen; i++) {
            unmasked[i] = payload[i] ^ mask[i % 4];
          }
          payload = unmasked;
        }
        recvBuffer = recvBuffer.subarray(offset + maskLen + payloadLen);

        if (opcode === 0x8) {
          // Close
          cleanup();
          try {
            socket.write(encodeWsFrame(0x8, Buffer.alloc(0)));
          } catch {
            // Ignore
          }
          socket.end();
          return;
        }
        if (opcode === 0x9) {
          // Ping -> Pong
          try {
            socket.write(encodeWsFrame(0xA, payload));
          } catch {
            // Ignore
          }
          continue;
        }
        if (opcode === 0xA || opcode === 0x0) {
          continue;
        }
        if (opcode !== 0x1) {
          continue;
        }

        let msg;
        try {
          msg = JSON.parse(payload.toString('utf8'));
        } catch {
          continue;
        }
        if (!msg || typeof msg !== 'object') continue;

        if (isHost) {
          if (msg.type === 'state' && msg.payload) {
            broadcastState(msg.payload);
          } else if (msg.type === 'regeneratePin') {
            regeneratePin();
          }
          continue;
        }

        // Android client flow
        if (!authed) {
          if (msg.type === 'auth' && safeEqual(String(msg.pin || ''), pin)) {
            authed = true;
            androidSockets.add(socket);
            broadcastPresence();
            sendWsJson(socket, {
              type: 'welcome',
              protocol: 'cabdeck-remote-v1',
              state: latestState,
            });
          } else {
            sendWsJson(socket, { type: 'error', error: 'Invalid pairing PIN' });
            try {
              socket.write(encodeWsFrame(0x8, Buffer.alloc(0)));
            } catch {
              // Ignore
            }
            socket.end();
            return;
          }
          continue;
        }

        if (msg.type === 'command') {
          const cmd = msg.payload && typeof msg.payload === 'object' ? msg.payload : msg;
          dispatchCommandToHost(cmd);
        } else if (typeof msg.action === 'string') {
          dispatchCommandToHost(msg);
        }
      }
    });
  });

  return {
    getInfo,
    regeneratePin,
    handleHttpRequest,
    broadcastState,
  };
}
