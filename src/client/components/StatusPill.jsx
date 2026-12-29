import React from 'react';

export function StatusPill({ status, isSynced, saveStatus = 'saved', saveReason = null }) {
  let variant = 'connecting';
  let label = 'Connecting…';

  if (status === 'connected' && isSynced) {
    if (saveStatus === 'error') {
      variant = 'offline';
      if (saveReason === 'room-size-limit') {
        label = 'Not saved · Too large';
      } else if (saveReason === 'room-expired') {
        label = 'Not saved · Expired';
      } else {
        label = 'Not saved';
      }
    } else if (saveStatus === 'saving') {
      variant = 'syncing';
      label = 'Saving…';
    } else {
      variant = 'synced';
      label = 'Live · Saved';
    }
  } else if (status === 'connected' && !isSynced) {
    variant = 'syncing';
    label = 'Syncing…';
  } else if (status === 'disconnected') {
    variant = 'offline';
    label = saveStatus === 'error' ? 'Offline · Not saved' : 'Reconnecting…';
  }

  return (
    <span className={`status-pill status-pill--${variant}`} role="status" aria-live="polite">
      <span className="status-pill__dot" aria-hidden="true" />
      <span>{label}</span>
    </span>
  );
}
