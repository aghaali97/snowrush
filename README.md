# Frostline

Ride three connected peaks solo or join a room for 2–8 players. This branch contains the standalone Frostline game.

## Run locally

Use Node.js 22.12 or newer and npm. From the repository root run

```sh
npm ci
npm run build
npm start
```

Open http://localhost:3001/ or use the host computer's LAN address on the same Wi-Fi. Set PORT to change the port. The Node server serves the game, /health and /ws. The first load generates the terrain, sky, materials and audio locally.

## Ride

Use A/D to carve and W/S to tuck or brake. Hold Space to crouch and release to jump. In the air, use A/D to spin, W/S to flip, Q/E to roll, J to grab, K to stall and U for a charged Uber. Shift boosts. P pauses. Touch controls appear automatically.

For multiplayer, create a room and share its five-character code. In Soft Bump rooms, press F or tap Push near a friend on the snow.

## Development

Run npm start and npm run dev in separate terminals for the Vite client and WebSocket server. Use npm run typecheck to check TypeScript.
