import { useRpc, useSettings, type PluginScreenProps } from "@getpaseo/plugin/client";
import { ExternalLink, HtmlFrame, Markdown } from "@getpaseo/plugin/client/ui";
import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { Pressable, ScrollView, Text, TextInput, View } from "react-native";
import {
  clickUpSettings, fetchMediaRpc, listCommentsRpc, listListsRpc, listStatusesRpc, listTasksRpc, updateTaskStatusRpc,
  type ClickUpComment, type ClickUpList, type ClickUpStatus, type ClickUpTask,
} from "../shared/clickup";

const STATUS_PALETTE = ["#6366f1", "#0ea5e9", "#14b8a6", "#22c55e", "#eab308", "#f97316", "#ec4899", "#a855f7"];
const PRIORITY_COLORS: Record<string, string> = {
  urgent: "#ef4444",
  high: "#f97316",
  normal: "#3b82f6",
  low: "#94a3b8",
};

function statusColor(status: string) {
  let hash = 0;
  for (const char of status) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  return STATUS_PALETTE[hash % STATUS_PALETTE.length];
}

function priorityColor(priority: string) {
  return PRIORITY_COLORS[priority.toLowerCase()] ?? "#94a3b8";
}

function plainText(markdown: string) {
  return markdown
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/[`*_>#~-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

type DescriptionImage = { alt: string; url: string };

// Paseo's Markdown component does not load images, so they are pulled out, fetched by the daemon and shown in an HtmlFrame.
function extractImages(markdown: string) {
  const images: DescriptionImage[] = [];
  const text = markdown.replace(/!\[([^\]]*)\]\(\s*<?([^\s)>]+)>?(?:\s+"[^"]*")?\s*\)/g, (match, alt: string, url: string) => {
    if (!/^https:\/\//i.test(url)) return match;
    images.push({ alt, url });
    return "";
  });
  return { text, images };
}

function escapeHtml(value: string) {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

type LoadedImage = { alt: string; dataUrl?: string; error?: string };
const imageCache = new Map<string, string>();

function DescriptionImages({ images }: { images: DescriptionImage[] }) {
  const fetchMedia = useRpc(fetchMediaRpc);
  const [loaded, setLoaded] = useState<LoadedImage[] | null>(null);
  const imagesKey = images.map((image) => image.url).join("\n");

  useEffect(() => {
    let cancelled = false;
    setLoaded(null);
    Promise.all(
      images.map(async (image): Promise<LoadedImage> => {
        const cached = imageCache.get(image.url);
        if (cached) return { alt: image.alt, dataUrl: cached };
        try {
          const { dataUrl } = await fetchMedia({ url: image.url });
          imageCache.set(image.url, dataUrl);
          return { alt: image.alt, dataUrl };
        } catch (err) {
          return { alt: image.alt, error: err instanceof Error ? err.message : "Unable to load image." };
        }
      })
    ).then((result) => !cancelled && setLoaded(result));
    return () => {
      cancelled = true;
    };
  }, [imagesKey]);

  const html = useMemo(() => {
    const tags = (loaded ?? [])
      .map((image) =>
        image.dataUrl
          ? `<img src="${image.dataUrl}" alt="${escapeHtml(image.alt || "image")}">`
          : `<div class="err">Image failed to load${image.alt ? `: ${escapeHtml(image.alt)}` : ""} (${escapeHtml(image.error ?? "")})</div>`
      )
      .join("");
    const style =
      "body{margin:0;display:flex;flex-direction:column;gap:12px;font:13px system-ui,sans-serif;color:#94a3b8}" +
      "img{max-width:100%;height:auto;border-radius:8px;align-self:flex-start}" +
      ".err{padding:10px 12px;border:1px dashed #94a3b8;border-radius:8px}";
    return `<style>${style}</style>${tags}`;
  }, [loaded]);

  if (!loaded) return <Text style={{ opacity: 0.6 }}>Loading images…</Text>;
  return <HtmlFrame html={html} autoHeight={{ min: 40, max: 4000 }} />;
}

type VideoLink = { title: string; url: string };

const VIDEO_URL = /https:\/\/[^\s)<>\]?]*\.(?:webm|mp4|mov)(?:\?[^\s)<>\]]*)?/gi;

function videoTitle(url: string) {
  try {
    const parsed = new URL(url);
    return decodeURIComponent(parsed.searchParams.get("filename") || parsed.pathname.split("/").pop() || "recording");
  } catch {
    return "recording";
  }
}

// Video links (bare, <autolinks> or [text](url)) become one short labelled link, and each video also gets a player below the text.
function extractVideos(markdown: string) {
  const videos: VideoLink[] = [];
  const label = (url: string) => {
    if (!videos.some((video) => video.url === url)) videos.push({ title: videoTitle(url), url });
    return `[▶ ${videoTitle(url)}](${url})`;
  };
  const urlPattern = VIDEO_URL.source;
  const linked = new RegExp(`\\[[^\\]]*\\]\\((${urlPattern})\\)`, "gi");
  const bare = new RegExp(`<?(${urlPattern})>?`, "gi");
  const withoutLinks = markdown.replace(linked, (_match, url: string) => label(url));
  const text = withoutLinks.replace(bare, (match, url: string, offset: number) =>
    withoutLinks.slice(Math.max(0, offset - 2), offset) === "](" ? match : label(url)
  );
  return { text, videos };
}

function VideoPlayers({ videos }: { videos: VideoLink[] }) {
  const fetchMedia = useRpc(fetchMediaRpc);
  const [state, setState] = useState<Record<string, { status: "loading" | "ready" | "error"; dataUrl?: string; error?: string }>>({});

  const play = (video: VideoLink) => {
    setState((current) => ({ ...current, [video.url]: { status: "loading" } }));
    fetchMedia({ url: video.url })
      .then(({ dataUrl }) => setState((current) => ({ ...current, [video.url]: { status: "ready", dataUrl } })))
      .catch((err) =>
        setState((current) => ({
          ...current,
          [video.url]: { status: "error", error: err instanceof Error ? err.message : "Unable to load video." },
        }))
      );
  };

  return (
    <View style={{ gap: 10 }}>
      {videos.map((video) => {
        const item = state[video.url];
        return (
          <View key={video.url} style={{ gap: 6 }}>
            {item?.status === "ready" ? (
              <HtmlFrame
                html={`<style>body{margin:0}video{width:100%;max-height:480px;border-radius:8px;background:#000}</style><video controls autoplay src="${item.dataUrl}"></video>`}
                autoHeight={{ min: 120, max: 520 }}
              />
            ) : (
              <Pressable
                onPress={() => item?.status !== "loading" && play(video)}
                style={{ alignSelf: "flex-start", paddingHorizontal: 12, paddingVertical: 8, borderRadius: 999, borderWidth: 1, borderColor: "#94a3b8" }}
              >
                <Text style={{ color: "#94a3b8", fontSize: 12, fontWeight: "600" }}>
                  {item?.status === "loading" ? "Loading video…" : `▶ Play ${video.title}`}
                </Text>
              </Pressable>
            )}
            {item?.status === "error" ? <Text style={{ color: "#ef4444", fontSize: 12 }}>{item.error}</Text> : null}
          </View>
        );
      })}
    </View>
  );
}

