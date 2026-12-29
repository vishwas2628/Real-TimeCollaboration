import React from 'react';

export function StatusPill({ status, isSynced }) {
  let variant = 'connecting';
  let label = 'Connecting…';

  if (status === 'connected' && isSynced) {
    variant = 'synced';
    label = 'Live · Synced';
  } else if (status === 'connected' && !isSynced) {
    variant = 'syncing';
    label = 'Syncing…';
  } else if (status === 'disconnected') {
    variant = 'offline';
    label = 'Reconnecting…';
  }

  return (
    <span className={`status-pill status-pill--${variant}`} role="status" aria-live="polite">
      <span className="status-pill__dot" aria-hidden="true" />
      <span>{label}</span>
    </span>
  );
}
