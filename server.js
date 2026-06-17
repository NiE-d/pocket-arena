const express = require('express');
const http    = require('http');
const { Server } = require('socket.io');
const os      = require('os');
const QRCode  = require('qrcode');

const app    = express();
const server = http.createServer(app);
const io     = new Server(server, { cors: { origin: '*' } });

app.use(express.static('public'));
app.use(express.json());

// ─── Constants ─────────────────────────────────────────────────────────────────
const CANVAS_W   = 800;
const CANVAS_H   = 600;
const SHIP_SPEED = 3.5;
const ORB_COUNT  = 6;
const TICK_RATE  = 20;
const ORB_R      = 16;
const SHIP_R     = 24;

// Power-up config
const POWERUP_TYPES    = ['speed', 'double', 'shield'];
const POWERUP_DURATION = 8000; // ms
const POWERUP_INTERVAL = 12000; // ms between spawns

// ─── Helpers ───────────────────────────────────────────────────────────────────
function getLocalIP() {
  const nets = os.networkInterfaces();
  for (const name of Object.keys(nets))
    for (const net of nets[name])
      if (net.family === 'IPv4' && !net.internal) return net.address;
  return 'localhost';
}

function clamp(v, lo, hi) { return Math.max(lo, Math.min(hi, v)); }
function dist(a, b) { return Math.sqrt((a.x-b.x)**2 + (a.y-b.y)**2); }

function genCode() {
  return Math.random().toString(36).toUpperCase().replace(/[^A-Z0-9]/g,'').slice(0,6).padEnd(6,'X');
}

function randId() { return Math.random().toString(36).substr(2,9); }

// ─── Room Store ────────────────────────────────────────────────────────────────
// rooms[code] = { code, hostId, players, gameState, gameInterval, countdownInterval, powerupInterval, gameDuration }
const rooms = {};

function createRoom(hostId, gameDuration) {
  let code;
  do { code = genCode(); } while (rooms[code]);

  rooms[code] = {
    code,
    hostId,
    gameDuration: gameDuration || 60,
    players: {},   // socketId → { id, name, team, tiltX, tiltY, isHost }
    gameState: freshGameState(gameDuration || 60),
    gameInterval:     null,
    countdownInterval: null,
    powerupInterval:  null
  };
  return rooms[code];
}

function freshGameState(duration) {
  return {
    status:   'lobby',
    ships: {
      blue: { x: 200, y: 300, score: 0, speed: 1, doublePoints: false, shield: false },
      red:  { x: 600, y: 300, score: 0, speed: 1, doublePoints: false, shield: false }
    },
    orbs:     [],
    powerups: [],
    timeLeft: duration,
    winner:   null
  };
}

function getRoom(socketId) {
  return Object.values(rooms).find(r => r.players[socketId]) || null;
}

function getRoomByCode(code) { return rooms[code] || null; }

function getPlayerCounts(room) {
  const vals  = Object.values(room.players);
  const blue  = vals.filter(p => p.team === 'blue').length;
  const red   = vals.filter(p => p.team === 'red').length;
  return { blue, red, total: blue + red };
}

function getPlayerList(room) {
  return Object.values(room.players).map(p => ({
    id: p.id, name: p.name, team: p.team, isHost: p.isHost
  }));
}

function getAverageTilt(room, team) {
  const tp = Object.values(room.players).filter(p => p.team === team);
  if (!tp.length) return { x: 0, y: 0 };
  const sum = tp.reduce((a, p) => ({ x: a.x + (p.tiltX||0), y: a.y + (p.tiltY||0) }), { x:0, y:0 });
  return { x: sum.x / tp.length, y: sum.y / tp.length };
}

function emitToRoom(room, event, data) {
  Object.keys(room.players).forEach(sid => io.to(sid).emit(event, data));
}

