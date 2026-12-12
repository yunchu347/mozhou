import type React from 'react'
import type { MozhouApi } from '../preload'

declare global {
  interface Window {
    mozhou: MozhouApi
  }
  namespace JSX {
    interface IntrinsicElements {
      webview: React.DetailedHTMLProps<React.HTMLAttributes<HTMLElement> & {
        src?: string
        partition?: string
        allowpopups?: boolean
        webpreferences?: string
      }, HTMLElement>
    }
  }
}

export {}
