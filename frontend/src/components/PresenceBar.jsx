import React from 'react';
import { getInitials } from '../lib/identity.js';

const MAX_VISIBLE_AVATARS = 4;

export function PresenceBar({ peers }) {
  const visible = peers.slice(0, MAX_VISIBLE_AVATARS);
  const overflow = peers.length - visible.length;
  const countLabel = peers.length === 1 ? '1 active' : `${peers.length} active`;

  return (
    <div className="presence-bar" title={peers.map((p) => (p.isSelf ? `${p.name} (you)` : p.name)).join(', ')}>
      <div className="presence-avatars" aria-hidden="true">
        {visible.map((peer) => (
          <span
            key={peer.clientId}
            className={`presence-avatar${peer.isSelf ? ' presence-avatar--self' : ''}`}
            style={{ '--peer-color': peer.color }}
            title={peer.isSelf ? `${peer.name} (you)` : peer.name}
          >
            {getInitials(peer.name)}
          </span>
        ))}
        {overflow > 0 && <span className="presence-avatar presence-avatar--overflow">+{overflow}</span>}
      </div>
      <span className="presence-count">{countLabel}</span>
    </div>
  );
}