function DescriptionBody({ description }: { description: string }) {
  const { text, images, videos } = useMemo(() => {
    const withoutImages = extractImages(description);
    const withVideos = extractVideos(withoutImages.text);
    return { text: withVideos.text, images: withoutImages.images, videos: withVideos.videos };
  }, [description]);
  return (
    <View style={{ gap: 12 }}>
      {text.trim() ? <Markdown>{text}</Markdown> : null}
      {images.length > 0 ? <DescriptionImages images={images} /> : null}
      {videos.length > 0 ? <VideoPlayers videos={videos} /> : null}
    </View>
  );
}

function formatDue(dueDate: string | null) {
  if (!dueDate) return null;
  return new Date(Number(dueDate)).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
}

function Badge({ label, color, dot }: { label: string; color: string; dot?: boolean }) {
  return (
    <View
      style={{
        flexDirection: "row", alignItems: "center", gap: 5, alignSelf: "flex-start", flexShrink: 0,
        paddingHorizontal: 10, paddingVertical: 4, borderRadius: 999, backgroundColor: `${color}26`,
      }}
    >
      {dot ? <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: color }} /> : null}
      <Text style={{ color, fontSize: 11, fontWeight: "600" }}>{label}</Text>
    </View>
  );
}

function formatDateTime(date: string | null) {
  if (!date) return "";
  return new Date(Number(date)).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
}

const BANNER_COLORS: Record<string, string> = {
  green: "#22c55e", blue: "#3b82f6", red: "#ef4444", yellow: "#eab308", orange: "#f97316",
  purple: "#a855f7", pink: "#ec4899", gray: "#94a3b8", grey: "#94a3b8",
};

function CommentBody({ body }: { body: ClickUpComment["body"] }) {
  return (
    <View style={{ gap: 8 }}>
      {body.map((part, index) => {
        if (part.kind === "markdown") return <Markdown key={index}>{part.text}</Markdown>;
        const color = BANNER_COLORS[part.color ?? ""] ?? BANNER_COLORS.blue;
        return (
          <View
            key={index}
            style={{ flexDirection: "row", alignItems: "flex-start", gap: 10, padding: 12, borderRadius: 10, backgroundColor: `${color}26` }}
          >
            {part.emoji ? <Text style={{ fontSize: 18 }}>{part.emoji}</Text> : null}
            <View style={{ flex: 1 }}>
              <Markdown>{part.text}</Markdown>
            </View>
          </View>
        );
      })}
    </View>
  );
}

