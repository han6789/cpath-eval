import { Component } from "react";
import type { ErrorInfo, ReactNode } from "react";
import { AlertCircle, RotateCcw } from "lucide-react";

type Props = { children: ReactNode; resetKey?: string };
type State = { error: Error | null };

export default class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error("页面渲染异常", error, info.componentStack);
  }

  componentDidUpdate(previous: Props) {
    if (previous.resetKey !== this.props.resetKey && this.state.error)
      this.setState({ error: null });
  }

  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="error-boundary" role="alert">
        <AlertCircle size={22} />
        <h2>页面出现意外错误</h2>
        <p>{this.state.error.message}</p>
        <p className="muted">
          你的学习数据不受影响。可以尝试重新加载该页面，或返回首页继续学习。
        </p>
        <div className="flex-row">
          <button
            className="secondary"
            onClick={() => this.setState({ error: null })}
          >
            <RotateCcw size={15} />
            重试渲染
          </button>
          <button className="secondary" onClick={() => window.location.reload()}>
            刷新页面
          </button>
        </div>
      </div>
    );
  }
}
