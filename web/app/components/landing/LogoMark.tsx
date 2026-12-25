export default function LogoMark({
  className = "h-7 w-7",
  seasonalHat = false,
}: {
  className?: string;
  seasonalHat?: boolean;
}) {
  return (
    <svg viewBox="0 0 32 32" className={className} aria-hidden="true">
      <path
        d="M16 3.5 27.2 10v12L16 28.5 4.8 22V10z"
        fill="var(--gp-accent, #2B3AE8)"
        stroke="var(--gp-accent, #2B3AE8)"
        strokeWidth="1.2"
        strokeLinejoin="round"
      />
      <path d="M16 3.5 27.2 10 16 16.5 4.8 10z" fill="var(--gp-brand-light, #7C87F2)" />
      <path d="M16 16.5v12L27.2 22V10z" fill="var(--gp-brand-dark, #1E2BC4)" />
      <circle cx="16" cy="16.5" r="2.6" fill="#FFFFFF" />
      {seasonalHat && (
        <>
          <path d="M18 6.5C21 2 27 3.5 28.5 8.5L17.5 10.2Z" fill="#E11D48" />
          <ellipse cx="23" cy="9.5" rx="6.2" ry="1.8" transform="rotate(-9 23 9.5)" fill="#FFFFFF" />
          <circle cx="28.7" cy="8.5" r="2.1" fill="#FFFFFF" />
        </>
      )}
    </svg>
  );
}
