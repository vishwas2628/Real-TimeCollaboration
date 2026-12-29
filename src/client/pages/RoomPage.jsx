import React, { useCallback, useMemo, useRef, useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import { AlertCircle, Check, Copy, Download, Link2, Plus, WrapText } from 'lucide-react';
import { useRoomCollaboration } from '../hooks/useRoomCollaboration.js';
import { buildShareableRoomUrl } from '../lib/config.js';
import { createRoom } from '../lib/api.js';
import { transformSelection } from '../lib/yTextDiff.js';
import { StatusPill } from '../components/StatusPill.jsx';
import { PresenceBar } from '../components/PresenceBar.jsx';

async function copyTextToClipboard(text) {
  if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
    await navigator.clipboard.writeText(text);
    return;
  }
  const textarea = document.createElement('textarea');
  textarea.value = text;
  textarea.setAttribute('readonly', '');
  textarea.style.position = 'fixed';
  textarea.style.opacity = '0';
  document.body.appendChild(textarea);
  textarea.select();
  const ok = document.execCommand('copy');
  document.body.removeChild(textarea);
  if (!ok) {
    throw new Error('Clipboard copy failed');
  }
}

function formatTextStats(text) {
  const chars = text.length;
  const words = text.trim() ? text.trim().split(/\s+/).length : 0;
  const lines = text ? text.split('\n').length : 1;
  return { chars, words, lines };
}

