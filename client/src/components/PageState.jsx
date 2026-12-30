/** Loading or empty text, or an error with a way to try again. */
export default function PageState({ error, onRetry, children }) {
  if (error) {
    return (
      <div className="page-state" role="alert">
        <p>{error}</p>
        <button type="button" className="btn" onClick={onRetry}>Try again</button>
      </div>
    );
  }
  return <div className="page-state" role="status">{children}</div>;
}
