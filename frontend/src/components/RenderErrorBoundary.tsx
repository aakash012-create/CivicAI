import { Component } from 'react'
import type { ErrorInfo, ReactNode } from 'react'

interface RenderErrorBoundaryProps {
  children: ReactNode
  fallback: ReactNode
  context: string
}

interface RenderErrorBoundaryState {
  hasError: boolean
}

export default class RenderErrorBoundary extends Component<RenderErrorBoundaryProps, RenderErrorBoundaryState> {
  state: RenderErrorBoundaryState = { hasError: false }

  static getDerivedStateFromError(): RenderErrorBoundaryState {
    return { hasError: true }
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error(`CivicAI ${this.props.context} failed to render`, error, info.componentStack)
  }

  render() {
    return this.state.hasError ? this.props.fallback : this.props.children
  }
}
