// ─── Socket ────────────────────────────────────────────────────────────────────
const socket = io();

// ─── App State ─────────────────────────────────────────────────────────────────
let myName    = '';
let myTeam    = null;
let myId      = socket.id;
let isHost    = false;
let roomCode  = null;
let hasJoined = false;
let gameDuration = 60;

let gameData = {
  ships:    { blue:{x:200,y:300,score:0,speed:1,doublePoints:false,shield:false},
              red: {x:600,y:300,score:0,speed:1,doublePoints:false,shield:false} },
  orbs:     [],
  powerups: [],
  timeLeft: 60
};

// Active power-up timers for HUD icons
const activePowerups = { blue:{}, red:{} };

// ─── Tilt ──────────────────────────────────────────────────────────────────────
let tiltX = 0, tiltY = 0;
let orientationEventCount = 0, motionEventCount = 0;
let orientationActive = false, motionActive = false;
let sensorTimeoutId = null, sendTiltInterval = null;
let dbg = { alpha:null, gamma:null, beta:null };

// ─── Keyboard ─────────────────────────────────────────────────────────────────
const keys = {};
const TRACKED = ['ArrowUp','ArrowDown','ArrowLeft','ArrowRight','w','a','s','d','W','A','S','D'];
window.addEventListener('keydown', e => { if (TRACKED.includes(e.key)) { keys[e.key]=true; e.preventDefault(); }});
window.addEventListener('keyup',   e => { keys[e.key] = false; });

function getKeyboardTilt() {
  let kx=0, ky=0;
  if (keys.ArrowLeft ||keys.a||keys.A) kx-=1;
  if (keys.ArrowRight||keys.d||keys.D) kx+=1;
  if (keys.ArrowUp   ||keys.w||keys.W) ky-=1;
  if (keys.ArrowDown ||keys.s||keys.S) ky+=1;
  if (kx&&ky){kx*=0.707;ky*=0.707;}
  return {kx,ky};
}
function isKeyboardActive(){ const {kx,ky}=getKeyboardTilt(); return kx!==0||ky!==0; }

// ─── Virtual Joystick ──────────────────────────────────────────────────────────
const vjoy = { el:null, knob:null, active:false, radius:52, knobRadius:22, touchId:null, x:0, y:0 };

function createVirtualJoystick() {
  const el = document.createElement('div');
  el.id = 'vjoy-pad';
  el.style.cssText = `position:fixed;bottom:24px;right:24px;
    width:${vjoy.radius*2}px;height:${vjoy.radius*2}px;border-radius:50%;
    background:rgba(255,255,255,.07);border:2px solid rgba(255,255,255,.3);
    touch-action:none;user-select:none;z-index:10000;display:none;
    box-shadow:0 0 20px rgba(0,0,0,.5)`;
  const knob = document.createElement('div');
  knob.style.cssText = `position:absolute;width:${vjoy.knobRadius*2}px;height:${vjoy.knobRadius*2}px;
    border-radius:50%;background:rgba(255,255,255,.6);border:2px solid rgba(255,255,255,.95);
    top:50%;left:50%;transform:translate(-50%,-50%);pointer-events:none`;
  el.appendChild(knob);
  document.body.appendChild(el);
  vjoy.el=el; vjoy.knob=knob;

  el.addEventListener('touchstart', e=>{e.preventDefault();const t=e.changedTouches[0];vjoy.touchId=t.identifier;moveKnob(t);},{passive:false});
  el.addEventListener('touchmove',  e=>{e.preventDefault();for(const t of e.changedTouches)if(t.identifier===vjoy.touchId){moveKnob(t);break;}},{passive:false});
  const rel=e=>{for(const t of e.changedTouches)if(t.identifier===vjoy.touchId){vjoy.active=false;vjoy.touchId=null;vjoy.x=0;vjoy.y=0;knob.style.transform='translate(-50%,-50%)';break;}};
  el.addEventListener('touchend',    rel,{passive:false});
  el.addEventListener('touchcancel', rel,{passive:false});
}

