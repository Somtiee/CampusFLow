"use client";

import { AlertTriangle } from "lucide-react";
import { Component, type ReactNode } from "react";
import { Button } from "@/components/ui/button";

/**
 * Isolates a widget so one failure doesn't take down the page. Route-level
 * errors are handled by error.tsx files.
 */
export class ErrorBoundary extends Component<{ children: ReactNode; label?: string }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch(error: unknown) {
    console.error(`[ui] ${this.props.label ?? "widget"} failed:`, error);
  }

  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <div role="alert" className="flex items-start gap-3 rounded-lg border border-danger-line bg-danger-soft p-4 text-sm">
        <AlertTriangle className="mt-0.5 size-4 shrink-0 text-danger" aria-hidden />
        <div>
          <p className="font-medium text-ink">{this.props.label ?? "This section"} couldn&apos;t be displayed.</p>
          <Button variant="link" className="mt-1 text-sm" onClick={() => this.setState({ failed: false })}>
            Try again
          </Button>
        </div>
      </div>
    );
  }
}
