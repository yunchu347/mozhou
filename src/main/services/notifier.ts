import { Notification } from 'electron'
import type { AppPage, NotificationItem } from '../../shared/types'
import { Store } from './database'

export class Notifier {
  constructor(private readonly store: Store) {}

  notify(
    title: string,
    body: string,
    kind: NotificationItem['kind'] = 'system',
    targetPage?: AppPage
  ): NotificationItem {
    const record: NotificationItem = {
      id: crypto.randomUUID(),
      title,
      body,
      kind,
      createdAt: new Date().toISOString(),
      read: false,
      targetPage
    }
    const item = this.store.addNotification(record)
    if (this.store.getSettings().notifyToast && Notification.isSupported()) {
      try {
        new Notification({ title, body, silent: false }).show()
      } catch {
        // Windows notification support can be disabled by policy; the in-app centre still has it.
      }
    }
    return item
  }
}