// ─── Orb / Power-up Spawn ──────────────────────────────────────────────────────
function spawnOrb() {
  return { id: randId(), x: ORB_R + Math.random()*(CANVAS_W-ORB_R*2), y: ORB_R + Math.random()*(CANVAS_H-ORB_R*2), pulse: Math.random()*Math.PI*2 };
}

function spawnPowerup() {
  const type = POWERUP_TYPES[Math.floor(Math.random()*POWERUP_TYPES.length)];
  return { id: randId(), type, x: 60 + Math.random()*(CANVAS_W-120), y: 60 + Math.random()*(CANVAS_H-120) };
}

function initOrbs(room) {
  room.gameState.orbs = [];
  for (let i = 0; i < ORB_COUNT; i++) room.gameState.orbs.push(spawnOrb());
}

// ─── Game Loop ─────────────────────────────────────────────────────────────────
function startGame(room) {
  if (room.gameState.status === 'playing') return;
  stopTimers(room);

  room.gameState = freshGameState(room.gameDuration);
  room.gameState.status = 'playing';
  initOrbs(room);

  emitToRoom(room, 'game_started', {
    ships: room.gameState.ships,
    orbs:  room.gameState.orbs,
    powerups: []
  });

  // Countdown
  room.countdownInterval = setInterval(() => {
    room.gameState.timeLeft--;
    if (room.gameState.timeLeft <= 0) endGame(room);
  }, 1000);

  // Power-up spawner
  room.powerupInterval = setInterval(() => {
    if (room.gameState.status !== 'playing') return;
    if (room.gameState.powerups.length < 3) {
      const pu = spawnPowerup();
      room.gameState.powerups.push(pu);
      emitToRoom(room, 'powerup_spawned', pu);
    }
  }, POWERUP_INTERVAL);

  // Physics tick
  room.gameInterval = setInterval(() => {
    if (room.gameState.status !== 'playing') return;
    const gs = room.gameState;

    ['blue','red'].forEach(team => {
      const tilt = getAverageTilt(room, team);
      const ship = gs.ships[team];
      const spd  = SHIP_SPEED * (ship.speed || 1);

      ship.x = clamp(ship.x + tilt.x * spd, SHIP_R, CANVAS_W - SHIP_R);
      ship.y = clamp(ship.y + tilt.y * spd, SHIP_R, CANVAS_H - SHIP_R);

      // Orb collisions
      gs.orbs = gs.orbs.filter(orb => {
        if (dist(ship, orb) < SHIP_R + ORB_R) {
          const pts = ship.doublePoints ? 2 : 1;
          ship.score += pts;
          gs.orbs.push(spawnOrb());
          emitToRoom(room, 'orb_collected', { team, orbId: orb.id, score: ship.score, pts });
          return false;
        }
        return true;
      });

      // Power-up collisions
      gs.powerups = gs.powerups.filter(pu => {
        if (dist(ship, pu) < SHIP_R + 20) {
          applyPowerup(room, team, pu);
          emitToRoom(room, 'powerup_collected', { team, puId: pu.id, type: pu.type });
          return false;
        }
        return true;
      });
    });

    emitToRoom(room, 'game_tick', {
      ships:    gs.ships,
      orbs:     gs.orbs,
      powerups: gs.powerups,
      timeLeft: gs.timeLeft
    });
  }, 1000 / TICK_RATE);
}

function applyPowerup(room, team, pu) {
  const ship = room.gameState.ships[team];
  if (pu.type === 'speed') {
    ship.speed = 2.2;
    setTimeout(() => { ship.speed = 1; }, POWERUP_DURATION);
  } else if (pu.type === 'double') {
    ship.doublePoints = true;
    setTimeout(() => { ship.doublePoints = false; }, POWERUP_DURATION);
  } else if (pu.type === 'shield') {
    ship.shield = true;
    setTimeout(() => { ship.shield = false; }, POWERUP_DURATION);
  }
}

