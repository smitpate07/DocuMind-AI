export function LogoMark({ className = "h-7 w-7" }: { className?: string }) {
  return (
    <svg viewBox="0 0 32 32" className={className} aria-hidden="true">
      <path d="M11 7h8l5 5v13a1 1 0 0 1-1 1H11a1 1 0 0 1-1-1V8a1 1 0 0 1 1-1z" fill="none" stroke="var(--primary)" strokeWidth="1.6" />
      <path d="M19 7v5h5" fill="none" stroke="var(--primary)" strokeWidth="1.2" opacity="0.6" />
      <circle cx="14" cy="15" r="1.6" fill="var(--primary)" />
      <circle cx="19" cy="18" r="1.6" fill="var(--accent)" />
      <circle cx="14" cy="21" r="1.6" fill="var(--primary)" />
      <path d="M14 15l5 3-5 3" fill="none" stroke="var(--primary)" strokeWidth="1" opacity="0.7" />
    </svg>
  );
}
