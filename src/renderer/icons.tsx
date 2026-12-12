import type { ComponentType, SVGProps } from 'react'
import {
  Alert24Regular,
  Apps24Regular,
  ArrowClockwise24Regular,
  ArrowSync24Regular,
  Beaker24Regular,
  Book24Regular,
  CalendarLtr24Regular,
  Chat24Regular,
  CheckmarkCircle24Regular,
  ChevronLeft24Regular,
  ChevronRight24Regular,
  Clock24Regular,
  Cloud24Regular,
  Dismiss24Regular,
  DocumentBulletList24Regular,
  Flag24Regular,
  Globe24Regular,
  Home24Regular,
  Info24Regular,
  Library24Regular,
  LockClosed24Regular,
  People24Regular,
  Search24Regular,
  Send24Regular,
  Settings24Regular,
  Shield24Regular,
  Sparkle24Regular,
  Star24Regular,
  Subtract24Regular,
  Toolbox24Regular,
  Video24Regular,
  Wallet24Regular,
  Warning24Regular
} from '@fluentui/react-icons'

export type IconName =
  | 'home'
  | 'apps'
  | 'calendar'
  | 'book'
  | 'search'
  | 'chat'
  | 'settings'
  | 'alert'
  | 'check'
  | 'clock'
  | 'sync'
  | 'cloud'
  | 'people'
  | 'wallet'
  | 'flag'
  | 'document'
  | 'shield'
  | 'video'
  | 'star'
  | 'globe'
  | 'sparkle'
  | 'beaker'
  | 'library'
  | 'tool'
  | 'lock'
  | 'send'
  | 'info'
  | 'warning'
  | 'chevron-left'
  | 'chevron-right'
  | 'arrow-clockwise'
  | 'dismiss'
  | 'minus'
  | 'square'

type IconComponent = ComponentType<SVGProps<SVGSVGElement>>

const map: Record<IconName, IconComponent> = {
  home: Home24Regular,
  apps: Apps24Regular,
  calendar: CalendarLtr24Regular,
  book: Book24Regular,
  search: Search24Regular,
  chat: Chat24Regular,
  settings: Settings24Regular,
  alert: Alert24Regular,
  check: CheckmarkCircle24Regular,
  clock: Clock24Regular,
  sync: ArrowSync24Regular,
  cloud: Cloud24Regular,
  people: People24Regular,
  wallet: Wallet24Regular,
  flag: Flag24Regular,
  document: DocumentBulletList24Regular,
  shield: Shield24Regular,
  video: Video24Regular,
  star: Star24Regular,
  globe: Globe24Regular,
  sparkle: Sparkle24Regular,
  beaker: Beaker24Regular,
  library: Library24Regular,
  tool: Toolbox24Regular,
  lock: LockClosed24Regular,
  send: Send24Regular,
  info: Info24Regular,
  warning: Warning24Regular,
  'chevron-left': ChevronLeft24Regular,
  'chevron-right': ChevronRight24Regular,
  'arrow-clockwise': ArrowClockwise24Regular,
  dismiss: Dismiss24Regular,
  minus: Subtract24Regular,
  square: Home24Regular
}

export function AppIcon({ name, className }: { name: IconName; className?: string }) {
  const Component = map[name] ?? Home24Regular
  return <Component className={className} />
}