function safeFilename(title) {
  const cleaned = (title || 'collab-room')
    .trim()
    .replace(/[^a-zA-Z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
  return `${cleaned || 'collab-room'}.txt`;
}

export function RoomPage() {
  const { roomId } = useParams();
  const location = useLocation();
  const navigate = useNavigate();
  const textareaRef = useRef(null);
  const isComposingRef = useRef(false);

  const [copied, setCopied] = useState(false);
  const [copyError, setCopyError] = useState('');
  const [softWrap, setSoftWrap] = useState(true);
  const [editingName, setEditingName] = useState(false);
  const [nameDraft, setNameDraft] = useState('');
  const [creatingAnother, setCreatingAnother] = useState(false);
  const [createError, setCreateError] = useState('');

  const handleRemoteContentDelta = useCallback((delta, newLength) => {
    const el = textareaRef.current;
    if (!el || document.activeElement !== el) return;
    const { start, end } = transformSelection(
      el.selectionStart ?? 0,
      el.selectionEnd ?? 0,
      delta,
      newLength
    );
    window.requestAnimationFrame(() => {
      if (textareaRef.current === el && document.activeElement === el) {
        try {
          el.setSelectionRange(start, end);
        } catch {
          // Ignore if browser rejects selection range update during transition.
        }
      }
    });
  }, []);

  const {
    phase,
    errorMessage,
    roomMeta,
    content,
    title,
    connectionStatus,
    isSynced,
    saveStatus,
    saveInfo,
    peers,
    identity,
    updateContent,
    updateTitle,
    updateDisplayName,
  } = useRoomCollaboration(roomId, {
    onRemoteContentDelta: handleRemoteContentDelta,
  });

  const shareUrl = useMemo(
    () => buildShareableRoomUrl(roomId, location.state?.serverUrl || roomMeta?.url),
    [roomId, location.state?.serverUrl, roomMeta?.url]
  );

  const stats = useMemo(() => formatTextStats(content), [content]);
  const activeExpiresAt = saveInfo?.expiresAt || roomMeta?.expiresAt || null;
  const expiryHint = useMemo(() => {
    if (!activeExpiresAt) return null;
    const msLeft = new Date(activeExpiresAt).getTime() - Date.now();
    if (!Number.isFinite(msLeft)) return null;
    if (msLeft <= 0) return 'Expired';
    const minutesLeft = Math.ceil(msLeft / 60000);
    if (minutesLeft >= 60) {
      const hours = Math.round((minutesLeft / 60) * 10) / 10;
      return `Expires in ${hours}h if inactive`;
    }
    return `Expires in ${minutesLeft}m if inactive`;
  }, [activeExpiresAt]);

  const handleCopyUrl = async () => {
    setCopyError('');
    try {
      await copyTextToClipboard(shareUrl);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopyError('Could not copy automatically — select the URL from your address bar.');
      window.setTimeout(() => setCopyError(''), 3500);
    }
  };

  const handleDownload = () => {
    const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
    const objectUrl = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = objectUrl;
    link.download = safeFilename(title);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(objectUrl);
  };

  const handleNewRoom = async () => {
    if (creatingAnother) return;
    setCreateError('');
    setCreatingAnother(true);
    try {
      const room = await createRoom();
      navigate(`/room/${room.roomId}`, { state: { serverUrl: room.url } });
    } catch (err) {
      setCreateError(err?.message || 'Could not create a new room right now. Please try again.');
    } finally {
      setCreatingAnother(false);
    }
  };

  const handleContentChange = (event) => {
    if (!isComposingRef.current) {
      updateContent(event.target.value);
    }
  };

  const handleCompositionStart = () => {
    isComposingRef.current = true;
  };

  const handleCompositionEnd = (event) => {
    isComposingRef.current = false;
    updateContent(event.currentTarget.value);
  };

  const startEditingName = () => {
    setNameDraft(identity.name);
    setEditingName(true);
  };

  const commitName = () => {
    if (nameDraft.trim()) {
      updateDisplayName(nameDraft);
    }
    setEditingName(false);
  };

  if (phase === 'checking') {
    return (
      <main className="state-shell">
        <div className="state-card">
          <div className="spinner" aria-hidden="true" />
          <h1>Opening room…</h1>
          <p>Verifying the room link and establishing an encrypted sync channel.</p>
        </div>
      </main>
    );
  }

  if (phase === 'invalid' || phase === 'not-found' || phase === 'error') {
    const heading =
      phase === 'invalid'
        ? 'Invalid room link'
        : phase === 'not-found'
          ? 'Room not found'
          : 'Unable to open room';

    return (
      <main className="state-shell">
        <div className="state-card">
          <AlertCircle size={28} className="state-card__icon" aria-hidden="true" />
          <h1>{heading}</h1>
          <p>{errorMessage}</p>
          <div className="state-card__actions">
            <button type="button" className="btn btn--primary" onClick={handleNewRoom} disabled={creatingAnother}>
              <Plus size={16} />
              <span>{creatingAnother ? 'Creating…' : 'Create new room'}</span>
            </button>
            <Link to="/" className="btn btn--ghost">
              Back home
            </Link>
          </div>
          {createError && (
            <div className="inline-alert inline-alert--error state-card__error" role="alert">
              {createError}
            </div>
          )}
        </div>
      </main>
    );
  }

  return (
    <div className="editor-shell">
      <header className="editor-topbar">
        <div className="editor-topbar__left">
          <Link to="/" className="brand-link" title="Collab Rooms home">
            <span className="brand-mark__icon brand-mark__icon--sm" aria-hidden="true">
              <Link2 size={15} strokeWidth={2.2} />
            </span>
          </Link>
          <input
            type="text"
            className="title-input"
            value={title}
            onChange={(e) => updateTitle(e.target.value)}
            placeholder="Untitled room"
            aria-label="Room title"
            maxLength={120}
            autoComplete="off"
          />
        </div>

        <div className="editor-topbar__right">
          <StatusPill
            status={connectionStatus}
            isSynced={isSynced}
            saveStatus={saveStatus}
            saveReason={saveInfo?.reason}
          />
          <PresenceBar peers={peers} />

          <button
            type="button"
            className={`btn btn--ghost btn--icon${softWrap ? ' is-active' : ''}`}
            onClick={() => setSoftWrap((prev) => !prev)}
            title={softWrap ? 'Disable line wrapping' : 'Enable line wrapping'}
            aria-label="Toggle line wrapping"
            aria-pressed={softWrap}
          >
            <WrapText size={16} />
          </button>

          <button
            type="button"
            className="btn btn--ghost btn--icon"
            onClick={handleDownload}
            title="Download as plain text (.txt)"
            aria-label="Download plain text"
          >
            <Download size={16} />
          </button>

          <button
            type="button"
            className={`btn btn--primary btn--compact${copied ? ' is-copied' : ''}`}
            onClick={handleCopyUrl}
            aria-label="Copy room URL"
          >
            {copied ? <Check size={15} /> : <Copy size={15} />}
            <span>{copied ? 'Copied' : 'Copy URL'}</span>
          </button>
        </div>
      </header>

      {saveStatus === 'error' && (
        <div className="editor-banner editor-banner--save-error" role="alert">
          {saveInfo?.message || 'Changes could not be saved. Download a .txt copy to avoid losing your work.'}
        </div>
      )}

      {createError && (
        <div className="editor-banner editor-banner--dismissible" role="alert">
          <span>{createError}</span>
          <button
            type="button"
            className="editor-banner__dismiss"
            onClick={() => setCreateError('')}
            aria-label="Dismiss error"
          >
            Dismiss
          </button>
        </div>
      )}

      {copyError && (
        <div className="editor-banner" role="alert">
          {copyError}
        </div>
      )}

      <main className="editor-main">
        <div className="editor-sheet">
          <textarea
            ref={textareaRef}
            className={`editor-textarea${softWrap ? '' : ' editor-textarea--nowrap'}`}
            value={content}
            onChange={handleContentChange}
            onCompositionStart={handleCompositionStart}
            onCompositionEnd={handleCompositionEnd}
            placeholder="Start typing… Anyone with this room URL can edit alongside you in real time."
            aria-label="Collaborative plain-text editor"
            spellCheck="true"
            autoCapitalize="off"
            autoCorrect="off"
          />
        </div>
      </main>

      <footer className="editor-statusbar">
        <div className="editor-statusbar__group">
          <span>{stats.lines} {stats.lines === 1 ? 'line' : 'lines'}</span>
          <span className="sep">·</span>
          <span>{stats.words} {stats.words === 1 ? 'word' : 'words'}</span>
          <span className="sep">·</span>
          <span>{stats.chars} chars</span>
          {expiryHint && (
            <>
              <span className="sep">·</span>
              <span title={`Expires at ${new Date(activeExpiresAt).toLocaleString()}`}>{expiryHint}</span>
            </>
          )}
        </div>

        <div className="editor-statusbar__group">
          {editingName ? (
            <form
              className="identity-form"
              onSubmit={(e) => {
                e.preventDefault();
                commitName();
              }}
            >
              <input
                type="text"
                className="identity-input"
                value={nameDraft}
                onChange={(e) => setNameDraft(e.target.value)}
                onBlur={commitName}
                maxLength={32}
                aria-label="Display name"
                autoFocus
              />
            </form>
          ) : (
            <button
              type="button"
              className="identity-chip"
              onClick={startEditingName}
              title="Click to change your anonymous display name"
            >
              <span className="identity-chip__dot" style={{ backgroundColor: identity.color }} aria-hidden="true" />
              <span>{identity.name}</span>
            </button>
          )}
          <button
            type="button"
            className="statusbar-link"
            onClick={handleNewRoom}
            disabled={creatingAnother}
          >
            + New room
          </button>
        </div>
      </footer>
    </div>
  );
}
