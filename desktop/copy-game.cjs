// Puts the built game (games/new-game/dist, from `npm run build` there) into game/, without what only a website needs.
const fs = require('node:fs');
const path = require('node:path');

const from = path.join(__dirname, '..', 'games', 'new-game', 'dist');
const to = path.join(__dirname, 'game');
if (!fs.existsSync(path.join(from, 'index.html'))) {
  console.error('Build the game first: npm run build in games/new-game');
  process.exit(1);
}
const webOnly = new Set(['sw.js', 'offline-manifest.json']);
fs.rmSync(to, { recursive: true, force: true });
fs.cpSync(from, to, { recursive: true, filter: (src) => !webOnly.has(path.relative(from, src)) && !src.endsWith('.md') });
console.log('game/ is ready');
