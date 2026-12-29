import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowRight, Database, Link2, ShieldCheck, Zap } from 'lucide-react';
import { createRoom } from '../lib/api.js';

export function HomePage() {
  const navigate = useNavigate();
  const [title, setTitle] = useState('');
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState('');

  const handleCreateRoom = async (event) => {
    event.preventDefault();
    if (creating) return;

    setCreating(true);
    setError('');
    try {
      const room = await createRoom({ title });
      navigate(`/room/${room.roomId}`, { state: { serverUrl: room.url } });
    } catch (err) {
      setError(err?.message || 'Unable to create a room right now. Check that the backend and MongoDB are running.');
      setCreating(false);
    }
  };

  return (
    <main className="home-shell">
      <div className="home-glow" aria-hidden="true" />

      <header className="home-header">
        <div className="brand-mark">
          <span className="brand-mark__icon" aria-hidden="true">
            <Link2 size={18} strokeWidth={2.2} />
          </span>
          <span className="brand-mark__text">Collab Rooms</span>
        </div>
        <span className="badge-subtle">No account required</span>
      </header>

      <section className="home-hero">
        <h1 className="home-title">
          Instant shared text,
          <br />
          <span className="home-title__accent">secured by a link.</span>
        </h1>
        <p className="home-subtitle">
          Create a private, unguessable room URL and edit plain text together in real time.
          Changes merge conflict-free with Yjs and persist directly to MongoDB.
        </p>

        <form className="create-card" onSubmit={handleCreateRoom}>
          <label className="sr-only" htmlFor="room-title-input">
            Optional room title
          </label>
          <input
            id="room-title-input"
            type="text"
            className="create-card__input"
            placeholder="Optional room title (e.g. Sprint notes)"
            value={title}
            maxLength={120}
            onChange={(e) => setTitle(e.target.value)}
            disabled={creating}
            autoComplete="off"
          />
          <button type="submit" className="btn btn--primary create-card__submit" disabled={creating}>
            <span>{creating ? 'Creating…' : 'New room'}</span>
            <ArrowRight size={16} />
          </button>
        </form>

        {error && (
          <div className="inline-alert inline-alert--error" role="alert">
            {error}
          </div>
        )}

        <div className="feature-grid">
          <article className="feature-card">
            <Zap size={18} className="feature-card__icon" aria-hidden="true" />
            <h2>Conflict-free sync</h2>
            <p>Character-level Yjs CRDT merges let multiple browsers type simultaneously without overwriting each other.</p>
          </article>
          <article className="feature-card">
            <Database size={18} className="feature-card__icon" aria-hidden="true" />
            <h2>Durable persistence</h2>
            <p>Binary Yjs document state is stored in MongoDB so content survives closed tabs and backend restarts.</p>
          </article>
          <article className="feature-card">
            <ShieldCheck size={18} className="feature-card__icon" aria-hidden="true" />
            <h2>Capability links</h2>
            <p>192-bit random room IDs are validated on every HTTP and WebSocket request. Unknown URLs never auto-create rooms.</p>
          </article>
        </div>
      </section>

      <footer className="home-footer">
        <p>
          Share the generated URL only with collaborators you trust. For access from anywhere on the internet,
          deploy behind HTTPS/WSS with a public hostname.
        </p>
      </footer>
    </main>
  );
}