function moveKnob(touch) {
  const rect=vjoy.el.getBoundingClientRect();
  const cx=rect.left+vjoy.radius, cy=rect.top+vjoy.radius;
  let dx=touch.clientX-cx, dy=touch.clientY-cy;
  const d=Math.sqrt(dx*dx+dy*dy), max=vjoy.radius-vjoy.knobRadius;
  if(d>max){dx=(dx/d)*max;dy=(dy/d)*max;}
  vjoy.active=true; vjoy.x=dx/max; vjoy.y=dy/max;
  vjoy.knob.style.transform=`translate(calc(-50% + ${dx}px),calc(-50% + ${dy}px))`;
}
function showVirtualJoystick(){ if(vjoy.el) vjoy.el.style.display='block'; }
function isJoystickActive(){ return vjoy.active&&(vjoy.x!==0||vjoy.y!==0); }

// ─── Debug Panel ──────────────────────────────────────────────────────────────
let debugPanel = null;
function createDebugPanel(){
  if(debugPanel) return;
  debugPanel=document.createElement('div');
  debugPanel.style.cssText=`position:fixed;top:10px;left:10px;background:rgba(0,0,0,.88);
    border:1px solid rgba(255,255,255,.2);border-radius:8px;padding:10px 13px;
    font-family:'Courier New',monospace;font-size:11px;line-height:1.8;color:#aef;
    z-index:10001;pointer-events:none;min-width:200px;user-select:none`;
  document.body.appendChild(debugPanel);
  refreshDebugPanel();
}
function refreshDebugPanel(){
  if(!debugPanel) return;
  const f=v=>(v===null||v===undefined||isNaN(v))?'<span style="color:#f64">null</span>':`<span style="color:#fff">${Number(v).toFixed(2)}</span>`;
  const yn=v=>v?'<span style="color:#4f8">YES</span>':'<span style="color:#f64">NO</span>';
  const src=isKeyboardActive()?'<span style="color:#ff0">KEY</span>'
    :isJoystickActive()?'<span style="color:#f80">JOY</span>'
    :orientationActive?'<span style="color:#4f8">ORIENT</span>'
    :motionActive?'<span style="color:#4af">MOTION</span>'
    :'<span style="color:#f64">NONE</span>';
  debugPanel.innerHTML=
    `<b style="color:#fff">◈ SENSOR</b><br>`+
    `alpha: ${f(dbg.alpha)}<br>gamma: ${f(dbg.gamma)}<br>beta:  ${f(dbg.beta)}<br>`+
    `tiltX: ${f(tiltX)}&nbsp;&nbsp;tiltY: ${f(tiltY)}<br>`+
    `<span style="color:#555">──────────────</span><br>`+
    `orient: #<span style="color:#fff">${orientationEventCount}</span> ${yn(orientationActive)}<br>`+
    `motion: #<span style="color:#fff">${motionEventCount}</span> ${yn(motionActive)}<br>`+
    `src: ${src}`;
}

// ─── Canvas ────────────────────────────────────────────────────────────────────
const canvas = document.getElementById('game-canvas');
const ctx    = canvas.getContext('2d');
const DW=800, DH=550;
let scale=1, offX=0, offY=0;

function resizeCanvas(){
  const hud=document.querySelector('.hud');
  const hudH=hud?hud.offsetHeight:0;
  const W=window.innerWidth, H=window.innerHeight-hudH;
  scale=Math.min(W/DW,H/DH);
  canvas.width=W; canvas.height=H;
  offX=(W-DW*scale)/2; offY=(H-DH*scale)/2;
}
window.addEventListener('resize', resizeCanvas);

// ─── DOM ──────────────────────────────────────────────────────────────────────
const screens = {
  home:  document.getElementById('screen-home'),
  lobby: document.getElementById('screen-lobby'),
  game:  document.getElementById('screen-game'),
  end:   document.getElementById('screen-end')
};
function showScreen(name){
  Object.values(screens).forEach(s=>s.classList.remove('active'));
  screens[name].classList.add('active');
  if(name==='game'){resizeCanvas();showVirtualJoystick();}
}

