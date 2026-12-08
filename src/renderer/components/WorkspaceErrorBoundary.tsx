import { Component, type ErrorInfo, type ReactNode } from "react";

interface Props {
  /** Changing this key (workspace / document location) clears a previous failure. */
  resetKey: string;
  title?: string;
  onReturnToChat?: () => void;
  children?: ReactNode;
}

interface State {
  error?: Error;
  /** Bumped by "重试当前工作区" to remount the children. */
  attempt: number;
  seenKey: string;
}

/** Contains a failure in one workspace so conversations and SSH sessions stay alive. */
export class WorkspaceErrorBoundary extends Component<Props, State> {
  state: State = { attempt: 0, seenKey: this.props.resetKey };

  static getDerivedStateFromError(error: unknown): Partial<State> {
    return { error: error instanceof Error ? error : new Error(String(error)) };
  }

  static getDerivedStateFromProps(props: Props, state: State): Partial<State> | null {
    if (props.resetKey === state.seenKey) return null;
    return { seenKey: props.resetKey, error: undefined, attempt: 0 };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error(`[workspace:${this.props.resetKey}]`, error, info.componentStack);
  }

  private retry = () => this.setState((state) => ({ error: undefined, attempt: state.attempt + 1 }));

  render() {
    const { error, attempt } = this.state;
    if (!error) return <div key={attempt} className="workspace-boundary-content" style={{ display: "contents" }}>{this.props.children}</div>;
    return (
      <div className="workspace-empty-state workspace-error-boundary" role="alert">
        <h2>{this.props.title ? `${this.props.title}遇到问题` : "当前工作区遇到问题"}</h2>
        <p>该工作区发生了意外错误，其他工作区、对话和终端会话不受影响。</p>
        <pre style={{ maxWidth: "min(640px, 90%)", whiteSpace: "pre-wrap", overflowWrap: "anywhere", fontSize: 12, opacity: 0.75 }}>
          {error.message || String(error)}
        </pre>
        <div style={{ display: "flex", gap: 8, justifyContent: "center" }}>
          <button className="button primary-button" type="button" onClick={this.retry}>
            重试当前工作区
          </button>
          {this.props.onReturnToChat && (
            <button className="button" type="button" onClick={this.props.onReturnToChat}>
              返回对话
            </button>
          )}
        </div>
      </div>
    );
  }
}
