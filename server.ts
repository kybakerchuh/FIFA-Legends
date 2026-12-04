import http from 'http';
import fs from 'fs';
import path from 'path';
import express from 'express';
import { WebSocketServer, WebSocket } from 'ws';

interface GateAckPayload {
  type: 'gate_ack';
  roundId: number;
  role: 'host' | 'guest';
  done: boolean;
  correct: boolean;
  accepted: boolean;
}

interface RelayRoom {
  host: Set<WebSocket>;
  guest: Set<WebSocket>;
  lastActive: number;
  gateStateJson: string | null;
  gateAcks: Map<string, GateAckPayload>;
}

const ROOM_CODE_RE = /^[A-Z0-9]{6}$/;
const PORT = Number(process.env.PORT || 3000);
const isProd =
  process.env.NODE_ENV === 'production' ||
  process.env.npm_lifecycle_event === 'start';

async function startServer() {
  const app = express();
  app.set('trust proxy', true);

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, wsPath: '/ws-h2h' });
  });

  if (isProd) {
    const distDir = path.resolve(process.cwd(), 'dist');
    if (fs.existsSync(distDir)) {
      app.use(express.static(distDir));
      app.get('*', (_req, res) => {
        res.sendFile(path.join(distDir, 'index.html'));
      });
    }
  } else {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  const server = http.createServer(app);
  const wss = new WebSocketServer({
    noServer: true,
    maxPayload: 64 * 1024,
    perMessageDeflate: false,
  });
  const rooms = new Map<string, RelayRoom>();

  const broadcastPeerStatus = (room: RelayRoom) => {
    const peerOnline = room.host.size > 0 && room.guest.size > 0;
    const msg = JSON.stringify({ type: '_relay_peer', peerOnline });
    for (const sock of room.host) {
      if (sock.readyState === WebSocket.OPEN) sock.send(msg);
    }
    for (const sock of room.guest) {
      if (sock.readyState === WebSocket.OPEN) sock.send(msg);
    }
  };

  const replayRoomGateState = (room: RelayRoom, target: WebSocket, role: 'host' | 'guest') => {
    if (target.readyState !== WebSocket.OPEN) return;
    if (role === 'guest' && room.gateStateJson) {
      target.send(room.gateStateJson);
    }
    for (const ack of room.gateAcks.values()) {
      target.send(JSON.stringify(ack));
    }
  };

  // Prune stale relay rooms every 5 minutes
  setInterval(() => {
    const cutoff = Date.now() - 30 * 60 * 1000;
    for (const [code, room] of rooms.entries()) {
      if (room.host.size === 0 && room.guest.size === 0 && room.lastActive < cutoff) {
        rooms.delete(code);
      }
    }
  }, 5 * 60 * 1000).unref();

  wss.on('connection', (ws, req) => {
    const reqUrl = new URL(req.url || '/', 'http://localhost');
    const code = (reqUrl.searchParams.get('room') || '').toUpperCase().trim();
    const role = reqUrl.searchParams.get('role');

    if (!ROOM_CODE_RE.test(code) || (role !== 'host' && role !== 'guest')) {
      ws.close(4004, 'Invalid room or role');
      return;
    }

    let room = rooms.get(code);
    if (!room) {
      room = {
        host: new Set(),
        guest: new Set(),
        lastActive: Date.now(),
        gateStateJson: null,
        gateAcks: new Map(),
      };
      rooms.set(code, room);
    }
    room.lastActive = Date.now();

    const ownSet = role === 'host' ? room.host : room.guest;
    const peerSet = role === 'host' ? room.guest : room.host;

    // Close older dead connections from same peer role if any
    for (const existing of ownSet) {
      if (existing !== ws && existing.readyState === WebSocket.OPEN) {
        try {
          existing.close(4001, 'Replaced by newer socket');
        } catch {
          // ignore
        }
      }
    }
    ownSet.clear();
    ownSet.add(ws);

    broadcastPeerStatus(room);
    replayRoomGateState(room, ws, role);

    ws.on('message', (raw, isBinary) => {
      if (isBinary) return;
      const text = raw.toString();
      if (!text) return;
      room!.lastActive = Date.now();

      if (text.startsWith('{"type":"_ping"')) {
        if (ws.readyState === WebSocket.OPEN) {
          ws.send(text.replace('"_ping"', '"_pong"'));
        }
        return;
      }

      let outbound = text;
      if (text.includes('"gate_ack"') || text.includes('"gate_state"')) {
        try {
          const parsed = JSON.parse(text) as
            | GateAckPayload
            | { type: 'gate_state'; gate?: { roundId?: number } };
          if (parsed && parsed.type === 'gate_ack' && typeof parsed.roundId === 'number') {
            const ackRole = parsed.role === 'host' || parsed.role === 'guest' ? parsed.role : role;
            const key = `${parsed.roundId}_${ackRole}`;
            const prev = room!.gateAcks.get(key);
            const merged: GateAckPayload = {
              type: 'gate_ack',
              roundId: parsed.roundId,
              role: ackRole,
              done: Boolean(prev?.done || parsed.done),
              correct: Boolean(prev?.correct || parsed.correct),
              accepted: Boolean(prev?.accepted || parsed.accepted),
            };
            room!.gateAcks.set(key, merged);
            if (room!.gateAcks.size > 40) {
              const firstKey = room!.gateAcks.keys().next().value;
              if (firstKey) room!.gateAcks.delete(firstKey);
            }
            outbound = JSON.stringify(merged);
          } else if (parsed && parsed.type === 'gate_state' && role === 'host') {
            room!.gateStateJson = text;
          }
        } catch {
          // forward raw text if JSON parse fails
        }
      }

      for (const peer of peerSet) {
        if (peer.readyState === WebSocket.OPEN) {
          peer.send(outbound);
        }
      }
    });

    const handleDisconnect = () => {
      ownSet.delete(ws);
      room!.lastActive = Date.now();
      broadcastPeerStatus(room!);
      if (room!.host.size === 0 && room!.guest.size === 0) {
        setTimeout(() => {
          const cur = rooms.get(code);
          if (cur && cur.host.size === 0 && cur.guest.size === 0) {
            rooms.delete(code);
          }
        }, 60_000).unref();
      }
    };

    ws.on('close', handleDisconnect);
    ws.on('error', handleDisconnect);
  });

  server.on('upgrade', (request, socket, head) => {
    try {
      const reqUrl = new URL(request.url || '/', 'http://localhost');
      if (reqUrl.pathname === '/ws-h2h') {
        if ('setNoDelay' in socket && typeof socket.setNoDelay === 'function') {
          socket.setNoDelay(true);
        }
        wss.handleUpgrade(request, socket, head, (ws) => {
          wss.emit('connection', ws, request);
        });
        return;
      }
    } catch {
      // ignore malformed URL
    }
    socket.destroy();
  });

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`Server running on http://0.0.0.0:${PORT}`);
  });
}

void startServer();