function Comments({ taskId, theme }: { taskId: string; theme: PluginScreenProps["theme"] }) {
  const colors = theme.colors;
  const fetchComments = useRpc(listCommentsRpc);
  const [comments, setComments] = useState<ClickUpComment[] | null>(commentCache.get(taskId) ?? null);
  const [error, setError] = useState("");

  useEffect(() => {
    let cancelled = false;
    // Show cached comments immediately and refresh them in the background.
    setComments(commentCache.get(taskId) ?? null);
    setError("");
    fetchComments({ taskId })
      .then((result) => {
        commentCache.set(taskId, result.comments);
        if (!cancelled) setComments(result.comments);
      })
      .catch((err) => !cancelled && setError(err instanceof Error ? err.message : "Unable to load comments."));
    return () => {
      cancelled = true;
    };
  }, [taskId]);

  return (
    <View
      style={{
        padding: 20, gap: 12, borderRadius: 16, borderWidth: 1, borderColor: colors.border,
        backgroundColor: colors.surface1,
      }}
    >
      <Text style={{ color: colors.foregroundMuted, fontSize: 10, fontWeight: "700", letterSpacing: 1 }}>
        COMMENTS{comments ? ` · ${comments.length}` : ""}
      </Text>
      {error ? <Text style={{ color: colors.statusDanger }}>{error}</Text> : null}
      {!comments && !error ? <Text style={{ color: colors.foregroundMuted }}>Loading comments…</Text> : null}
      {comments?.length === 0 ? (
        <Text style={{ color: colors.foregroundMuted, fontStyle: "italic" }}>No comments yet.</Text>
      ) : null}
      {comments?.map((comment) => (
        <View
          key={comment.id}
          style={{ flexDirection: "row", gap: 10, padding: 12, borderRadius: 12, backgroundColor: colors.surface0, borderWidth: 1, borderColor: colors.border }}
        >
          <View
            style={{
              width: 32, height: 32, borderRadius: 16, alignItems: "center", justifyContent: "center",
              backgroundColor: statusColor(comment.author),
            }}
          >
            <Text style={{ color: "#fff", fontWeight: "700", fontSize: 13 }}>{comment.author.charAt(0).toUpperCase()}</Text>
          </View>
          <View style={{ flex: 1, gap: 4 }}>
            <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 8 }}>
              <Text style={{ color: colors.foreground, fontWeight: "700", fontSize: 13 }}>{comment.author}</Text>
              <Text style={{ color: colors.foregroundMuted, fontSize: 11 }}>{formatDateTime(comment.date)}</Text>
              {comment.resolved ? <Badge label="Resolved" color="#22c55e" /> : null}
            </View>
            {comment.body.length > 0 ? (
              <CommentBody body={comment.body} />
            ) : (
              <Text selectable style={{ color: colors.foreground, fontSize: 14, lineHeight: 21 }}>
                {comment.text || (comment.attachments.length ? "" : "(no text)")}
              </Text>
            )}
            {comment.attachments.some((attachment) => attachment.kind === "image") ? (
              <DescriptionImages
                images={comment.attachments.filter((attachment) => attachment.kind === "image").map((attachment) => ({ alt: attachment.title, url: attachment.url }))}
              />
            ) : null}
            {comment.attachments.some((attachment) => attachment.kind === "video") ? (
              <VideoPlayers
                videos={comment.attachments.filter((attachment) => attachment.kind === "video").map((attachment) => ({ title: attachment.title, url: attachment.url }))}
              />
            ) : null}
            {comment.attachments.map((attachment) => (
              <ExternalLink key={attachment.url} href={attachment.url}>
                {`${attachment.kind === "video" ? "▶" : attachment.kind === "image" ? "🖼" : "📎"} ${attachment.title} ↗`}
              </ExternalLink>
            ))}
          </View>
        </View>
      ))}
    </View>
  );
}

type SettingsHandle = ReturnType<typeof useSettings<(typeof clickUpSettings)["schema"]>>;

