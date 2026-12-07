# Ultron

A personal AI assistant that runs entirely on your iPhone (on-device model via WebLLM / WebGPU).

Open https://swapneel2808-bot.github.io/Ultron/ in Safari (iOS 26+), then Share → Add to Home Screen.

## Files
- `index.html`: the whole app in one file. This is what GitHub Pages serves.
- `sw.js`: lets Ultron open offline.
- `source/`: the separate source files, for editing. Not needed to run the app.

## Fixes in this version
- Long chats no longer break the brain (history is trimmed to fit).
- Lite is the default brain; Smart and Genius are marked as too big for most iPhones.
- If Safari closes the page for lack of memory, Ultron notices and suggests a smaller brain.
- Brain reloads itself if iOS drops the GPU in the background.
- "Teach me…", "play chess with me", "text me…" and stock-name mix-ups fixed.
- Code blocks keep their symbols; the Run code button works.
