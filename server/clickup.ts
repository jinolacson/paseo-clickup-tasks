import type { RpcInput } from "@getpaseo/plugin";
import type { PluginSettings } from "@getpaseo/plugin/server";
import type { clickUpSettings, fetchMediaRpc, listCommentsRpc, listStatusesRpc, listTasksRpc, updateTaskStatusRpc } from "../shared/clickup";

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

async function clickup<T>(token: string, path: string, init?: { method: string; body: unknown }): Promise<T> {
  if (!token) {
    throw new Error("ClickUp token is not set. Add it in the plugin's settings (gear icon).");
  }

  const response = await fetch(`https://api.clickup.com/api/v2${path}`, {
    method: init?.method ?? "GET",
    headers: {
      Authorization: token,
      Accept: "application/json",
      ...(init ? { "Content-Type": "application/json" } : {}),
    },
    body: init ? JSON.stringify(init.body) : undefined,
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
  comment?: Record<string, unknown>[];
  user?: { username?: string; email?: string };
  date?: string;
  resolved?: boolean;
};

const MEDIA_BLOCK_TYPES = new Set(["attachment", "image", "video", "frame", "clip", "file"]);

// comment_text drops attachments (images, videos, files), so read them from the rich-text blocks.
function commentAttachments(comment: RawComment) {
  const found: { title: string; url: string; kind: string }[] = [];
  for (const block of comment.comment ?? []) {
    const type = typeof block.type === "string" ? block.type : "";
    const nested = (block.attachment ?? block.image ?? block.video ?? block.frame) as Record<string, unknown> | undefined;
    const url = [nested?.url_w_query, nested?.url, block.url].find((value) => typeof value === "string" && /^https:\/\//i.test(value)) as string | undefined;
    if (!url || (!MEDIA_BLOCK_TYPES.has(type) && !nested)) continue;
    const extension = String(nested?.extension ?? "").toLowerCase();
    const mime = String(nested?.type ?? nested?.mimetype ?? "").toLowerCase();
    const kind = type === "video" || type === "clip" || mime.includes("video") || ["mp4", "mov", "webm", "mkv"].includes(extension)
      ? "video"
      : type === "image" || mime.includes("image") || ["png", "jpg", "jpeg", "gif", "webp"].includes(extension)
        ? "image"
        : "file";
    found.push({ title: String(nested?.title ?? nested?.name ?? "").trim() || `${kind} attachment`, url, kind });
  }
  return found;
}

type Attrs = Record<string, unknown>;
type Line = { text: string; attrs: Attrs };
type CommentBody = { kind: "markdown" | "banner"; text: string; color?: string; emoji?: string }[];

const escapeMarkdown = (text: string) => text.replace(/([\\`*_[\]<>~|])/g, "\\$1");

function withLink(text: string, link: unknown) {
  if (typeof link !== "string" || !link.trim()) return text;
  const href = (/^[a-z][a-z0-9+.-]*:/i.test(link) ? link : `https://${link}`).replace(/ /g, "%20").replace(/\(/g, "%28").replace(/\)/g, "%29");
  return `[${text}](${href})`;
}

function formatRun(text: string, attrs: Attrs) {
  const [, lead = "", core = "", trail = ""] = text.match(/^(\s*)([\s\S]*?)(\s*)$/) ?? [];
  if (!core) return text;
  let out = attrs.code ? `\`${core}\`` : escapeMarkdown(core);
  if (attrs.bold) out = `**${out}**`;
  if (attrs.italic) out = `*${out}*`;
  if (attrs.strikethrough) out = `~~${out}~~`;
  return `${lead}${withLink(out, attrs.link)}${trail}`;
}

function bannerEmoji(icon: unknown) {
  try {
    const value = String((typeof icon === "string" ? JSON.parse(icon) : (icon as Attrs))?.value ?? "");
    const code = value.split("emoji::")[1] ?? "";
    if (/^[0-9a-f]{4,6}(-[0-9a-f]{4,6})*$/i.test(code)) return code.split("-").map((hex) => String.fromCodePoint(parseInt(hex, 16))).join("");
    return code;
  } catch {
    return "";
  }
}

function listPrefix(attrs: Attrs) {
  const list = typeof attrs.list === "object" && attrs.list ? (attrs.list as Attrs).list : attrs.list;
  if (list === "ordered") return "1. ";
  if (list === "checked") return "- [x] ";
  if (list === "unchecked") return "- [ ] ";
  return list ? "- " : "";
}

// ClickUp stores rich comments as text runs with attributes; a "\n" run carries its line's block style.
function commentBody(comment: RawComment): CommentBody {
  const lines: Line[] = [];
  let current = "";
  for (const block of comment.comment ?? []) {
    const text = typeof block.text === "string" ? block.text : "";
    const attrs = (block.attributes ?? {}) as Attrs;
    const type = typeof block.type === "string" ? block.type : "";
    if (type === "emoticon") current += text;
    else if (type === "tag") current += escapeMarkdown(text || `@${String((block.user as Attrs | undefined)?.username ?? "user")}`);
    else if (type) continue;
    else if (text === "\n") {
      lines.push({ text: current, attrs });
      current = "";
    } else {
      current += text.split("\n").map((part) => formatRun(part, attrs)).join("\n");
    }
  }
  if (current.trim()) lines.push({ text: current, attrs: {} });

  const body: CommentBody = [];
  let chunk: string[] = [];
  let bannerId = "";
  let bannerLines: string[] = [];
  let bannerAttrs: Attrs = {};
  let lastKind = "";

  const render = (line: Line) => {
    const header = Number(line.attrs.header ?? 0);
    if (header) return `${"#".repeat(Math.min(header, 6))} ${line.text}`;
    if (line.attrs.blockquote) return `> ${line.text}`;
    return `${listPrefix(line.attrs)}${line.text}`;
  };
  const flushChunk = () => {
    if (chunk.length) body.push({ kind: "markdown", text: chunk.join("") });
    chunk = [];
    lastKind = "";
  };
  const flushBanner = () => {
    if (!bannerLines.length) return;
    const color = String(bannerAttrs["advanced-banner-color"] ?? "blue");
    body.push({ kind: "banner", text: bannerLines.join("\n\n"), color, emoji: bannerEmoji(bannerAttrs["advanced-banner-icon"]) });
    bannerLines = [];
    bannerId = "";
  };

  for (const line of lines) {
    if (!line.text.trim()) continue;
    const id = typeof line.attrs["advanced-banner"] === "string" ? (line.attrs["advanced-banner"] as string) : "";
    if (id) {
      flushChunk();
      if (bannerId && bannerId !== id) flushBanner();
      bannerId = id;
      bannerAttrs = line.attrs;
      bannerLines.push(render(line));
      continue;
    }
    flushBanner();
    const kind = line.attrs.list ? "list" : "para";
    const separator = chunk.length ? (kind === "list" && lastKind === "list" ? "\n" : "\n\n") : "";
    chunk.push(separator + render(line));
    lastKind = kind;
  }
  flushBanner();
  flushChunk();
  return body;
}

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
      attachments: commentAttachments(comment),
      body: commentBody(comment),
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

export async function updateTaskStatus({ taskId, status }: RpcInput<typeof updateTaskStatusRpc>, settings: SettingsStore) {
  const { token } = await getConfig(settings);
  const task = await clickup<{ status?: { status?: string } }>(token, `/task/${encodeURIComponent(taskId)}`, {
    method: "PUT",
    body: { status },
  });
  return { status: task.status?.status ?? status };
}

const MAX_IMAGE_BYTES = 8 * 1024 * 1024;
const MAX_VIDEO_BYTES = 40 * 1024 * 1024;
const VIDEO_TYPES: Record<string, string> = { webm: "video/webm", mp4: "video/mp4", mov: "video/quicktime" };

function isClickUpHost(hostname: string) {
  return /(^|\.)(clickup\.com|clickup-attachments\.com)$/i.test(hostname);
}

// Fetches a ClickUp-hosted image or video on the daemon so the client can show it as a data URL.
// Attachment hosts redirect to a sign-in step unless an Authorization header is sent, so try the token in a few forms.
export async function fetchMedia({ url }: RpcInput<typeof fetchMediaRpc>, settings: SettingsStore) {
  const first = new URL(url);
  if (first.protocol !== "https:" || !isClickUpHost(first.hostname)) {
    throw new Error(`Not a ClickUp file host: ${first.hostname}`);
  }

  const { token } = await getConfig(settings);
  const attempts: (string | undefined)[] = token ? [token, `Bearer ${token}`, undefined] : [undefined];
  const trail: string[] = [];

  for (const auth of attempts) {
    const label = auth === undefined ? "no auth" : auth.startsWith("Bearer ") ? "bearer" : "token";
    let target = first;
    for (let hop = 0; hop < 5; hop += 1) {
      const response = await fetch(target, {
        headers: auth ? { Authorization: auth } : {},
        redirect: "manual",
        signal: AbortSignal.timeout(30_000),
      });
      const location = response.headers.get("location");
      if (response.status >= 300 && response.status < 400 && location) {
        const next = new URL(location, target);
        if (next.protocol !== "https:" || !isClickUpHost(next.hostname)) {
          trail.push(`${label}: redirect to ${next.hostname}`);
          break;
        }
        target = next;
        continue;
      }
      const headerType = response.headers.get("content-type")?.split(";")[0].trim() || "";
      const extension = target.pathname.split(".").pop()?.toLowerCase() ?? "";
      const type = /^(image|video)\//.test(headerType) ? headerType : (VIDEO_TYPES[extension] ?? headerType);
      if (response.ok && /^(image|video)\//.test(type)) {
        const limit = type.startsWith("video/") ? MAX_VIDEO_BYTES : MAX_IMAGE_BYTES;
        const tooBig = `File is larger than ${limit / 1024 / 1024} MB`;
        if (Number(response.headers.get("content-length") ?? 0) > limit) throw new Error(tooBig);
        const bytes = Buffer.from(await response.arrayBuffer());
        if (bytes.length > limit) throw new Error(tooBig);
        return { dataUrl: `data:${type};base64,${bytes.toString("base64")}` };
      }
      trail.push(`${label}: HTTP ${response.status} ${type || "no type"} at ${target.hostname}${target.pathname.slice(0, 40)}`);
      break;
    }
  }
  throw new Error(trail.join(" | "));
}
