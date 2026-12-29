import React from 'react';
import { Link } from 'react-router-dom';
import { Compass } from 'lucide-react';

export function NotFoundPage() {
  return (
    <main className="state-shell">
      <div className="state-card">
        <Compass size={28} className="state-card__icon" aria-hidden="true" />
        <h1>Page not found</h1>
        <p>The page you requested does not exist. Open a valid room link or start a new room.</p>
        <div className="state-card__actions">
          <Link to="/" className="btn btn--primary">
            Go to home
          </Link>
        </div>
      </div>
    </main>
  );
}
