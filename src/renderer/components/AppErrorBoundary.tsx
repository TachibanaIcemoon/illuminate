import { Component, type ErrorInfo, type ReactNode } from "react";

interface AppErrorBoundaryProps { children: ReactNode }
interface AppErrorBoundaryState { error: Error | null }

export class AppErrorBoundary extends Component<AppErrorBoundaryProps, AppErrorBoundaryState> {
  state: AppErrorBoundaryState = { error: null };

  static getDerivedStateFromError(error: unknown): AppErrorBoundaryState {
    return { error: error instanceof Error ? error : new Error(String(error)) };
  }

  componentDidCatch(error: Error, information: ErrorInfo): void {
    console.error("illuminate 界面错误", error, information.componentStack);
  }

  render(): ReactNode {
    if (!this.state.error) return this.props.children;
    return (
      <main className="boot-state" data-kind="error" role="alert">
        <h1>界面暂时无法显示</h1>
        <p>请重新加载后再试。</p>
        <button className="button primary-button" type="button" onClick={() => window.location.reload()}>
          重新加载
        </button>
        <details style={{ maxWidth: 640, marginTop: 18 }}>
          <summary>错误详情</summary>
          <pre style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{this.state.error.message}</pre>
        </details>
      </main>
    );
  }
}
