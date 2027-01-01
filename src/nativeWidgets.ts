import { Capacitor, registerPlugin } from '@capacitor/core'

export type NativeWidgetAction = {
  actionId: string
  taskId: string
  done: boolean
  baseUpdatedAt: number
  updatedAt: number
}

type NavaNoteWidgetPlugin = {
  syncTasks(options: { data: string }): Promise<void>
  getPendingActions(): Promise<{ actions: NativeWidgetAction[] }>
  ackActions(options: { actionIds: string }): Promise<void>
}

const NavaNoteWidget = registerPlugin<NavaNoteWidgetPlugin>('NavaNoteWidget')

export async function syncNativeTaskWidgets(data: unknown): Promise<void> {
  if (!Capacitor.isNativePlatform()) return
  await NavaNoteWidget.syncTasks({ data: JSON.stringify(data) })
}
export async function readNativeWidgetActions(): Promise<NativeWidgetAction[]> {
  if (!Capacitor.isNativePlatform()) return []
  const result = await NavaNoteWidget.getPendingActions()
  return Array.isArray(result.actions) ? result.actions : []
}
export async function acknowledgeNativeWidgetActions(actions: NativeWidgetAction[]): Promise<void> {
  if (!Capacitor.isNativePlatform() || actions.length === 0) return
  await NavaNoteWidget.ackActions({ actionIds: JSON.stringify(actions.map(action => action.actionId)) })
}
