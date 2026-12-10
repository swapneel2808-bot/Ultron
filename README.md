# Ultron

A personal AI assistant that runs entirely on your iPhone (on-device model via WebLLM / WebGPU).

Open https://swapneel2808-bot.github.io/Ultron/ in Safari (iOS 26+), then Share → Add to Home Screen.

## Files
- `index.html`: the whole app in one file. This is what GitHub Pages serves.
- `sw.js`: lets Ultron open offline.
- `source/`: the separate source files, for editing. Not needed to run the app.

## New in this version
- Chats: ☰ lists every chat (search, rename, delete); ✎ starts a new one. Each time Ultron opens, a fresh chat starts.
- New start screen with suggestions.
- Plus brain (Qwen2.5-1.5B): smarter than Lite, about 1.6 GB of memory.
- The brain runs in the background, so the screen stays smooth while he thinks.
- Back up and restore chats, notes, things learned, to-dos and watchlist (⚙︎).
- Siri: open `https://swapneel2808-bot.github.io/Ultron/?q=your question` and Ultron answers it.

## Siri shortcut
Shortcuts app → + → add "Ask for Input" (Text) → add "URL":
`https://swapneel2808-bot.github.io/Ultron/?q=` followed by the Provided Input → add "Open URLs".
Name it "Ask Ultron", then say "Hey Siri, Ask Ultron".
