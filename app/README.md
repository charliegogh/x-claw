# lobsterai-web

Standalone web frontend migrated from the LobsterAI desktop shell. It talks to **OpenClaw Gateway** over **WebSocket + JSON-RPC** (see `src/renderer/services/gateway/`).

## Requirements

- Node.js 20+

## Scripts

| Command | Description |
|--------|-------------|
| `npm run dev` | Vite dev server (port **5175**) |
| `npm run build` | Typecheck + production bundle to `dist/` |
| `npm run preview` | Preview the production build |
| `npm run test` | Vitest (shared + scheduledTask unit tests) |
| `npm run lint` | ESLint on `src/` |

## Project layout

- `src/renderer/` — React app (aliases: `@/…`)
- `src/shared/` — Shared providers/platform (aliases: `@shared/…`)
- `src/common/` — Small shared utilities (e.g. cowork error classification)
- `src/scheduledTask/` — Only the **renderer-safe** subset: `types.ts`, `constants.ts`, `reminderText.ts` (main-process cron/SQLite code from the monorepo is not shipped here)

## Gateway

Configure **WebSocket URL** and optional **token** in **Settings → 网关 / Gateway**. Values are stored in `localStorage` and the client reconnects automatically.

Default URL: `ws://127.0.0.1:18789`

## Installing dependencies

From this directory:

```bash
npm install
```

If `npm install` fails on Windows (e.g. `EPERM` / `ENOTEMPTY` while another process uses `node_modules`), close other terminals/IDE locks, delete `node_modules`, and run `npm install` again.

**Optional (development only):** to reuse the parent app’s dependencies and avoid a full install, you can create a directory junction (Administrator may be required):

```bat
cd lobsterai-web
rmdir /s /q node_modules
mklink /J node_modules ..\LobsterAI\node_modules
```

For a portable checkout, prefer a normal `npm install` and commit a `package-lock.json` once generated.

## Migrating from the monorepo

Refresh sources by copying from `LobsterAI`:

- `src/renderer/`
- `src/shared/`
- `src/scheduledTask/types.ts`, `constants.ts`, `reminderText.ts` only
- `src/common/coworkErrorClassify.ts`

Then run `npm install` and `npm run build`.

## Note on `package.json` `"type": "module"`

Tailwind and PostCSS configs use **`.cjs`** filenames (`tailwind.config.cjs`, `postcss.config.cjs`) so `require()` works alongside ESM Vite config.
