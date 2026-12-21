import { readdirSync } from 'node:fs';

// Runs after every build (including a second build if Convex changes the URL).
if (readdirSync('dist', { recursive: true }).some(name => name.endsWith('.map'))) {
  throw new Error('Hay mapas de código en dist. Se detiene la publicación.');
}
