import { Component } from 'react';

// How Chrome, Firefox, Safari and Vite word a page chunk that could not be loaded.
const CHUNK_ERROR = /dynamically imported module|module script|preload CSS|JavaScript MIME type/i;

export default class LoadBoundary extends Component {
  state = { error: null };

  static getDerivedStateFromError(error) {
    return { error };
  }

  componentDidUpdate(prevProps, prevState) {
    // prevState guard: the navigation that threw must not clear its own error.
    if (prevState.error && prevProps.resetKey !== this.props.resetKey) this.setState({ error: null });
  }

  render() {
    const { error } = this.state;
    if (!error) return this.props.children;
    return (
      <div role="alert" style={{ padding: 48, textAlign: 'center', color: 'var(--text)' }}>
        <p style={{ marginBottom: 16 }}>
          {CHUNK_ERROR.test(error.message)
            ? 'This page did not load. The app may have just been updated.'
            : 'Something went wrong on this page.'}
        </p>
        <button type="button" className="btn btn-primary" onClick={() => window.location.reload()}>Reload</button>
      </div>
    );
  }
}
