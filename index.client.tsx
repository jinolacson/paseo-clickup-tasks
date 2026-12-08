import type { PluginClientContext, PluginSidebarItemProps } from "@getpaseo/plugin/client";
import { SidebarRow } from "@getpaseo/plugin/client/ui";
import { TasksScreen } from "./client/tasks";

function ClickUpSidebarItem({ currentScreen, openScreen }: PluginSidebarItemProps) {
  return (
    <SidebarRow
      icon="CheckSquare"
      active={currentScreen?.screenId === "tasks"}
      onPress={() => openScreen({ screenId: "tasks" })}
    />
  );
}

export default function contribute(client: PluginClientContext) {
  client.addScreen({ id: "tasks", title: "ClickUp Tasks", Component: TasksScreen });
  client.addSidebarHeaderItem({
    id: "clickup-tasks",
    title: "ClickUp Tasks",
    Component: ClickUpSidebarItem,
  });
  return () => {};
}