// ─── Stars ─────────────────────────────────────────────────────────────────────
['stars','stars2'].forEach(id=>{
  const c=document.getElementById(id); if(!c) return;
  for(let i=0;i<100;i++){
    const s=document.createElement('div'); s.className='star';
    const sz=Math.random()*2.5+0.5;
    s.style.cssText=`width:${sz}px;height:${sz}px;left:${Math.random()*100}%;top:${Math.random()*100}%;animation-duration:${2+Math.random()*4}s;animation-delay:${Math.random()*4}s`;
    c.appendChild(s);
  }
});

// ─── Home Screen ───────────────────────────────────────────────────────────────
document.getElementById('btn-create').addEventListener('click', () => {
  myName = document.getElementById('home-name').value.trim();
  if (!myName) { document.getElementById('home-name').focus(); return; }
  socket.emit('create_room', { name: myName, gameDuration: 60 });
});

document.getElementById('btn-join-code').addEventListener('click', attemptJoin);
document.getElementById('join-code').addEventListener('keydown', e => { if(e.key==='Enter') attemptJoin(); });

function attemptJoin(){
  myName = document.getElementById('home-name').value.trim();
  const code = document.getElementById('join-code').value.trim().toUpperCase();
  const errEl = document.getElementById('join-error');
  errEl.classList.add('hidden');
  if (!myName) { document.getElementById('home-name').focus(); return; }
  if (code.length !== 6) { errEl.textContent='Enter a 6-character room code'; errEl.classList.remove('hidden'); return; }
  // Store code; team pick happens in lobby
  roomCode = code;
  showScreen('lobby');
  document.getElementById('room-code-display').textContent = code;
  loadQR();
}

// ─── Lobby Screen ──────────────────────────────────────────────────────────────
[document.getElementById('btn-blue'), document.getElementById('btn-red')].forEach(btn => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.team-btn').forEach(b=>b.classList.remove('active'));
    btn.classList.add('active');
    myTeam = btn.dataset.team;
    document.getElementById('btn-confirm-team').disabled = false;
  });
});

document.getElementById('btn-confirm-team').addEventListener('click', () => {
  if (!myTeam) return;
  if (isHost) {
    // Host is already registered; just pick team
    hasJoined = true;
    showJoined();
  } else {
    socket.emit('join_room', { code: roomCode, name: myName, team: myTeam });
  }
});

document.getElementById('btn-show-qr').addEventListener('click', () => {
  document.getElementById('qr-modal').classList.remove('hidden');
});
document.getElementById('btn-close-qr').addEventListener('click', () => {
  document.getElementById('qr-modal').classList.add('hidden');
});

async function loadQR(){
  try {
    const res = await fetch('/qr');
    const data = await res.json();
    document.getElementById('qr-img').src = data.qr;
    document.getElementById('qr-url').textContent = data.url;
    document.getElementById('qr-room-code').textContent = roomCode || '——';
  } catch(e){ console.warn('QR load failed',e); }
}

// Host dashboard duration controls
document.querySelectorAll('.dur-btn').forEach(btn => {
  btn.addEventListener('click', () => {
    const delta = parseInt(btn.dataset.delta);
    gameDuration = Math.max(10, Math.min(300, gameDuration + delta));
    document.getElementById('dur-display').textContent = gameDuration + 's';
    socket.emit('set_duration', { duration: gameDuration });
  });
});

document.getElementById('btn-start').addEventListener('click', () => socket.emit('start_game'));
document.getElementById('btn-end-early').addEventListener('click', () => socket.emit('end_game'));
document.getElementById('btn-reset').addEventListener('click', () => socket.emit('reset_game'));

document.getElementById('btn-motion').addEventListener('click', async () => {
  try {
    const r = await DeviceOrientationEvent.requestPermission();
    if (r==='granted'){
      document.getElementById('btn-motion').classList.add('hidden');
      attachOrientationListener(); attachMotionListener(); startSensorWatchdog();
    } else {
      document.getElementById('btn-motion').textContent='⚠ Permission Denied — use joystick';
    }
  } catch(e){ attachOrientationListener(); attachMotionListener(); startSensorWatchdog(); }
});

