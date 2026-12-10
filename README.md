# Ultron

A personal AI assistant that runs entirely on your iPhone (on-device model via WebLLM / WebGPU).

Open https://swapneel2808-bot.github.io/Ultron/ in Safari (iOS 26+), then Share → Add to Home Screen.

## Files
- `index.html`: the whole app in one file. This is what GitHub Pages serves.
- `sw.js`: lets Ultron open offline.
- `source/`: the separate source files, for editing. Not needed to run the app.

## New in this version
- Sci-fi console design: a boot sequence on launch, a reactor core with live readouts (time, connection, brain, memory), angular frames, and one message bar with +, microphone and send.
- Chats: ☰ lists every chat (search, rename, delete); the pen icon starts a new one. Each launch starts a fresh chat.
- Plus brain (Qwen2.5-1.5B): smarter than Lite, about 1.6 GB of memory.
- The brain runs in the background, so the screen stays smooth while he thinks.
- Back up and restore chats, notes, things learned, to-dos and watchlist.
- Siri: open `https://swapneel2808-bot.github.io/Ultron/?q=your question` and Ultron answers it.

Fira Sans and Roboto are used under the SIL Open Font License.
