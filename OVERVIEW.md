ClickUp Tasks adds a sidebar screen to Paseo that shows the open tasks of one ClickUp list, with each task's description and comments. It is an independent plugin and is not affiliated with ClickUp.

## How it works

The plugin's server side calls the ClickUp API v2 with your personal API token. The client side shows the results as a dashboard of task cards and a detail view. Loaded tasks and comments are cached in memory, so moving between Paseo screens does not reload them. Use Refresh to fetch the list again.

## Setup

1. Open ClickUp Tasks in the sidebar.
2. Paste your ClickUp personal API token (ClickUp avatar, Settings, Apps) and select Connect.
3. Choose a list from the workspaces you can access.
4. Choose which statuses to show. The status names come from the selected list.
5. Select Save. The dashboard opens.

Change the list or statuses at any time with the settings button on the dashboard. Requires Paseo 0.20.0 or later.

## Capabilities and limitations

- The only change the plugin makes in ClickUp is a task's status, when you pick a new one in the task detail. It never creates or deletes tasks or comments and never edits anything else.
- Shows open tasks only, including subtasks, from a single list.
- Task detail shows description, status, priority, due date, assignees and comments. Comments keep their formatting, and images and videos in descriptions and comments can be viewed in the plugin (videos up to 40 MB).
- Loading stops after 50 pages of 100 tasks.
- The dashboard status filter only hides tasks in the plugin; it does not change anything in ClickUp.

## Data and credentials

- Network requests go only to `api.clickup.com` and, for images and videos, ClickUp-owned hosts (`clickup.com` and `clickup-attachments.com`). The token is sent to those hosts only.
- The token is stored unencrypted in Paseo's plugin settings on the daemon host, under `~/.paseo/plugin-settings/clickup-tasks`. Anyone with access to that folder can read it, and the plugin's client code can read it too. Use a token you can revoke.
- As a fallback, the server reads the `CLICKUP_TOKEN` environment variable when no token is saved.
- Task and comment content is shown in the Paseo interface only. The plugin does not send it to agent providers or any other service.