function showJoined(){
  document.getElementById('team-pick-section').classList.add('hidden');
  document.getElementById('lobby-waiting').classList.remove('hidden');
  if (isHost) document.getElementById('host-controls').classList.remove('hidden');
  document.getElementById('lobby-status').textContent =
    `You're on Team ${myTeam==='blue'?'Blue 🔵':'Red 🔴'} — tilt or use joystick / WASD`;
  createDebugPanel();
  createVirtualJoystick();
  startSendingTilt();
  beginSensorSetup();
}

function renderRoster(players){
  const el = document.getElementById('player-roster');
  el.innerHTML = '';
  players.forEach(p => {
    const pill = document.createElement('div');
    pill.className = `roster-pill ${p.team}`;
    pill.innerHTML =
      `<span>${p.name}${p.isHost?' <span class="host-badge">★</span>':''}</span>`;
    if (isHost && p.id !== socket.id) {
      const kb = document.createElement('button');
      kb.className = 'kick-btn'; kb.textContent = '✕'; kb.title = `Kick ${p.name}`;
      kb.addEventListener('click', () => socket.emit('kick_player', { targetId: p.id }));
      pill.appendChild(kb);
    }
    el.appendChild(pill);
  });
}

function updateCounts(counts){
  if(!counts) return;
  document.getElementById('count-blue').textContent  = counts.blue  || 0;
  document.getElementById('count-red').textContent   = counts.red   || 0;
  document.getElementById('count-total').textContent = counts.total || 0;
}

// ─── Chat ──────────────────────────────────────────────────────────────────────
let chatOpen = false;
document.getElementById('btn-toggle-chat').addEventListener('click', () => {
  chatOpen = !chatOpen;
  document.getElementById('chat-panel').classList.toggle('hidden', !chatOpen);
  if (chatOpen) document.getElementById('chat-input').focus();
});

document.getElementById('btn-send-chat').addEventListener('click', sendChat);
document.getElementById('chat-input').addEventListener('keydown', e => { if(e.key==='Enter') sendChat(); });

function sendChat(){
  const inp = document.getElementById('chat-input');
  const msg = inp.value.trim();
  if (!msg) return;
  socket.emit('chat', { msg });
  inp.value = '';
}

function appendChatMsg(data){
  const box = document.getElementById('chat-messages');
  const row = document.createElement('div');
  row.className = 'chat-msg';
  row.innerHTML =
    `<span class="chat-author ${data.team}">${data.from}</span>`+
    `<span class="chat-text">${escapeHTML(data.msg)}</span>`;
  box.appendChild(row);
  box.scrollTop = box.scrollHeight;
  // Flash toggle button if chat is closed
  if (!chatOpen) {
    const btn = document.getElementById('btn-toggle-chat');
    btn.textContent='💬●'; setTimeout(()=>btn.textContent='💬',2000);
  }
}

function escapeHTML(s){
  return s.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
}

// ─── Power-up HUD ──────────────────────────────────────────────────────────────
const PU_ICONS = { speed:'⚡', double:'✖2', shield:'🛡' };

function showPowerupIcon(team, type){
  const container = document.getElementById(`${team}-powerups`);
  const icon = document.createElement('span');
  icon.className='pu-icon'; icon.textContent=PU_ICONS[type]||'★';
  container.appendChild(icon);
  setTimeout(()=>icon.remove(), 8000);
}

// ─── Sensor Setup ─────────────────────────────────────────────────────────────
function beginSensorSetup(){
  if(typeof DeviceOrientationEvent!=='undefined'&&typeof DeviceOrientationEvent.requestPermission==='function'){
    document.getElementById('btn-motion').classList.remove('hidden');
  } else {
    attachOrientationListener(); attachMotionListener(); startSensorWatchdog();
  }
}

function attachOrientationListener(){
  window.addEventListener('deviceorientation', handleOrientation, true);
  console.log('[sensor] deviceorientation attached');
}
function attachMotionListener(){
  window.addEventListener('devicemotion', handleMotion, true);
  console.log('[sensor] devicemotion attached');
}

