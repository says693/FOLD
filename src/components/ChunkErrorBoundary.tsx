import { Component, Fragment, type ReactNode } from 'react';

export class ChunkErrorBoundary extends Component<
  { resetKey: string; children: ReactNode; onRetry?: () => void },
  { error: Error | null }
> {
  state: { error: Error | null } = { error: null };
  private retryNonce = 0;

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  componentDidUpdate(previousProps: { resetKey: string; children: ReactNode; onRetry?: () => void }) {
    if (previousProps.resetKey !== this.props.resetKey && this.state.error) {
      this.retry();
    }
  }

  private retry = () => {
    this.retryNonce += 1;
    this.setState({ error: null });
    this.props.onRetry?.();
  };

  render() {
    if (this.state.error) {
      return (
        <div className="empty-state" role="alert">
          <div className="empty-title">页面模块加载未完成</div>
          <div className="empty-copy">本地学习数据安全无损；可能是网络波动或缓存更新所致。</div>
          <div className="empty-actions">
            <button type="button" className="btn btn-primary" onClick={this.retry}>
              重试加载
            </button>
            <button type="button" className="btn btn-ghost" onClick={() => window.location.reload()}>
              刷新页面
            </button>
          </div>
        </div>
      );
    }

    return <Fragment key={this.retryNonce}>{this.props.children}</Fragment>;
  }
}
