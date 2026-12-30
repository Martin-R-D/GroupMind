# GroupMind

A desktop group chat where everyone brings their own AI. For now it is a solo chat with your own Claude or ChatGPT plan.

- `app/` - desktop app (Tauri, React)
- `bridge/` - Node.js process that runs Claude Code and Codex, see [docs](docs/cli-provider-abstraction.md)
- `server/` - accounts and saved chats, see [docs](docs/accounts-history.md) and the [database model](docs/database-model.md)

## Run it

Needs Node.js 22.18+, [Rust and the Tauri prerequisites](https://tauri.app/start/prerequisites/), Claude Code or Codex, installed and logged in, and a free [Neon](https://neon.com) database.

Start the server:

```
cd server
npm install
cp .env.example .env
```

Fill in `server/.env`, then:

```
npm run dev
```

Start the app in another terminal:

```
cd bridge
npm install
cd ../app
npm install
npm run dev
```

Run `npm test` in `server/`, `bridge/` and `app/` for the tests.
