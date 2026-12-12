import { createDarkTheme, type BrandVariants, type Theme } from '@fluentui/react-components'

const brand: BrandVariants = {
  10: '#07130d',
  20: '#0b1b13',
  30: '#10281b',
  40: '#143524',
  50: '#19432d',
  60: '#1a3b2e',
  70: '#24543b',
  80: '#2e6a49',
  90: '#3b7a57',
  100: '#4a9469',
  110: '#5aae7c',
  120: '#6bc78e',
  130: '#7ad9a0',
  140: '#93e7b5',
  150: '#b1f0cb',
  160: '#d1f8df'
}

export const mozhouTheme: Theme = {
  ...createDarkTheme(brand),
  colorNeutralBackground1: '#0E100F',
  colorNeutralBackground2: '#121513',
  colorNeutralBackground3: '#171A18',
  colorNeutralBackground4: '#1A1A1A',
  colorNeutralBackground5: '#1D1B1C',
  colorNeutralForeground1: '#F1F0ED',
  colorNeutralForeground2: '#C8C8C2',
  colorNeutralForeground3: '#9C9CA4',
  colorNeutralStroke1: '#343834',
  colorNeutralStroke2: '#2A2E2A',
  colorBrandBackground: '#1BA784',
  colorBrandBackgroundHover: '#23B991',
  colorBrandForeground1: '#5FE0B0',
  colorPaletteRedBackground3: '#7C1823',
  colorPaletteRedForeground1: '#FFB3B8',
  colorPaletteYellowForeground1: '#FFD700',
  borderRadiusMedium: '8px',
  borderRadiusLarge: '12px',
  fontFamilyBase: '"Segoe UI Variable", "Segoe UI", "Microsoft YaHei UI", "Microsoft YaHei", sans-serif'
}

export const cssVars = {
  bg: '#0E100F',
  surface: '#151816',
  surface2: '#1A1A1A',
  surface3: '#1D1B1C',
  jade: '#1BA784',
  jadeSoft: '#3B7A57',
  moss: '#1A3B2E',
  crimson: '#7C1823',
  crimsonBright: '#F03752',
  gold: '#FFD700',
  silver: '#F1F0ED',
  muted: '#9C9CA4',
  line: 'rgba(255,255,255,0.08)',
  lineStrong: 'rgba(255,255,255,0.14)'
}
