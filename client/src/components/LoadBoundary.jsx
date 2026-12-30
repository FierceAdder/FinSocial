import { Component } from 'react';

/** Catches a page chunk that no longer exists after a new deploy; reloading fetches the new build. */
export default class LoadBoundary extends Component {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <div role="alert" style={{ padding: 48, textAlign: 'center', color: 'var(--text)' }}>
        <p style={{ marginBottom: 16 }}>This page did not load. The app may have just been updated.</p>
        <button type="button" className="btn btn-primary" onClick={() => window.location.reload()}>Reload</button>
      </div>
    );
  }
}
