import type { PluginServerContext } from "@getpaseo/plugin/server";
import { fetchMedia, listComments, listLists, listStatuses, listTasks, updateTaskStatus } from "./server/clickup";
import { clickUpSettings, fetchMediaRpc, listCommentsRpc, listListsRpc, listStatusesRpc, listTasksRpc, updateTaskStatusRpc } from "./shared/clickup";

export default function contribute(server: PluginServerContext) {
  const settings = server.registerSettings(clickUpSettings);
  server.handle(listTasksRpc, (input) => listTasks(input, settings));
  server.handle(listListsRpc, () => listLists(settings));
  server.handle(listStatusesRpc, (input) => listStatuses(input, settings));
  server.handle(listCommentsRpc, (input) => listComments(input, settings));
  server.handle(updateTaskStatusRpc, (input) => updateTaskStatus(input, settings));
  server.handle(fetchMediaRpc, (input) => fetchMedia(input, settings));
  return () => {};
}
