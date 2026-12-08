import type { RpcInput } from "@getpaseo/plugin";
import type { PluginSettings } from "@getpaseo/plugin/server";
import type { clickUpSettings, listCommentsRpc, listStatusesRpc, listTasksRpc } from "../shared/clickup";

export type SettingsStore = PluginSettings<(typeof clickUpSettings)["schema"]>;
type Config = { token: string; listId: string };

type ClickUpUser = { username?: string; email?: string; id?: number };
type ClickUpTaskRaw = {
  id: string;
  name?: string;
  text_content?: string;
  description?: string;
  markdown_description?: string;
  url?: string;
  status?: { status?: string };
  priority?: { priority?: string } | null;
  due_date?: string | null;
  date_updated?: string | null;
  assignees?: ClickUpUser[];
  list?: { name?: string };
};

async function getConfig(settings: SettingsStore): Promise<Config> {
  const state = await settings.read();
  const stored = state.status === "ready" ? state.values : { token: "", listId: "" };
  return {
    token: stored.token.trim() || process.env.CLICKUP_TOKEN?.trim() || "",
    listId: stored.listId.trim(),
  };
}

async function clickup<T>(token: string, path: string): Promise<T> {
  if (!token) {
    throw new Error("ClickUp token is not set. Add it in the plugin's settings (gear icon).");
  }

  const response = await fetch(`https://api.clickup.com/api/v2${path}`, {
    headers: {
      Authorization: token,
      Accept: "application/json",
    },
    signal: AbortSignal.timeout(30_000),
  });

  if (!response.ok) {
    const body = await response.text();
    throw new Error(`ClickUp API ${response.status}: ${body.slice(0, 500)}`);
  }

  return (await response.json()) as T;
}

const listInfoCache = new Map<string, Promise<{ name: string; spaceName: string }>>();
function getListInfo(token: string, listId: string) {
  let info = listInfoCache.get(listId);
  if (!info) {
    info = clickup<{ name?: string; space?: { name?: string } }>(token, `/list/${encodeURIComponent(listId)}`)
      .then((list) => ({ name: list.name ?? "List", spaceName: list.space?.name ?? list.name ?? "ClickUp" }))
      .catch((err) => {
        listInfoCache.delete(listId);
        throw err;
      });
    listInfoCache.set(listId, info);
  }
  return info;
}

export async function listTasks({ page }: RpcInput<typeof listTasksRpc>, settings: SettingsStore) {
  const { token, listId } = await getConfig(settings);
  if (!listId) throw new Error("No ClickUp list selected.");

  const [info, result] = await Promise.all([
    getListInfo(token, listId),
    clickup<{ tasks?: ClickUpTaskRaw[]; last_page?: boolean }>(
      token,
      `/list/${encodeURIComponent(listId)}/task?page=${page}&include_closed=false&subtasks=true&include_markdown_description=true`
    ),
  ]);
  const raw = result.tasks ?? [];

  const tasks = raw
    .map((task) => ({
      id: task.id,
      name: task.name ?? "Untitled task",
      description: task.markdown_description ?? task.description ?? task.text_content ?? "",
      url: task.url ?? "",
      status: task.status?.status ?? "Unknown",
      priority: task.priority?.priority ?? "None",
      dueDate: task.due_date ?? null,
      assignees: (task.assignees ?? []).map((user) => user.username ?? user.email ?? String(user.id ?? "Unknown")),
      listName: task.list?.name ?? info.name,
      workspaceName: info.spaceName,
      dateUpdated: task.date_updated ?? null,
    }));

  return {
    tasks,
    lastPage: result.last_page ?? raw.length < 100,
    fetchedAt: new Date().toISOString(),
  };
}

type NamedList = { id: string; name: string };

export async function listLists(settings: SettingsStore) {
  const { token } = await getConfig(settings);
  const { teams = [] } = await clickup<{ teams?: { id: string; name: string }[] }>(token, "/team");

  const perTeam = await Promise.all(
    teams.map(async (team) => {
      const { spaces = [] } = await clickup<{ spaces?: { id: string; name: string }[] }>(
        token,
        `/team/${encodeURIComponent(team.id)}/space?archived=false`
      );
      const perSpace = await Promise.all(
        spaces.map(async (space) => {
          const [folders, folderless] = await Promise.all([
            clickup<{ folders?: { name: string; lists?: NamedList[] }[] }>(
              token,
              `/space/${encodeURIComponent(space.id)}/folder?archived=false`
            ),
            clickup<{ lists?: NamedList[] }>(token, `/space/${encodeURIComponent(space.id)}/list?archived=false`),
          ]);
          const base = `${team.name} / ${space.name}`;
          return [
            ...(folderless.lists ?? []).map((list) => ({ id: list.id, name: list.name, path: base })),
            ...(folders.folders ?? []).flatMap((folder) =>
              (folder.lists ?? []).map((list) => ({ id: list.id, name: list.name, path: `${base} / ${folder.name}` }))
            ),
          ];
        })
      );
      return perSpace.flat();
    })
  );

  return { lists: perTeam.flat().sort((a, b) => a.path.localeCompare(b.path) || a.name.localeCompare(b.name)) };
}

type RawComment = {
  id: string;
  comment_text?: string;
  user?: { username?: string; email?: string };
  date?: string;
  resolved?: boolean;
};

export async function listComments({ taskId }: RpcInput<typeof listCommentsRpc>, settings: SettingsStore) {
  const { token } = await getConfig(settings);
  const seen = new Map<string, RawComment>();
  let query = "";

  // ClickUp returns 25 comments per request; page backwards using the last comment's date and id.
  for (let request = 0; request < 8; request += 1) {
    const { comments = [] } = await clickup<{ comments?: RawComment[] }>(
      token,
      `/task/${encodeURIComponent(taskId)}/comment${query}`
    );
    const before = seen.size;
    for (const comment of comments) seen.set(comment.id, comment);
    const last = comments[comments.length - 1];
    if (comments.length < 25 || seen.size === before || !last?.date) break;
    query = `?start=${encodeURIComponent(last.date)}&start_id=${encodeURIComponent(last.id)}`;
  }

  const comments = [...seen.values()]
    .sort((a, b) => Number(a.date ?? 0) - Number(b.date ?? 0))
    .map((comment) => ({
      id: comment.id,
      text: comment.comment_text ?? "",
      author: comment.user?.username ?? comment.user?.email ?? "Unknown",
      date: comment.date ?? null,
      resolved: comment.resolved ?? false,
    }));
  return { comments };
}

export async function listStatuses({ listId }: RpcInput<typeof listStatusesRpc>, settings: SettingsStore) {
  const { token } = await getConfig(settings);
  const list = await clickup<{ statuses?: { status: string; color?: string; orderindex?: number }[] }>(
    token,
    `/list/${encodeURIComponent(listId)}`
  );
  const statuses = [...(list.statuses ?? [])]
    .sort((a, b) => (a.orderindex ?? 0) - (b.orderindex ?? 0))
    .map((status) => ({ name: status.status, color: status.color ?? "" }));
  return { statuses };
}
