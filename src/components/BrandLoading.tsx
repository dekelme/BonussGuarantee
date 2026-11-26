/** Shared loading identity; the static HTML boot screen uses the same stylesheet. */
export function BrandLoading({ full = false }: { full?: boolean }) {
  return (
    <div
      className={`brand-loading${full ? ' brand-loading-full' : ''}`}
      role="status"
      aria-live="polite"
      dir="rtl"
    >
      <img className="bonuss-logo brand-loading-logo" src="/bonuss-logo.png" alt="א.ר.א.ב. בונוס" />
      <span className="brand-loading-title">ניהול ערבויות</span>
      <div className="brand-loading-track" aria-hidden="true">
        <span />
      </div>
      <span className="brand-loading-caption">טוענים את סביבת העבודה שלך…</span>
    </div>
  );
}