function startSensorWatchdog(){
  sensorTimeoutId = setTimeout(()=>{
    if(!orientationActive&&!motionActive){
      console.warn('[sensor] No events after 3s');
      document.getElementById('lobby-status').textContent=
        '⚠ No DeviceOrientation events detected — use joystick or WASD';
      showVirtualJoystick();
      refreshDebugPanel();
    }
  }, 3000);
}

function handleOrientation(e){
  orientationEventCount++;
  const {alpha,beta,gamma}=e;
  if(orientationEventCount<=10||orientationEventCount%50===0)
    console.log(`[orient #${orientationEventCount}] a=${alpha} b=${beta} g=${gamma}`);
  if(gamma==null||isNaN(gamma)||beta==null||isNaN(beta)){ refreshDebugPanel(); return; }
  dbg.alpha=alpha; dbg.beta=beta; dbg.gamma=gamma;
  if(!orientationActive){
    orientationActive=true;
    if(sensorTimeoutId){clearTimeout(sensorTimeoutId);sensorTimeoutId=null;}
    console.log('[sensor] orientation active');
  }
  if(!isKeyboardActive()&&!isJoystickActive()){
    tiltX=Math.max(-1,Math.min(1,gamma/30));
    tiltY=Math.max(-1,Math.min(1,(beta-30)/30));
  }
  refreshDebugPanel();
}

function handleMotion(e){
  motionEventCount++;
  if(orientationActive) return;
  const acc=e.accelerationIncludingGravity;
  if(!acc) return;
  const {x:ax,y:ay}=acc;
  if(ax==null||isNaN(ax)||ay==null||isNaN(ay)) return;
  if(!motionActive){
    motionActive=true;
    if(sensorTimeoutId){clearTimeout(sensorTimeoutId);sensorTimeoutId=null;}
    console.log('[sensor] motion fallback active');
  }
  if(!isKeyboardActive()&&!isJoystickActive()){
    tiltX=Math.max(-1,Math.min(1,ax/6));
    tiltY=Math.max(-1,Math.min(1,-ay/6));
  }
  refreshDebugPanel();
}

function startSendingTilt(){
  if(sendTiltInterval) return;
  sendTiltInterval=setInterval(()=>{
    if(!hasJoined) return;
    const {kx,ky}=getKeyboardTilt();
    if(kx||ky){tiltX=kx;tiltY=ky;}
    else if(isJoystickActive()){tiltX=vjoy.x;tiltY=vjoy.y;}
    else if(!orientationActive&&!motionActive){tiltX=0;tiltY=0;}
    socket.emit('tilt',{x:tiltX,y:tiltY});
    const half=26, range=half-6-8;
    const dot=document.getElementById('tilt-dot');
    if(dot){dot.style.left=`${half+tiltX*range}px`;dot.style.top=`${half+tiltY*range}px`;}
    refreshDebugPanel();
  }, 1000/20);
}

// ─── Socket Events ────────────────────────────────────────────────────────────

socket.on('connected', (data) => {
  myId = socket.id;
});

// Host: room created
socket.on('room_created', (data) => {
  isHost = true; hasJoined = true;
  roomCode = data.code;
  gameDuration = data.gameDuration;
  document.getElementById('room-code-display').textContent = data.code;
  document.getElementById('dur-display').textContent = gameDuration + 's';
  document.getElementById('qr-room-code').textContent = data.code;
  updateCounts(data.counts);
  renderRoster(data.players);
  showScreen('lobby');
  loadQR();
  // Host needs to pick a team too
  document.getElementById('team-pick-section').classList.remove('hidden');
  document.getElementById('lobby-waiting').classList.add('hidden');
});

// Player: join error
socket.on('join_error', (data) => {
  const errEl = document.getElementById('join-error');
  errEl.textContent = data.msg;
  errEl.classList.remove('hidden');
  showScreen('home');
});

