# GroupMind - Project Proposal

## The idea

GroupMind is a desktop app for Windows and Linux: a Viber-style group chat where everyone brings their own AI (Claude or ChatGPT). People talk to each other as usual and ask their AI when they need it, and every AI knows the whole conversation.

Today AI chats are single-player. Teams, study groups and friends copy-paste answers between each other, lose context and pay for the same work twice. GroupMind turns an AI chat into a shared room: everyone sees the same conversation, adds context and builds on the answers together.

Everyone in the chat uses their own plan (Claude Pro/Max or ChatGPT Plus/Pro), so there is no extra AI cost for the users or for us.

## Main features (first demo)

• Group chat with AI built in - the chat works like Viber: people talk to each other, and the AI answers only when asked.
• Two kinds of messages - a normal message goes only to the people (no AI call, no tokens); a message with AI answer is answered by the sender's own AI, and everyone sees both.
• Your own AI in a shared chat - each person connects their own Claude or ChatGPT plan to the chat.
• Shared memory - every message, normal or AI, becomes part of each person's AI context, so everyone's AI knows the full chat.
• Invite people - share an invite link and others join the chat live.
• Host controls - the host is equal in the chat; the only extra powers are making others admins and kicking or banning people.
• Typing indicator - everyone sees who is typing.
• Message queue - if two people send AI messages at the same time, they are queued and answered one by one, in order. Normal messages appear instantly.
• Chat history - each chat is saved and can be reopened by every member.

## Approach

The app does not call the AI APIs itself. It runs the official Claude Code and Codex command-line tools on each person's computer, logged in once with that person's own plan. Our server only keeps the chat in sync, so there are no API keys and no AI costs.

1.  Each person opens the chat; their app starts their own AI tool in the background.
2.  While someone types, the server shows a typing indicator to everyone.
3.  A normal message appears for everyone instantly; a message with AI answer enters the server's queue, so messages are handled one at a time, in order.
4.  The sender's AI is updated with what is new (Full / Summary / Skip), answers, and the answer streams live to everyone.
5.  Other people's AIs catch up on that question and answer only when those people send their next message (see Shared memory below).
6.  The server saves the chat, so new members and reopened chats get the full history.
    The AI tools are used in a plain chat mode, with file and terminal access turned off. Later, an API key option can be added for people without a Claude or ChatGPT plan.

## Shared memory

Each person's AI is updated only when that person sends a message with AI answer, so nobody uses tokens because someone else texts a lot. The update includes every new message, normal or AI.
• One call per message - the app bundles everything new since your last AI message with your prompt into a single AI call.
• Messages from others - shown to the AI as "Ivan asked: ... / Claude answered: ...", so it knows who said what, even across different AIs.
• Context update prompt - before you send an AI message, the app shows how much is new (for example, "100,000 tokens since your last update") and asks:
◦ Full - add every new message
◦ Summary - add a short summary, made by a smaller, cheaper model (default)
◦ Skip - add nothing
• Who pays - only the person who updates their AI pays for it, on their own plan; the people who sent the messages pay nothing.
• Auto-accept mode - for trusted chats the update happens automatically, up to a cap (for example 50,000 tokens); above that the app asks.
• Skipped context - a message sent after Skip is marked "sent without context", and anyone can leave out specific messages or people when updating their AI.
• No restart from zero - each person has a saved Claude Code or Codex session per chat; every message resumes it (--resume) and sends only what is new. Long sessions are compacted automatically.
• Lost session - on a new computer or after a reinstall, the app rebuilds the session once from the server: a summary of older messages plus the recent ones.
• AI limit reached - the person switches to read-only: they can still read the chat and send normal messages, but not AI messages, and the app shows when their limit resets.

## Technologies

Part
Technology
Why
Desktop app
Tauri + React + TypeScript
One codebase for Windows and Linux, small and fast
UI
Tailwind CSS + shadcn/ui
Fast to build a clean chat interface
AI connection
Claude Code CLI and Codex CLI, started by the app
Uses the user's existing plan, no API keys
Local bridge
Node.js process inside the app
Starts the CLIs and reads their streamed output
Sync server
Node.js + WebSockets (Socket.IO)
Real-time messages, typing indicator and message queue
Database
Neon (serverless PostgreSQL) + Drizzle ORM
Users, chats, members, message history
Accounts
Better Auth (runs in the sync server)
Sign-in on our own server, users stored in Neon, no platform lock-in
Chat controls
Own tables in Neon
Per-chat invite links, admins, kick and ban

## Build plan

1.  Solo chat - desktop app that starts Claude Code, sends a message and streams the answer into a chat window.
2.  Second provider - add Codex (ChatGPT) so each person can pick their own AI.
3.  Accounts and history - sign-in with Better Auth, saved chats and messages in Neon.
4.  Shared chats - Viber-style group chat with normal messages and messages with AI answer, sync server, invite links, live messages, and host controls (make admin, kick, ban).
5.  Shared memory - saved sessions, the Full / Summary / Skip update prompt, auto-accept with a cap, "sent without context" marking, leaving out messages or people and read-only mode when a limit is reached.
6.  Typing and queue - typing indicator and a server-side queue for AI messages (normal messages skip it).
7.  Demo polish - Windows and Linux builds, error handling (someone offline, AI limits reached) and a short demo script for the competition.

## Future features

    After the demo we plan to add side questions (quick questions to the AI that are not saved to the chat memory), chat branches that can later be merged back together, and message suggestions (when someone hits their AI limit, they can suggest a message and another member can run it with their own AI).
