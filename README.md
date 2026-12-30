# GroupMind

A desktop group chat where everyone brings their own AI. For now it is a solo chat with your own Claude or ChatGPT plan.

- `app/` - desktop app (Tauri, React)
- `bridge/` - Node.js process that runs Claude Code and Codex, see [docs](docs/cli-provider-abstraction.md)

## Run it

Needs Node.js 22.18+, [Rust and the Tauri prerequisites](https://tauri.app/start/prerequisites/), and Claude Code or Codex, installed and logged in.

```
cd bridge
npm install
cd ../app
npm install
npm run dev
```

Run `npm test` in `bridge/` and in `app/` for the tests.
