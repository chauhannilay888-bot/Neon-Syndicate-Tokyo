# Neon Syndicate: Tokyo

Open-world browser crime game. Deployable to Vercel.

## Local development
```bash
npm install
npm run dev
```

## Build
```bash
npm run build
```

## Deploy to Vercel
1. Push this folder to a Git repo (or use Vercel CLI)
2. Import the project in Vercel
3. Framework preset: Vite
4. Build command: `npm run build`
5. Output directory: `dist`

The `vercel.json` is already configured for SPA routing.

## Characters
People in the game are Microsoft Rocketbox avatars (MIT, see `public/characters/LICENSE.md`).
To rebuild them: `node tools/characters/convert.mjs <rocketbox-checkout> public/characters`, then keep `src/game/roster.json` the same as `tools/characters/roster.json`.
