import { useState, type ReactNode } from 'react';
import { isNetworkPath } from '../../shared/domain';
import { networkFileType, type NetworkFileKind } from '../../shared/network-files';

/** Browser security blocks direct file shares: show a selectable, copyable path. */
export function ResourceReference({
  reference,
  record,
  children,
  className,
}: {
  reference: string;
  record?: { kind: NetworkFileKind; id: string };
  children: ReactNode;
  className?: string;
}) {
  const [message, setMessage] = useState('');
  const isNetwork = isNetworkPath(reference);
  let href: string | undefined;
  if (isNetwork) {
    if (
      record &&
      networkFileType(reference) &&
      document.body.hasAttribute('data-office-network-files')
    )
      href = `/api/network-files/${record.kind}/${encodeURIComponent(record.id)}`;
  } else if (/^https:\/\//i.test(reference) || reference.startsWith('/api/documents/'))
    href = reference;
  if (href)
    return (
      <a
        className={className}
        href={href}
        target="_blank"
        rel="noopener noreferrer"
        title={isNetwork ? reference : undefined}
      >
        {children}
      </a>
    );
  if (!isNetwork)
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