function SetupPanel({
  theme, settings, onDone, canClose,
}: {
  theme: PluginScreenProps["theme"];
  settings: Extract<SettingsHandle, { status: "ready" }>;
  onDone: () => void;
  canClose: boolean;
}) {
  const colors = theme.colors;
  const fetchLists = useRpc(listListsRpc);
  const fetchStatuses = useRpc(listStatusesRpc);
  const [statuses, setStatuses] = useState<ClickUpStatus[]>([]);
  const [hidden, setHidden] = useState<string[]>([]);
  const [loadingStatuses, setLoadingStatuses] = useState(false);
  const [statusError, setStatusError] = useState("");
  const [tokenInput, setTokenInput] = useState("");
  const [lists, setLists] = useState<ClickUpList[]>([]);
  const [loadingLists, setLoadingLists] = useState(false);
  const [listError, setListError] = useState("");
  const [search, setSearch] = useState("");
  const [pending, setPending] = useState<ClickUpList | null>(null);
  const hasToken = settings.values.token.length > 0;

  async function loadLists() {
    setLoadingLists(true);
    setListError("");
    try {
      setLists((await fetchLists({})).lists);
    } catch (err) {
      const message = err instanceof Error ? err.message : "Unable to load lists.";
      // A missing token just means the user has not connected yet.
      setLists([]);
      if (!message.includes("token is not set")) setListError(message);
    } finally {
      setLoadingLists(false);
    }
  }

  useEffect(() => {
    void loadLists();
  }, [hasToken]);

  useEffect(() => {
    if (pending || !settings.values.listId) return;
    setPending(lists.find((list) => list.id === settings.values.listId) ?? null);
  }, [lists]);

  useEffect(() => {
    if (!pending) return;
    let cancelled = false;
    setLoadingStatuses(true);
    setStatusError("");
    fetchStatuses({ listId: pending.id })
      .then((result) => {
        if (cancelled) return;
        setStatuses(result.statuses);
        const names = result.statuses.map((status) => status.name);
        // Keep the saved choice for the current list; a newly chosen list starts with every status shown.
        setHidden(
          pending.id === settings.values.listId
            ? settings.values.hiddenStatuses.filter((name) => names.includes(name))
            : []
        );
      })
      .catch((err) => !cancelled && setStatusError(err instanceof Error ? err.message : "Unable to load statuses."))
      .finally(() => !cancelled && setLoadingStatuses(false));
    return () => {
      cancelled = true;
    };
  }, [pending?.id]);

  const toggleStatus = (name: string) =>
    setHidden((current) => (current.includes(name) ? current.filter((item) => item !== name) : [...current, name]));

  const visible = useMemo(() => {
    const normalized = search.trim().toLowerCase();
    return lists.filter((list) => !normalized || `${list.path} ${list.name}`.toLowerCase().includes(normalized));
  }, [lists, search]);

  const saveToken = async () => {
    const token = tokenInput.trim();
    if (!token) return;
    if (await settings.save({ ...settings.values, token }, settings.revision)) setTokenInput("");
  };

  const saveSelection = async () => {
    if (!pending) return;
    const saved = await settings.save(
      { ...settings.values, listId: pending.id, listName: pending.name, hiddenStatuses: hidden },
      settings.revision
    );
    if (saved) onDone();
  };

  const card = { padding: 16, gap: 10, borderRadius: 14, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface1 } as const;
  const label = { color: colors.foregroundMuted, fontSize: 10, fontWeight: "700", letterSpacing: 1 } as const;
  const input = {
    color: colors.foreground, backgroundColor: colors.surface0, borderColor: colors.border,
    borderWidth: 1, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 9, fontSize: 14,
  } as const;

  return (
    <ScrollView style={{ flex: 1, backgroundColor: colors.surface0 }} contentContainerStyle={{ padding: 20 }}>
      <View style={{ width: "100%", maxWidth: 720, alignSelf: "center", gap: 16 }}>
        <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
          <Text style={{ color: colors.foreground, fontSize: 22, fontWeight: "700" }}>ClickUp setup</Text>
          {canClose ? (
            <Pressable onPress={onDone} style={{ paddingHorizontal: 12, paddingVertical: 6, borderRadius: 999, borderWidth: 1, borderColor: colors.border }}>
              <Text style={{ color: colors.foreground, fontSize: 12, fontWeight: "600" }}>Close</Text>
            </Pressable>
          ) : null}
        </View>

        <View style={card}>
          <Text style={label}>1 · API TOKEN</Text>
          <Text style={{ color: colors.foregroundMuted, fontSize: 13 }}>
            {hasToken
              ? "A token is saved. Paste a new one to replace it."
              : "Paste your ClickUp personal token (pk_…). It is stored on this computer in Paseo's plugin settings."}
          </Text>
          <TextInput
            value={tokenInput}
            onChangeText={setTokenInput}
            placeholder={hasToken ? "••••••••••••••••" : "pk_..."}
            placeholderTextColor={colors.foregroundMuted}
            secureTextEntry
            autoCapitalize="none"
            autoCorrect={false}
            style={input}
          />
          <Pressable
            onPress={() => void saveToken()}
            disabled={!tokenInput.trim() || settings.saving}
            style={{ alignSelf: "flex-start", paddingHorizontal: 14, paddingVertical: 8, borderRadius: 8, backgroundColor: colors.accent, opacity: tokenInput.trim() ? 1 : 0.5 }}
          >
            <Text style={{ color: colors.accentForeground, fontWeight: "600", fontSize: 13 }}>
              {settings.saving ? "Saving…" : hasToken ? "Update token" : "Connect"}
            </Text>
          </Pressable>
          {settings.saveError ? <Text style={{ color: colors.statusDanger }}>{settings.saveError}</Text> : null}
        </View>

        <View style={card}>
          <Text style={label}>2 · CHOOSE A LIST</Text>
          {!lists.length && !loadingLists && !listError ? (
            <Text style={{ color: colors.foregroundMuted, fontSize: 13 }}>Connect your token above to load your lists.</Text>
          ) : null}
          <TextInput
            value={search}
            onChangeText={setSearch}
            placeholder="Search lists…"
            placeholderTextColor={colors.foregroundMuted}
            style={input}
          />
          {loadingLists ? <Text style={{ color: colors.foregroundMuted }}>Loading lists…</Text> : null}
          {listError ? <Text style={{ color: colors.statusDanger }}>{listError}</Text> : null}
          {visible.map((list) => {
            const active = list.id === pending?.id;
            return (
              <Pressable
                key={list.id}
                onPress={() => setPending(list)}
                style={{
                  padding: 12, borderRadius: 10, borderWidth: 1, gap: 2,
                  borderColor: active ? colors.accent : colors.border,
                  backgroundColor: active ? colors.surface2 : colors.surface0,
                }}
              >
                <Text style={{ color: colors.foreground, fontSize: 14, fontWeight: "600" }}>{active ? "✓ " : ""}{list.name}</Text>
                <Text style={{ color: colors.foregroundMuted, fontSize: 12 }}>{list.path}</Text>
              </Pressable>
            );
          })}
          {lists.length > 0 && visible.length === 0 ? (
            <Text style={{ color: colors.foregroundMuted }}>No lists match.</Text>
          ) : null}
        </View>

        {pending ? (
          <View style={card}>
            <Text style={label}>3 · STATUSES TO SHOW</Text>
            <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
              <Text style={{ color: colors.foregroundMuted, fontSize: 13, flexShrink: 1 }}>
                Checked statuses are shown on the dashboard. Unchecked ones are hidden.
                {statuses.length ? `  Showing ${statuses.length - hidden.length} of ${statuses.length}.` : ""}
              </Text>
              <View style={{ flexDirection: "row", gap: 6 }}>
                {[
                  { text: "Select all", onPress: () => setHidden([]) },
                  { text: "Clear", onPress: () => setHidden(statuses.map((status) => status.name)) },
                ].map((action) => (
                  <Pressable
                    key={action.text}
                    onPress={action.onPress}
                    style={{ paddingHorizontal: 10, paddingVertical: 5, borderRadius: 999, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface0 }}
                  >
                    <Text style={{ color: colors.foreground, fontSize: 12, fontWeight: "600" }}>{action.text}</Text>
                  </Pressable>
                ))}
              </View>
            </View>
            {loadingStatuses ? <Text style={{ color: colors.foregroundMuted }}>Loading statuses…</Text> : null}
            {statusError ? <Text style={{ color: colors.statusDanger }}>{statusError}</Text> : null}
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
              {statuses.map((status) => {
                const isHidden = hidden.includes(status.name);
                const color = status.color || statusColor(status.name);
                return (
                  <Pressable
                    key={status.name}
                    onPress={() => toggleStatus(status.name)}
                    style={{
                      flexDirection: "row", alignItems: "center", gap: 7, paddingHorizontal: 12, paddingVertical: 7,
                      borderRadius: 999, borderWidth: 1, borderColor: isHidden ? colors.border : color,
                      backgroundColor: isHidden ? colors.surface0 : `${color}26`, opacity: isHidden ? 0.65 : 1,
                    }}
                  >
                    <View
                      style={{
                        width: 16, height: 16, borderRadius: 4, borderWidth: 1.5, borderColor: isHidden ? colors.border : color,
                        backgroundColor: isHidden ? "transparent" : color, alignItems: "center", justifyContent: "center",
                      }}
                    >
                      {isHidden ? null : <Text style={{ color: "#fff", fontSize: 11, fontWeight: "800", lineHeight: 13 }}>✓</Text>}
                    </View>
                    <Text
                      style={{
                        color: colors.foreground, fontSize: 13, fontWeight: "600",
                        textDecorationLine: isHidden ? "line-through" : "none",
                      }}
                    >
                      {status.name}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          </View>
        ) : null}

        <Pressable
          onPress={() => void saveSelection()}
          disabled={!pending || settings.saving}
          style={{
            paddingVertical: 12, borderRadius: 10, alignItems: "center",
            backgroundColor: colors.accent, opacity: pending && !settings.saving ? 1 : 0.5,
          }}
        >
          <Text style={{ color: colors.accentForeground, fontWeight: "700", fontSize: 14 }}>
            {settings.saving ? "Saving…" : pending ? `Save · ${pending.name}` : "Select a list to continue"}
          </Text>
        </Pressable>
      </View>
    </ScrollView>
  );
}

// Module-level cache so loaded tasks, filters and the open task survive navigating to another screen.
type TaskCache = { listId: string; tasks: ClickUpTask[]; fetchedAt: string; loading: boolean; error: string };
type ViewState = { query: string; status: string; priority: string; selected: ClickUpTask | null };

let taskCache: TaskCache = { listId: "", tasks: [], fetchedAt: "", loading: false, error: "" };
let viewState: ViewState = { query: "", status: "All", priority: "All", selected: null };
const subscribers = new Set<() => void>();
const subscribe = (listener: () => void) => {
  subscribers.add(listener);
  return () => {
    subscribers.delete(listener);
  };
};
const notify = () => subscribers.forEach((listener) => listener());
const patchCache = (patch: Partial<TaskCache>) => {
  taskCache = { ...taskCache, ...patch };
  notify();
};
const patchView = (patch: Partial<ViewState>) => {
  viewState = { ...viewState, ...patch };
  notify();
};
const commentCache = new Map<string, ClickUpComment[]>();
let loadRun = 0;

type FetchPage = (input: { page: number }) => Promise<{ tasks: ClickUpTask[]; lastPage: boolean; fetchedAt: string }>;

async function loadTasks(fetchPage: FetchPage, listId: string) {
  const run = ++loadRun;
  // Keep showing the cached tasks while refreshing; swap them in once every page has arrived.
  const refreshing = taskCache.listId === listId && taskCache.tasks.length > 0;
  if (!refreshing) patchCache({ listId, tasks: [], fetchedAt: "" });
  patchCache({ loading: true, error: "" });

  let collected: ClickUpTask[] = [];
  let fetchedAt = taskCache.fetchedAt;
  try {
    // ClickUp returns 100 tasks per page; a first load shows each page as it arrives.
    const maxPages = 50;
    for (let page = 0; page < maxPages; page += 1) {
      const result = await fetchPage({ page });
      if (run !== loadRun) return;
      const known = new Set(collected.map((task) => task.id));
      collected = [...collected, ...result.tasks.filter((task) => !known.has(task.id))];
      fetchedAt = result.fetchedAt;
      if (!refreshing) patchCache({ tasks: collected, fetchedAt });
      if (result.lastPage) break;
    }
    if (refreshing) patchCache({ tasks: collected, fetchedAt });
  } catch (err) {
    if (run === loadRun) patchCache({ error: err instanceof Error ? err.message : "Unable to load ClickUp tasks." });
  } finally {
    if (run === loadRun) patchCache({ loading: false });
  }
}

const statusCache = new Map<string, ClickUpStatus[]>();

function StatusPicker({
  task, listId, theme,
}: { task: ClickUpTask; listId: string; theme: PluginScreenProps["theme"] }) {
  const fetchStatuses = useRpc(listStatusesRpc);
  const setStatus = useRpc(updateTaskStatusRpc);
  const [options, setOptions] = useState<ClickUpStatus[]>(statusCache.get(listId) ?? []);
  const [pending, setPending] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    if (!listId || statusCache.has(listId)) return;
    let cancelled = false;
    fetchStatuses({ listId })
      .then((result) => {
        statusCache.set(listId, result.statuses);
        if (!cancelled) setOptions(result.statuses);
      })
      .catch((err) => !cancelled && setError(err instanceof Error ? err.message : "Unable to load statuses."));
    return () => {
      cancelled = true;
    };
  }, [listId]);

  async function choose(name: string) {
    if (pending || name === task.status) return;
    setPending(name);
    setError("");
    try {
      const result = await setStatus({ taskId: task.id, status: name });
      const updated = { ...task, status: result.status, dateUpdated: String(Date.now()) };
      patchCache({ tasks: taskCache.tasks.map((item) => (item.id === task.id ? updated : item)) });
      if (viewState.selected?.id === task.id) patchView({ selected: updated });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to change the status.");
    } finally {
      setPending("");
    }
  }

  if (options.length === 0 && !error) return null;
  const { colors } = theme;
  return (
    <View style={{ gap: 8 }}>
      <Text style={{ color: colors.foregroundMuted, fontSize: 11, fontWeight: "700", letterSpacing: 1 }}>CHANGE STATUS</Text>
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
        {options.map((option) => {
          const active = option.name.toLowerCase() === task.status.toLowerCase();
          const color = option.color || statusColor(option.name);
          return (
            <Pressable
              key={option.name}
              disabled={Boolean(pending)}
              onPress={() => void choose(option.name)}
              style={{
                flexDirection: "row", alignItems: "center", gap: 6, paddingHorizontal: 12, paddingVertical: 6,
                borderRadius: 999, borderWidth: 1, borderColor: active ? color : colors.border,
                backgroundColor: active ? `${color}33` : colors.surface2, opacity: pending && pending !== option.name ? 0.5 : 1,
              }}
            >
              <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: color }} />
              <Text style={{ color: colors.foreground, fontSize: 12, fontWeight: active ? "700" : "500" }}>
                {pending === option.name ? "Saving…" : option.name}
              </Text>
            </Pressable>
          );
        })}
      </View>
      {error ? <Text style={{ color: colors.statusDanger, fontSize: 12 }}>{error}</Text> : null}
    </View>
  );
}

