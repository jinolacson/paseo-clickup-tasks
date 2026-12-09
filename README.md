# Paseo ClickUp Tasks

A Paseo plugin that shows the open tasks of one ClickUp list, with descriptions, comments, search and status/priority filters.

## Requirements

- Paseo 0.20.0 or later, with plugins enabled (`"pluginsEnabled": true` in `~/.paseo/config.json`).
- Node.js/npm on the daemon machine.
- A ClickUp personal API token (`pk_...`) with access to the list you want to view.

## Install

From GitHub:

```bash
paseo plugin add git:jinolacson/paseo-clickup-tasks
```

From a local checkout (for development):

```bash
cd /absolute/path/to/clickup-tasks
npm install
npm run typecheck
paseo plugin install /absolute/path/to/clickup-tasks
paseo plugin ls
```

If `paseo` is not on your PATH, use the CLI bundled with the app: `/Applications/Paseo.app/Contents/Resources/bin/paseo`.

After changing any plugin code, run `paseo plugin reload clickup-tasks`, then reload the Paseo window (Cmd+R). The client bundle is rebuilt only when the plugin reloads.

## Changing a task's status

Open a task and pick a status under **Change status**. The plugin updates the task in ClickUp (the only write it performs), so your token needs edit access to the list.

## First-time setup

Open **ClickUp Tasks** in the sidebar. Until a list is chosen, a setup screen appears:

1. Paste your API token and press **Connect**. Your lists load.
2. Search for and click the list you want.
3. The list's statuses (loaded from ClickUp) appear. Tap any status to hide or show its tasks.
4. Press **Save**. You are taken to the task dashboard.

Use **⚙ Change list** in the dashboard header to replace the token, pick another list or change which statuses are shown.

## Features

- Tasks load page by page (100 per page, up to 50 pages), so the first page appears right away.
- Closed tasks are excluded, and subtasks are included.
- Statuses you hide in setup are left out of the dashboard. The choice is saved per host and applies instantly, without reloading tasks. By default every status is shown.
- Search and status/priority filters run locally over the loaded tasks.
- Task details show a rendered Markdown description, assignees, due date, a link to ClickUp, and the task's comments (up to about 200, oldest first).
- Images in descriptions and comments are shown inline. Video recordings (`.webm`, `.mp4`, `.mov`) get a **Play** button and open in a built-in player, up to 40 MB.
- Comments keep their formatting: bold, italic, links, headings, lists, quotes, and ClickUp's coloured banner boxes with their emoji. Text colours are not applied. Attachments in comments appear as links, with images and videos shown inline.
- Tasks, filters, the open task and viewed comments are cached in memory, so switching to another screen and back does not reload. **↻ Refresh** reloads on demand, and the cache resets when Paseo restarts or the window reloads.

If the list has more than 5,000 open tasks, increase `maxPages` in `loadTasks` in `client/tasks.tsx`.

## Security

- The token is stored in plain text in Paseo's host-scoped plugin settings on the daemon machine. It is not encrypted. The UI never displays it after saving.
- The server reads it to call ClickUp. To show images and videos, it also downloads files from `clickup.com` and `clickup-attachments.com` hosts and sends the token to those hosts only. It refuses any other host. The plugin's own client code can also read the settings, because Paseo's settings API exposes them to the plugin's client bundle.
- As a fallback when no token is saved, the server uses the `CLICKUP_TOKEN` environment variable of the daemon process.
- Never put the token in `paseo-plugin.json`, `package.json`, or source files, and never paste it into chat or logs.
- Paseo plugins are trusted, unsandboxed code. Review this source before installing it.

## Troubleshooting

```bash
paseo plugin ls
paseo plugin logs clickup-tasks
paseo plugin reload clickup-tasks
```

- **`Plugins are globally disabled`:** add `"pluginsEnabled": true` to `~/.paseo/config.json`, then run `paseo reload`.
- **`ClickUp token is not set`:** open ⚙ and save your token.
- **401/403 from ClickUp:** the token is invalid or lacks access. The token is sent as the `Authorization` header without a `Bearer` prefix, as ClickUp personal tokens require.
- **Image or video fails to load:** the message lists what ClickUp answered. ClickUp attachment hosts may reject some tokens, and videos over 40 MB (images over 8 MB) are refused. Use the link to open the file in your browser instead.
- **UI looks outdated:** reload the plugin, then press Cmd+R in Paseo.