// Player: successfully joined room
socket.on('room_joined', (data) => {
  roomCode = data.code;
  gameDuration = data.gameDuration;
  hasJoined = true;
  document.getElementById('room-code-display').textContent = data.code;
  document.getElementById('dur-display').textContent = gameDuration + 's';
  updateCounts(data.counts);
  renderRoster(data.players);
  if (data.status === 'playing') {
    gameData.ships    = data.ships;
    gameData.orbs     = data.orbs;
    gameData.powerups = data.powerups || [];
    gameData.timeLeft = data.timeLeft;
    showJoined();
    showScreen('game');
    startRenderLoop();
  } else {
    showJoined();
    showScreen('lobby');
  }
});

socket.on('player_joined', (data) => {
  updateCounts(data.counts);
  renderRoster(data.players);
  document.getElementById('lobby-status').textContent =
    `${data.name} joined Team ${data.team==='blue'?'Blue 🔵':'Red 🔴'}`;
});

socket.on('player_left', (data) => {
  updateCounts(data.counts);
  if (data.players) renderRoster(data.players);
  if (data.name) document.getElementById('lobby-status').textContent = `${data.name} left`;
});

socket.on('promoted_to_host', () => {
  isHost = true;
  document.getElementById('host-controls').classList.remove('hidden');
  document.getElementById('lobby-status').textContent = '★ You are now the host';
  renderRoster([]); // Will be refreshed on next player event
});

socket.on('kicked', (data) => {
  stopRenderLoop();
  showScreen('home');
  alert(data.msg);
});

socket.on('duration_changed', (data) => {
  gameDuration = data.duration;
  document.getElementById('dur-display').textContent = gameDuration + 's';
  document.getElementById('timer').textContent = gameDuration;
});

socket.on('game_started', (data) => {
  gameData.ships    = data.ships;
  gameData.orbs     = data.orbs;
  gameData.powerups = data.powerups || [];
  document.getElementById('btn-end-early').classList.toggle('hidden', !isHost);
  showScreen('game');
  startRenderLoop();
});

socket.on('game_tick', (data) => {
  gameData.ships    = data.ships;
  gameData.orbs     = data.orbs;
  gameData.powerups = data.powerups || [];
  gameData.timeLeft = data.timeLeft;
  document.getElementById('score-blue').textContent = data.ships.blue.score;
  document.getElementById('score-red').textContent  = data.ships.red.score;
  document.getElementById('timer').textContent      = data.timeLeft;
  const t = document.getElementById('timer');
  data.timeLeft<=10 ? t.classList.add('urgent') : t.classList.remove('urgent');
});

socket.on('orb_collected', () => { /* canvas handles visuals */ });

socket.on('powerup_spawned', (pu) => {
  gameData.powerups.push(pu);
});

socket.on('powerup_collected', (data) => {
  gameData.powerups = gameData.powerups.filter(p=>p.id!==data.puId);
  showPowerupIcon(data.team, data.type);
});

socket.on('chat', (data) => { appendChatMsg(data); });

socket.on('game_ended', (data) => {
  stopRenderLoop();
  document.getElementById('end-score-blue').textContent = data.scores.blue;
  document.getElementById('end-score-red').textContent  = data.scores.red;
  const ew = document.getElementById('end-winner');
  const et = document.getElementById('end-trophy');
  if (data.winner==='blue') { et.textContent='🏆'; ew.textContent='Blue Team Wins!'; ew.className='end-winner blue'; }
  else if (data.winner==='red') { et.textContent='🏆'; ew.textContent='Red Team Wins!'; ew.className='end-winner red'; }
  else { et.textContent='🤝'; ew.textContent="It's a Tie!"; ew.className='end-winner tie'; }
  document.getElementById('end-host-controls').classList.toggle('hidden', !isHost);
  document.getElementById('end-wait-msg').classList.toggle('hidden', isHost);
  document.getElementById('btn-end-early').classList.add('hidden');
  showScreen('end');
});

