'use client'

import { Component, type ReactNode } from 'react'

/**
 * A part that fails draws its fallback (by default, nothing) and the rest of the screen keeps working:
 * a lesson, a check, a call to judge or a replay never stands between you and your trade.
 * `reset` starts it over when the thing it shows changes.
 */
export class Safe extends Component<{ children: ReactNode; fallback?: ReactNode; reset?: unknown }, { failed: boolean; was: unknown }> {
  state = { failed: false, was: this.props.reset }

  static getDerivedStateFromError() {
    return { failed: true }
  }

  static getDerivedStateFromProps(p: { reset?: unknown }, s: { failed: boolean; was: unknown }) {
    return p.reset !== s.was ? { failed: false, was: p.reset } : null
  }

  render() {
    return this.state.failed ? (this.props.fallback ?? null) : this.props.children
  }
}