export function TasksScreen({ theme }: PluginScreenProps) {
  const listTasks = useRpc(listTasksRpc);
  const settings = useSettings(clickUpSettings);
  const [showSetup, setShowSetup] = useState(false);
  const listId = settings.status === "ready" ? settings.values.listId : "";
  const listName = settings.status === "ready" ? settings.values.listName : "";
  const { tasks: loadedTasks, loading, error, fetchedAt } = useSyncExternalStore(subscribe, () => taskCache);
  const hiddenStatuses = settings.status === "ready" ? settings.values.hiddenStatuses : [];
  const tasks = useMemo(() => {
    const hidden = new Set(hiddenStatuses.map((name) => name.toLowerCase()));
    return loadedTasks.filter((task) => !hidden.has(task.status.toLowerCase()));
  }, [loadedTasks, hiddenStatuses]);
  const { query, status, priority, selected } = useSyncExternalStore(subscribe, () => viewState);
  const setQuery = (value: string) => patchView({ query: value });
  const setStatus = (value: string) => patchView({ status: value });
  const setPriority = (value: string) => patchView({ priority: value });
  const setSelected = (value: ClickUpTask | null) => patchView({ selected: value });

  const colors = theme.colors;

  const refresh = () => (listId ? loadTasks(listTasks, listId) : Promise.resolve());

  useEffect(() => {
    if (!listId) return;
    if (taskCache.listId !== listId) {
      patchView({ status: "All", priority: "All", selected: null });
      void loadTasks(listTasks, listId);
    } else if (taskCache.error && !taskCache.loading && taskCache.tasks.length === 0) {
      void loadTasks(listTasks, listId);
    }
  }, [listId]);

  const statuses = useMemo(
    () => ["All", ...new Set(tasks.map((task) => task.status).filter(Boolean))],
    [tasks]
  );
  const priorities = useMemo(
    () => ["All", ...new Set(tasks.map((task) => task.priority).filter(Boolean))],
    [tasks]
  );

  const visibleTasks = useMemo(() => {
    const normalized = query.trim().toLowerCase();
    return tasks.filter((task) => {
      const matchesQuery =
        !normalized ||
        [task.name, task.description, task.listName, ...task.assignees]
          .join(" ")
          .toLowerCase()
          .includes(normalized);
      return matchesQuery &&
        (status === "All" || task.status === status) &&
        (priority === "All" || task.priority === priority);
    });
  }, [tasks, query, status, priority]);

  const muted = colors.foregroundMuted;
  const border = colors.border;

  const chip = (label: string, active: boolean, onPress: () => void) => (
    <Pressable
      key={label}
      onPress={onPress}
      style={{
        paddingHorizontal: 12, paddingVertical: 6, borderRadius: 999,
        borderWidth: 1, borderColor: active ? colors.accent : border,
        backgroundColor: active ? colors.accent : colors.surface1,
      }}
    >
      <Text style={{ color: active ? colors.accentForeground : colors.foreground, fontSize: 12, fontWeight: "500" }}>
        {label}
      </Text>
    </Pressable>
  );

  const filterLabel = (text: string) => (
    <Text style={{ color: muted, fontSize: 10, fontWeight: "700", letterSpacing: 1 }}>{text}</Text>
  );

  if (settings.status === "loading") {
    return (
      <View style={{ flex: 1, backgroundColor: colors.surface0, padding: 24 }}>
        <Text style={{ color: muted }}>Loading settings…</Text>
      </View>
    );
  }
  if (settings.status !== "ready") {
    return (
      <View style={{ flex: 1, backgroundColor: colors.surface0, padding: 24 }}>
        <Text style={{ color: colors.statusDanger }}>
          Unable to read plugin settings{"error" in settings ? `: ${settings.error}` : ""}.
        </Text>
      </View>
    );
  }
  if (showSetup || !listId) {
    return (
      <SetupPanel
        theme={theme}
        settings={settings}
        canClose={Boolean(listId)}
        onDone={() => setShowSetup(false)}
      />
    );
  }

  if (selected) {
    const due = formatDue(selected.dueDate);
    return (
      <ScrollView style={{ flex: 1, backgroundColor: colors.surface0 }} contentContainerStyle={{ padding: 20 }}>
        <View style={{ width: "100%", maxWidth: 860, alignSelf: "center", gap: 16 }}>
          <Pressable
            onPress={() => setSelected(null)}
            style={{
              alignSelf: "flex-start", paddingHorizontal: 12, paddingVertical: 6, borderRadius: 999,
              borderWidth: 1, borderColor: border, backgroundColor: colors.surface1,
            }}
          >
            <Text style={{ color: colors.foreground, fontWeight: "600", fontSize: 12 }}>‹ Back to tasks</Text>
          </Pressable>

          <View
            style={{
              borderRadius: 16, borderWidth: 1, borderColor: border, backgroundColor: colors.surface1,
              overflow: "hidden",
            }}
          >
            <View style={{ height: 5, backgroundColor: priorityColor(selected.priority) }} />
            <View style={{ padding: 20, gap: 14 }}>
              <Text style={{ color: muted, fontSize: 12, fontWeight: "600", letterSpacing: 0.5 }}>
                {selected.workspaceName.toUpperCase()}  ›  {selected.listName.toUpperCase()}
              </Text>
              <Text selectable style={{ color: colors.foreground, fontSize: 26, fontWeight: "800", lineHeight: 34 }}>
                {selected.name}
              </Text>
              <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
                <Badge label={selected.status} color={statusColor(selected.status)} dot />
                <Badge label={`${selected.priority} priority`} color={priorityColor(selected.priority)} />
                {due ? <Badge label={`Due ${due}`} color="#64748b" /> : null}
              </View>
              <StatusPicker key={selected.id} task={selected} listId={listId} theme={theme} />
              {selected.url ? (
                <View
                  style={{
                    alignSelf: "flex-start", paddingHorizontal: 14, paddingVertical: 8, borderRadius: 8,
                    borderWidth: 1, borderColor: border, backgroundColor: colors.surface2,
                  }}
                >
                  <ExternalLink href={selected.url}>Open in ClickUp ↗</ExternalLink>
                </View>
              ) : null}
            </View>
          </View>

          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 12 }}>
            {[
              { label: "ASSIGNEES", value: selected.assignees.join(", ") || "Unassigned" },
              { label: "DUE DATE", value: due ?? "No due date" },
              { label: "UPDATED", value: selected.dateUpdated ? formatDue(selected.dateUpdated) ?? "—" : "—" },
            ].map((item) => (
              <View
                key={item.label}
                style={{
                  flexGrow: 1, flexBasis: 200, padding: 14, gap: 4, borderRadius: 12,
                  borderWidth: 1, borderColor: border, backgroundColor: colors.surface1,
                }}
              >
                <Text style={{ color: muted, fontSize: 10, fontWeight: "700", letterSpacing: 1 }}>{item.label}</Text>
                <Text style={{ color: colors.foreground, fontSize: 15, fontWeight: "600" }}>{item.value}</Text>
              </View>
            ))}
          </View>

          <View
            style={{
              padding: 20, gap: 12, borderRadius: 16, borderWidth: 1, borderColor: border,
              backgroundColor: colors.surface1,
            }}
          >
            <Text style={{ color: muted, fontSize: 10, fontWeight: "700", letterSpacing: 1 }}>DESCRIPTION</Text>
            {selected.description ? (
              <DescriptionBody description={selected.description} />
            ) : (
              <Text style={{ color: muted, fontStyle: "italic" }}>No description provided.</Text>
            )}
          </View>

          <Comments taskId={selected.id} theme={theme} />
        </View>
      </ScrollView>
    );
  }

  return (
    <View style={{ flex: 1, backgroundColor: colors.surface0 }}>
      <View style={{ borderBottomWidth: 1, borderBottomColor: border, backgroundColor: colors.surface0 }}>
        <View style={{ width: "100%", maxWidth: 980, alignSelf: "center", padding: 16, gap: 12 }}>
          <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 12 }}>
            <View style={{ gap: 2 }}>
              <Text style={{ color: colors.foreground, fontSize: 22, fontWeight: "700" }}>{listName || "ClickUp Tasks"}</Text>
              <Text style={{ color: muted, fontSize: 12 }}>
                {loading
                  ? `Loading… ${tasks.length} tasks so far`
                  : `${visibleTasks.length} of ${tasks.length} tasks${loadedTasks.length > tasks.length ? ` · ${loadedTasks.length - tasks.length} hidden by status` : ""}${fetchedAt ? ` · Updated ${new Date(fetchedAt).toLocaleTimeString()}` : ""}`}
              </Text>
            </View>
            <View style={{ flexDirection: "row", gap: 8 }}>
              <Pressable
                onPress={() => setShowSetup(true)}
                style={{ paddingHorizontal: 12, paddingVertical: 8, borderRadius: 8, borderWidth: 1, borderColor: border, backgroundColor: colors.surface1 }}
              >
                <Text style={{ color: colors.foreground, fontWeight: "600", fontSize: 13 }}>⚙ Change list</Text>
              </Pressable>
              <Pressable
                onPress={() => void refresh()}
                disabled={loading}
                style={{ paddingHorizontal: 14, paddingVertical: 8, borderRadius: 8, backgroundColor: colors.accent, opacity: loading ? 0.5 : 1 }}
              >
                <Text style={{ color: colors.accentForeground, fontWeight: "600", fontSize: 13 }}>
                  {loading ? "Loading…" : "↻ Refresh"}
                </Text>
              </Pressable>
            </View>
          </View>
          <TextInput
            value={query}
            onChangeText={setQuery}
            placeholder="Search tasks, descriptions, assignees…"
            placeholderTextColor={muted}
            style={{
              color: colors.foreground, backgroundColor: colors.surface1, borderColor: border,
              borderWidth: 1, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 9, fontSize: 14,
            }}
          />
          {filterLabel("STATUS")}
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
            {statuses.map((value) => chip(value, status === value, () => setStatus(value)))}
          </View>
          {filterLabel("PRIORITY")}
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
            {priorities.map((value) => chip(value, priority === value, () => setPriority(value)))}
          </View>
          {error ? <Text style={{ color: colors.statusDanger }}>{error}</Text> : null}
        </View>
      </View>
      <ScrollView contentContainerStyle={{ padding: 16 }}>
        <View style={{ width: "100%", maxWidth: 980, alignSelf: "center", gap: 10 }}>
          {visibleTasks.map((task) => {
            const preview = plainText(task.description);
            const due = formatDue(task.dueDate);
            return (
              <Pressable
                key={task.id}
                onPress={() => setSelected(task)}
                style={{
                  flexDirection: "row", overflow: "hidden", borderRadius: 12, borderWidth: 1,
                  borderColor: border, backgroundColor: colors.surface1,
                }}
              >
                <View style={{ width: 4, backgroundColor: priorityColor(task.priority) }} />
                <View style={{ flex: 1, padding: 14, gap: 8 }}>
                  <Text numberOfLines={2} style={{ color: colors.foreground, fontSize: 15, fontWeight: "600", lineHeight: 21 }}>
                    {task.name}
                  </Text>
                  <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
                    <Badge label={task.status} color={statusColor(task.status)} dot />
                    {task.priority !== "None" ? <Badge label={task.priority} color={priorityColor(task.priority)} /> : null}
                    {due ? <Badge label={`Due ${due}`} color="#64748b" /> : null}
                  </View>
                  {preview ? (
                    <Text numberOfLines={2} style={{ color: muted, fontSize: 13, lineHeight: 18 }}>{preview}</Text>
                  ) : null}
                  {task.assignees.length ? (
                    <Text numberOfLines={1} style={{ color: muted, fontSize: 12 }}>👤 {task.assignees.join(", ")}</Text>
                  ) : null}
                </View>
              </Pressable>
            );
          })}
          {!loading && visibleTasks.length === 0 ? (
            <Text style={{ color: muted, padding: 32, textAlign: "center" }}>
              {tasks.length ? "No tasks match these filters." : "No tasks loaded yet."}
            </Text>
          ) : null}
        </View>
      </ScrollView>
    </View>
  );
}