socket.on('lobby_reset', (data) => {
  stopRenderLoop();
  gameData = { ships:{blue:{x:200,y:300,score:0},red:{x:600,y:300,score:0}},orbs:[],powerups:[],timeLeft:gameDuration };
  updateCounts(data.counts);
  if (data.players) renderRoster(data.players);
  document.getElementById('blue-powerups').innerHTML='';
  document.getElementById('red-powerups').innerHTML='';
  document.getElementById('chat-messages').innerHTML='';
  document.getElementById('lobby-status').textContent='Waiting for players…';
  document.getElementById('btn-end-early').classList.add('hidden');
  showScreen('lobby');
});

// ─── Canvas Rendering ──────────────────────────────────────────────────────────
let animFrame=null, orbPulse=0;
let shipTrails={blue:[],red:[]};

function startRenderLoop(){
  if(animFrame) return;
  function loop(){ drawFrame(); animFrame=requestAnimationFrame(loop); }
  animFrame=requestAnimationFrame(loop);
}
function stopRenderLoop(){
  if(animFrame){cancelAnimationFrame(animFrame);animFrame=null;}
}

function drawFrame(){
  ctx.clearRect(0,0,canvas.width,canvas.height);
  ctx.save();
  ctx.translate(offX,offY);
  ctx.scale(scale,scale);

  ctx.fillStyle='#080c14';
  ctx.fillRect(0,0,DW,DH);
  drawGrid();

  ctx.strokeStyle='rgba(255,255,255,.06)';
  ctx.lineWidth=1;
  ctx.strokeRect(0,0,DW,DH);

  orbPulse+=0.05;
  gameData.orbs.forEach(o=>drawOrb(o.x,o.y,orbPulse+o.pulse));
  (gameData.powerups||[]).forEach(pu=>drawPowerup(pu));

  updateTrails();
  drawTrail('blue');
  drawTrail('red');

  drawShip(gameData.ships.blue.x, gameData.ships.blue.y, 'blue', gameData.ships.blue);
  drawShip(gameData.ships.red.x,  gameData.ships.red.y,  'red',  gameData.ships.red);

  ctx.restore();
}

function drawGrid(){
  ctx.strokeStyle='rgba(255,255,255,.025)';
  ctx.lineWidth=1;
  for(let x=0;x<=DW;x+=50){ctx.beginPath();ctx.moveTo(x,0);ctx.lineTo(x,DH);ctx.stroke();}
  for(let y=0;y<=DH;y+=50){ctx.beginPath();ctx.moveTo(0,y);ctx.lineTo(DW,y);ctx.stroke();}
}

function drawOrb(x,y,pulse){
  const r=16, glow=Math.sin(pulse)*.4+.6;
  const g=ctx.createRadialGradient(x,y,0,x,y,r*2.5);
  g.addColorStop(0,`rgba(0,200,255,${glow*.5})`);
  g.addColorStop(1,'transparent');
  ctx.fillStyle=g;
  ctx.beginPath();ctx.arc(x,y,r*2.5,0,Math.PI*2);ctx.fill();
  ctx.beginPath();ctx.arc(x,y,r,0,Math.PI*2);ctx.fillStyle=`rgba(0,230,255,${glow})`;ctx.fill();
  ctx.beginPath();ctx.arc(x-5,y-5,r*.35,0,Math.PI*2);ctx.fillStyle=`rgba(255,255,255,${glow*.5})`;ctx.fill();
}

function drawPowerup(pu){
  const pulse=orbPulse*1.5;
  const glow=Math.sin(pulse)*.4+.6;
  const colors={speed:'255,160,0', double:'150,50,255', shield:'0,200,100'};
  const icons ={speed:'⚡', double:'✖', shield:'🛡'};
  const rgb=colors[pu.type]||'200,200,200';
  const r=18;

  ctx.save();
  ctx.shadowBlur=16; ctx.shadowColor=`rgba(${rgb},.8)`;

  // Outer ring
  ctx.strokeStyle=`rgba(${rgb},${glow})`;
  ctx.lineWidth=2;
  ctx.beginPath();ctx.arc(pu.x,pu.y,r,0,Math.PI*2);ctx.stroke();

  // Inner fill
  ctx.fillStyle=`rgba(${rgb},.2)`;
  ctx.beginPath();ctx.arc(pu.x,pu.y,r,0,Math.PI*2);ctx.fill();

  // Icon text
  ctx.shadowBlur=0;
  ctx.font=`${r}px system-ui`;
  ctx.textAlign='center';
  ctx.textBaseline='middle';
  ctx.fillStyle='#fff';
  ctx.fillText(icons[pu.type]||'★',pu.x,pu.y+1);
  ctx.restore();
}