function stopTimers(room) {
  clearInterval(room.gameInterval);
  clearInterval(room.countdownInterval);
  clearInterval(room.powerupInterval);
  room.gameInterval = room.countdownInterval = room.powerupInterval = null;
}

function endGame(room) {
  stopTimers(room);
  const bs = room.gameState.ships.blue.score;
  const rs = room.gameState.ships.red.score;
  room.gameState.winner = bs > rs ? 'blue' : rs > bs ? 'red' : 'tie';
  room.gameState.status = 'ended';
  emitToRoom(room, 'game_ended', {
    winner: room.gameState.winner,
    scores: { blue: bs, red: rs }
  });
}

// ─── REST: QR Code ────────────────────────────────────────────────────────────
app.get('/qr', async (req, res) => {
  const url = `http://${getLocalIP()}:${PORT}`;
  try {
    const dataUrl = await QRCode.toDataURL(url, { width: 280, margin: 2, color: { dark: '#000', light: '#fff' } });
    res.json({ qr: dataUrl, url });
  } catch (e) {
    res.status(500).json({ error: 'QR generation failed' });
  }
});

// ─── Socket.IO ────────────────────────────────────────────────────────────────
io.on('connection', (socket) => {
  console.log(`[+] ${socket.id}`);

  socket.emit('connected', { localIP: getLocalIP(), port: PORT });

  // ── Create Room ──────────────────────────────────────────────────────────
  socket.on('create_room', ({ name, gameDuration }) => {
    name = (name || 'Host').trim().slice(0, 20);
    const room = createRoom(socket.id, gameDuration);
    room.players[socket.id] = { id: socket.id, name, team: 'blue', tiltX: 0, tiltY: 0, isHost: true };
    console.log(`[room] Created ${room.code} by ${name}`);
    socket.emit('room_created', {
      code: room.code,
      status: room.gameState.status,
      players: getPlayerList(room),
      counts: getPlayerCounts(room),
      gameDuration: room.gameDuration
    });
  });

  // ── Join Room ────────────────────────────────────────────────────────────
  socket.on('join_room', ({ code, name, team }) => {
    code = (code || '').toUpperCase().trim();
    name = (name || 'Player').trim().slice(0, 20);
    const room = getRoomByCode(code);
    if (!room) { socket.emit('join_error', { msg: 'Room not found. Check the code and try again.' }); return; }
    if (!['blue','red'].includes(team)) team = 'blue';

    room.players[socket.id] = { id: socket.id, name, team, tiltX: 0, tiltY: 0, isHost: false };
    console.log(`[room] ${name} joined ${code} as ${team}`);

    socket.emit('room_joined', {
      code,
      status: room.gameState.status,
      players: getPlayerList(room),
      counts: getPlayerCounts(room),
      ships: room.gameState.ships,
      orbs:  room.gameState.orbs,
      powerups: room.gameState.powerups,
      timeLeft: room.gameState.timeLeft,
      gameDuration: room.gameDuration
    });

    emitToRoom(room, 'player_joined', {
      name, team,
      players: getPlayerList(room),
      counts: getPlayerCounts(room)
    });
  });

  // ── Tilt ─────────────────────────────────────────────────────────────────
  socket.on('tilt', ({ x, y }) => {
    const room = getRoom(socket.id);
    if (!room || room.gameState.status !== 'playing') return;
    const p = room.players[socket.id];
    if (p) { p.tiltX = clamp(x, -1, 1); p.tiltY = clamp(y, -1, 1); }
  });

  // ── Team Chat ────────────────────────────────────────────────────────────
  socket.on('chat', ({ msg }) => {
    const room = getRoom(socket.id);
    const p = room && room.players[socket.id];
    if (!room || !p) return;
    msg = (msg || '').trim().slice(0, 200);
    if (!msg) return;
    const payload = { from: p.name, team: p.team, msg, ts: Date.now() };
    // Only broadcast to same team
    Object.entries(room.players)
      .filter(([, pl]) => pl.team === p.team)
      .forEach(([sid]) => io.to(sid).emit('chat', payload));
  });

  // ── Host: Start Game ─────────────────────────────────────────────────────
  socket.on('start_game', () => {
    const room = getRoom(socket.id);
    if (!room || room.hostId !== socket.id) return;
    if (room.gameState.status !== 'lobby') return;
    console.log(`[room] ${room.code} game started`);
    startGame(room);
  });

  // ── Host: End Game Early ─────────────────────────────────────────────────
  socket.on('end_game', () => {
    const room = getRoom(socket.id);
    if (!room || room.hostId !== socket.id) return;
    if (room.gameState.status !== 'playing') return;
    endGame(room);
  });

  // ── Host: Reset ──────────────────────────────────────────────────────────
  socket.on('reset_game', () => {
    const room = getRoom(socket.id);
    if (!room || room.hostId !== socket.id) return;
    stopTimers(room);
    room.gameState = freshGameState(room.gameDuration);
    emitToRoom(room, 'lobby_reset', {
      players: getPlayerList(room),
      counts: getPlayerCounts(room)
    });
  });

  // ── Host: Change Duration ────────────────────────────────────────────────
  socket.on('set_duration', ({ duration }) => {
    const room = getRoom(socket.id);
    if (!room || room.hostId !== socket.id || room.gameState.status === 'playing') return;
    duration = clamp(parseInt(duration) || 60, 10, 300);
    room.gameDuration = duration;
    room.gameState.timeLeft = duration;
    emitToRoom(room, 'duration_changed', { duration });
  });

  // ── Host: Kick Player ────────────────────────────────────────────────────
  socket.on('kick_player', ({ targetId }) => {
    const room = getRoom(socket.id);
    if (!room || room.hostId !== socket.id) return;
    const target = room.players[targetId];
    if (!target || targetId === socket.id) return;
    io.to(targetId).emit('kicked', { msg: 'You were removed by the host.' });
    delete room.players[targetId];
    emitToRoom(room, 'player_left', {
      name: target.name, team: target.team,
      players: getPlayerList(room),
      counts: getPlayerCounts(room)
    });
    console.log(`[room] ${room.code} kicked ${target.name}`);
  });

  // ── Disconnect ───────────────────────────────────────────────────────────
  socket.on('disconnect', () => {
    const room = getRoom(socket.id);
    if (!room) return;
    const p = room.players[socket.id];
    delete room.players[socket.id];
    console.log(`[-] ${p?.name} left ${room.code}`);

    if (Object.keys(room.players).length === 0) {
      // Last player out — clean up room
      stopTimers(room);
      delete rooms[room.code];
      console.log(`[room] ${room.code} destroyed (empty)`);
      return;
    }

    // If host left, promote oldest remaining player
    if (room.hostId === socket.id) {
      const newHostId = Object.keys(room.players)[0];
      room.hostId = newHostId;
      room.players[newHostId].isHost = true;
      io.to(newHostId).emit('promoted_to_host');
    }

    emitToRoom(room, 'player_left', {
      name: p?.name, team: p?.team,
      players: getPlayerList(room),
      counts: getPlayerCounts(room)
    });
  });
});

// ─── Start Server ──────────────────────────────────────────────────────────────
const PORT     = 3000;
const LOCAL_IP = getLocalIP();

server.listen(PORT, '0.0.0.0', () => {
  console.log('\n╔══════════════════════════════════════════╗');
  console.log('║       HUMAN SENSOR NETWORK               ║');
  console.log('╠══════════════════════════════════════════╣');
  console.log(`║  Local:   http://localhost:${PORT}           ║`);
  console.log(`║  Network: http://${LOCAL_IP}:${PORT}    ║`);
  console.log('╠══════════════════════════════════════════╣');
  console.log('║  Share Network URL or scan QR in-game    ║');
  console.log('╚══════════════════════════════════════════╝\n');
});
