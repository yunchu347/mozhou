import React from 'react'

type State = { error: Error | null }

export class ErrorBoundary extends React.Component<React.PropsWithChildren, State> {
  state: State = { error: null }

  static getDerivedStateFromError(error: Error): State {
    return { error }
  }

  componentDidCatch(error: Error, info: React.ErrorInfo): void {
    console.error('renderer error boundary', error, info)
  }

  render(): React.ReactNode {
    if (!this.state.error) return this.props.children
    return (
      <div className="crash-screen">
        <div className="crash-card">
          <div className="brand-mark" aria-hidden="true" />
          <h1>界面遇到了一点问题</h1>
          <p>{this.state.error.message}</p>
          <div className="crash-actions">
            <button className="btn btn-jade" onClick={() => window.location.reload()}>重新加载</button>
            <button className="btn btn-ghost" onClick={() => this.setState({ error: null })}>返回</button>
          </div>
        </div>
      </div>
    )
  }
}
