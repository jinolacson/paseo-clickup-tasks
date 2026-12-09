import { defineRpc, defineSettings } from "@getpaseo/plugin";
import { z } from "zod";

export const clickUpTaskSchema = z.object({
  id: z.string(),
  name: z.string(),
  description: z.string(),
  url: z.string(),
  status: z.string(),
  priority: z.string(),
  dueDate: z.string().nullable(),
  assignees: z.array(z.string()),
  listName: z.string(),
  workspaceName: z.string(),
  dateUpdated: z.string().nullable(),
});

export type ClickUpTask = z.infer<typeof clickUpTaskSchema>;

export const listTasksRpc = defineRpc({
  name: "clickup.tasks.list",
  input: z.object({ page: z.number().int().min(0) }),
  output: z.object({
    tasks: z.array(clickUpTaskSchema),
    lastPage: z.boolean(),
    fetchedAt: z.string(),
  }),
});

export const clickUpSettings = defineSettings({
  id: "clickup",
  scope: "host",
  version: 1,
  schema: z.object({
    token: z.string().default(""),
    listId: z.string().default(""),
    listName: z.string().default(""),
    hiddenStatuses: z.array(z.string()).default([]),
  }),
});

export const clickUpListSchema = z.object({ id: z.string(), name: z.string(), path: z.string() });
export type ClickUpList = z.infer<typeof clickUpListSchema>;

export const listListsRpc = defineRpc({
  name: "clickup.lists.list",
  input: z.object({}),
  output: z.object({ lists: z.array(clickUpListSchema) }),
});

export const clickUpCommentSchema = z.object({
  id: z.string(),
  text: z.string(),
  author: z.string(),
  date: z.string().nullable(),
  resolved: z.boolean(),
  attachments: z.array(z.object({ title: z.string(), url: z.string(), kind: z.string() })).default([]),
  body: z
    .array(z.object({ kind: z.enum(["markdown", "banner"]), text: z.string(), color: z.string().optional(), emoji: z.string().optional() }))
    .default([]),
});
export type ClickUpComment = z.infer<typeof clickUpCommentSchema>;

export const listCommentsRpc = defineRpc({
  name: "clickup.comments.list",
  input: z.object({ taskId: z.string() }),
  output: z.object({ comments: z.array(clickUpCommentSchema) }),
});

export const clickUpStatusSchema = z.object({ name: z.string(), color: z.string() });
export type ClickUpStatus = z.infer<typeof clickUpStatusSchema>;

export const listStatusesRpc = defineRpc({
  name: "clickup.statuses.list",
  input: z.object({ listId: z.string() }),
  output: z.object({ statuses: z.array(clickUpStatusSchema) }),
});

export const fetchMediaRpc = defineRpc({
  name: "clickup.media.fetch",
  input: z.object({ url: z.string() }),
  output: z.object({ dataUrl: z.string() }),
});

export const updateTaskStatusRpc = defineRpc({
  name: "clickup.task.set-status",
  input: z.object({ taskId: z.string(), status: z.string() }),
  output: z.object({ status: z.string() }),
});
