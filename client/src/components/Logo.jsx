export default function Logo({ size = 28 }) {
  return (
    <svg className="logo-mark" viewBox="0 0 28 28" fill="none" width={size} height={size} aria-hidden="true">
      <rect width="28" height="28" rx="6" fill="var(--accent)" />
      <path d="M7 20V12l5-4v12M16 20V8l5-4v16" stroke="var(--on-accent)" strokeWidth="2" strokeLinecap="round" />
    </svg>
  );
}
