# Task Progress Counter

An Obsidian plugin that shows task progress for multiple checkbox lists, with an optional desktop status-bar display.

为多个 Markdown 复选框清单显示任务进度：未完成数量、已完成数量、完成百分比和可视化进度条。

## Features

- Track multiple notes at once.
- Each tracked note shows a progress banner in both editing and reading views.
- Choose one tracked note to display in the desktop status bar.
- Auto-refresh when tracked files change, and every 60 seconds.
- Mobile-friendly: on iOS/Android the banner docks above the visible bottom bars, can be dragged by its ⠿ handle, and hides automatically while an unpinned file drawer/sidebar is open.
- Read-only: the plugin never modifies note contents.

## Installation

### BRAT (works on iOS, Android, macOS, Windows)

1. Install **BRAT** from Obsidian's community plugin browser.
2. Open **Settings → BRAT → Add Beta plugin**.
3. Enter:

   ```text
   derrickliang777-creator/obsidian-task-progress-counter
   ```

4. Add the plugin, then enable **Task Progress Counter** under **Settings → Community plugins**.

### Manual installation

Copy `main.js`, `manifest.json`, and `styles.css` into:

```text
<Vault>/.obsidian/plugins/task-progress-counter/
```

Restart Obsidian and enable the plugin in **Settings → Community plugins**.

## Usage

1. Open the plugin settings.
2. Add notes with **Add current note** or **Add by path**.
3. Open any tracked note. A progress banner appears at the top on desktop, or above the bottom bars on mobile. Drag the ⠿ handle to reposition it.
4. On desktop, choose **Status bar document** to display one note's progress in the status bar.

## Note format

The plugin expects a checkbox list and a completion heading:

```markdown
---
tags:
  - todo
---

---

- [ ] Task one
- [ ] Task two
- [x] A checked task is also counted as complete

## ✔️ 已完成

- [x] Completed task
```

Rules:

- YAML frontmatter and fenced code blocks are ignored.
- Counting starts after the first horizontal rule (`---`) in the note body.
- Tasks after the completion heading count as completed.
- Checked tasks before the completion heading also count as completed.
- The completion heading is configurable and shared by all tracked notes.

## Platforms

Obsidian plugins are cross-platform JavaScript. This plugin uses no Node.js or Electron-only APIs and declares `"isDesktopOnly": false`.

- macOS/Windows: banner at the top of the note + desktop status bar.
- iOS/Android: banner positioned above the visible bottom bars, draggable and position-persistent; desktop status-bar settings are hidden.

## License

MIT
