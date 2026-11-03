import { useState, type ReactNode } from 'react';
import { isNetworkPath } from '../../shared/domain';

/** Browser security blocks direct file shares: show a selectable, copyable path. */
export function ResourceReference({
  reference,
  children,
  className,
}: {
  reference: string;
  children: ReactNode;
  className?: string;
}) {
  const [message, setMessage] = useState('');
  if (
    !isNetworkPath(reference) &&
    (/^https:\/\//i.test(reference) || reference.startsWith('/api/documents/'))
  )
    return (
      <a className={className} href={reference} target="_blank" rel="noopener noreferrer">
        {children}
      </a>
    );
  if (!isNetworkPath(reference))
    return (
      <span className={className}>
        {children} <code dir="ltr">{reference}</code>
      </span>
    );
  return (
    <span className={className}>
      <span>{children}</span>{' '}
      <code dir="ltr" style={{ overflowWrap: 'anywhere' }}>
        {reference}
      </code>{' '}
      <button
        type="button"
        className="text-button"
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(reference);
            setMessage('הנתיב הועתק');
          } catch {
            setMessage('אפשר לסמן ולהעתיק את הנתיב ידנית');
          }
        }}
      >
        העתקת נתיב
      </button>
      {message && <small role="status">{message}</small>}
    </span>
  );
}