function drawShip(x,y,team,shipData){
  const color=team==='blue'?'#3b9eff':'#ff4757';
  const glow =team==='blue'?'rgba(59,158,255,.5)':'rgba(255,71,87,.5)';
  const face =team==='blue'?0:Math.PI;

  ctx.save();
  ctx.translate(x,y);
  ctx.rotate(face);

  // Shield ring
  if(shipData&&shipData.shield){
    ctx.strokeStyle=team==='blue'?'rgba(0,200,100,.8)':'rgba(0,200,100,.8)';
    ctx.lineWidth=3;
    ctx.shadowBlur=14; ctx.shadowColor='rgba(0,200,100,.6)';
    ctx.beginPath();ctx.arc(0,0,32,0,Math.PI*2);ctx.stroke();
    ctx.shadowBlur=0;
  }

  // Engine
  const eg=ctx.createRadialGradient(-22,0,0,-22,0,14);
  eg.addColorStop(0,team==='blue'?'rgba(0,200,255,.9)':'rgba(255,150,0,.9)');
  eg.addColorStop(1,'transparent');
  ctx.fillStyle=eg;
  ctx.beginPath();ctx.arc(-22,0,14,0,Math.PI*2);ctx.fill();

  // Body
  ctx.shadowBlur=18; ctx.shadowColor=glow;
  ctx.fillStyle=color;
  ctx.beginPath();
  ctx.moveTo(28,0);ctx.lineTo(-20,-14);ctx.lineTo(-12,0);ctx.lineTo(-20,14);
  ctx.closePath();ctx.fill();

  // Speed glow on nose
  if(shipData&&shipData.speed>1){
    ctx.fillStyle='rgba(255,200,0,.5)';
    ctx.beginPath();ctx.arc(20,0,6,0,Math.PI*2);ctx.fill();
  }

  // Double-points indicator
  if(shipData&&shipData.doublePoints){
    ctx.fillStyle='rgba(180,0,255,.7)';
    ctx.beginPath();ctx.arc(-5,-8,5,0,Math.PI*2);ctx.fill();
  }

  // Cockpit
  ctx.fillStyle='rgba(255,255,255,.85)';
  ctx.beginPath();ctx.arc(10,0,6,0,Math.PI*2);ctx.fill();

  // Wing accents
  ctx.fillStyle=team==='blue'?'#00e5ff':'#ff8c00';
  ctx.beginPath();ctx.moveTo(0,0);ctx.lineTo(-14,-14);ctx.lineTo(-20,-12);ctx.lineTo(-12,0);ctx.closePath();ctx.fill();
  ctx.beginPath();ctx.moveTo(0,0);ctx.lineTo(-14,14);ctx.lineTo(-20,12);ctx.lineTo(-12,0);ctx.closePath();ctx.fill();

  ctx.restore();
}

function updateTrails(){
  ['blue','red'].forEach(team=>{
    const s=gameData.ships[team];
    shipTrails[team].push({x:s.x,y:s.y,age:0});
    shipTrails[team]=shipTrails[team].map(p=>({...p,age:p.age+1})).filter(p=>p.age<12);
  });
}
function drawTrail(team){
  const col=team==='blue'?'59,158,255':'255,71,87';
  const tr=shipTrails[team];
  for(let i=0;i<tr.length-1;i++){
    const a=1-tr[i].age/12;
    ctx.strokeStyle=`rgba(${col},${a*.35})`;
    ctx.lineWidth=a*6; ctx.lineCap='round';
    ctx.beginPath();ctx.moveTo(tr[i].x,tr[i].y);ctx.lineTo(tr[i+1].x,tr[i+1].y);ctx.stroke();
  }
}
