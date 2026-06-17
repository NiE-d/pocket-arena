# Human Sensor Network 🛸

A multiplayer browser game where players tilt their phones to control a shared spaceship. The tilt inputs from all teammates are averaged in real-time — so everyone must cooperate to fly.

---

## How It Works

- Players on the same Wi-Fi open the game URL on their phones
- Each player picks a name and joins **Team Blue** or **Team Red**
- Once the host launches the mission, each team's phone tilts are averaged to steer their ship
- Ships collect glowing energy orbs to score points
- After 60 seconds, the team with the most orbs wins

---

## Installation

**Prerequisites:** Node.js 16+ installed

```bash
# 1. Clone or download the project
cd human-sensor-network

# 2. Install dependencies
npm install

# 3. Start the server
npm start
```

The terminal will print something like:

```
╔══════════════════════════════════════════╗
║       HUMAN SENSOR NETWORK               ║
╠══════════════════════════════════════════╣
║  Local:   http://localhost:3000           ║
║  Network: http://192.168.1.42:3000        ║
╚══════════════════════════════════════════╝
```

---

## Joining from Other Devices

All players must be on the **same Wi-Fi network** as the computer running the server.

1. Look for the **Network URL** printed in your terminal (e.g. `http://192.168.1.42:3000`)
2. Type that URL into the browser on each phone
3. On **Android**: use Chrome
4. On **iOS**: use Safari — tap **Enable Motion Sensor** after joining

> **Can't find your IP?**
> - **Mac/Linux:** run `ifconfig | grep "inet "` in a terminal
> - **Windows:** run `ipconfig` in Command Prompt, look for IPv4 Address

---

## How to Play

| Action | How |
|---|---|
| Move your ship | Tilt your phone — left/right/forward/back |
| Score points | Your ship touches a glowing blue orb |
| Win | Have the most orbs when 60 seconds run out |

**Teamwork tip:** If half your team tilts left and the other half tilts right, the ship won't move. Communicate!

---

## Tech Stack

- **Node.js** + **Express** — HTTP server
- **Socket.IO** — real-time communication at 20 updates/second
- **HTML5 Canvas** — game rendering
- **DeviceOrientation API** — phone tilt detection
- No databases, no authentication, no build tools

---

## File Structure

```
human-sensor-network/
├── server.js         — game server, physics, Socket.IO events
├── package.json
└── public/
    ├── index.html    — single-page app (lobby + game + results)
    ├── style.css     — dark sci-fi theme
    └── client.js     — tilt input, canvas rendering, socket events
```

---

## Troubleshooting

**Motion sensor not working on iOS?**
Tap the "Enable Motion Sensor" button after joining. Safari requires an explicit permission prompt for DeviceOrientation.

**Ship not responding?**
Make sure you've joined the game and the host has started the mission. Your team's tilt is only applied during gameplay.

**Can't connect from another device?**
Double-check that the device is on the same Wi-Fi and you're using the Network URL (not localhost).
