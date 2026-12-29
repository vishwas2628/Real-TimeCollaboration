import { useCallback, useEffect, useRef, useState } from 'react';
import { HocuspocusProvider } from '@hocuspocus/provider';
import * as Y from 'yjs';
import { fetchRoomMeta } from '../lib/api.js';
import { getWebSocketUrl } from '../lib/config.js';
import { loadIdentity, saveIdentity } from '../lib/identity.js';
import { isValidRoomId } from '../lib/roomId.js';
import { applyTextDiffToYText, LOCAL_EDIT_ORIGIN } from '../lib/yTextDiff.js';

function collectPeers(awareness, localClientId) {
  if (!awareness) return [];
  const list = [];
  awareness.getStates().forEach((state, clientId) => {
    const user = state?.user;
    if (!user || typeof user.name !== 'string') return;
    list.push({
      clientId,
      name: user.name,
      color: typeof user.color === 'string' ? user.color : '#38bdf8',
      isSelf: clientId === localClientId,
    });
  });

  // Put self first, then sort others alphabetically for stable chip ordering.
  list.sort((a, b) => {
    if (a.isSelf !== b.isSelf) return a.isSelf ? -1 : 1;
    return a.name.localeCompare(b.name);
  });
  return list;
}

export function useRoomCollaboration(roomId, { onRemoteContentDelta } = {}) {
  const [phase, setPhase] = useState('checking'); // checking | ready | invalid | not-found | error
  const [errorMessage, setErrorMessage] = useState('');
  const [roomMeta, setRoomMeta] = useState(null);
  const [content, setContent] = useState('');
  const [title, setTitle] = useState('');
  const [connectionStatus, setConnectionStatus] = useState('connecting');
  const [isSynced, setIsSynced] = useState(false);
  const [peers, setPeers] = useState([]);
  const [identity, setIdentity] = useState(() => loadIdentity());

  const docRef = useRef(null);
  const providerRef = useRef(null);
  const yContentRef = useRef(null);
  const yTitleRef = useRef(null);
  const identityRef = useRef(identity);
  const remoteDeltaCallbackRef = useRef(onRemoteContentDelta);

  identityRef.current = identity;
  remoteDeltaCallbackRef.current = onRemoteContentDelta;

  useEffect(() => {
    let cancelled = false;
    const abortController = new AbortController();

    setErrorMessage('');
    setRoomMeta(null);
    setContent('');
    setTitle('');
    setPeers([]);
    setIsSynced(false);
    setConnectionStatus('connecting');

    if (!isValidRoomId(roomId)) {
      setPhase('invalid');
      setErrorMessage('This room URL is malformed or incomplete.');
      return undefined;
    }

    setPhase('checking');

    fetchRoomMeta(roomId, { signal: abortController.signal })
      .then((meta) => {
        if (cancelled) return;
        setRoomMeta(meta);

        const ydoc = new Y.Doc();
        const yContent = ydoc.getText('content');
        const yTitle = ydoc.getText('title');
        docRef.current = ydoc;
        yContentRef.current = yContent;
        yTitleRef.current = yTitle;

        const handleContentObserve = (event, transaction) => {
          const nextValue = yContent.toString();
          setContent(nextValue);

          if (transaction.origin !== LOCAL_EDIT_ORIGIN && remoteDeltaCallbackRef.current) {
            remoteDeltaCallbackRef.current(event.changes.delta, nextValue.length);
          }
        };

        const handleTitleObserve = () => {
          setTitle(yTitle.toString());
        };

        yContent.observe(handleContentObserve);
        yTitle.observe(handleTitleObserve);

        const provider = new HocuspocusProvider({
          url: getWebSocketUrl(),
          name: roomId,
          document: ydoc,
          token: () => roomId,
          onStatus: ({ status }) => {
            if (!cancelled) setConnectionStatus(status);
          },
          onSynced: ({ state }) => {
            if (!cancelled) setIsSynced(Boolean(state));
          },
          onAuthenticationFailed: ({ reason }) => {
            if (cancelled) return;
            setPhase(reason === 'invalid-room-id' ? 'invalid' : 'not-found');
            setErrorMessage(
              reason === 'invalid-room-id'
                ? 'This room URL is malformed or incomplete.'
                : 'This room does not exist or is no longer accessible.'
            );
            provider.disconnect();
          },
          onAwarenessChange: () => {
            if (cancelled) return;
            setPeers(collectPeers(provider.awareness, ydoc.clientID));
          },
        });

        providerRef.current = provider;
        provider.setAwarenessField('user', identityRef.current);
        setPeers(collectPeers(provider.awareness, ydoc.clientID));
        setPhase('ready');
      })
      .catch((error) => {
        if (cancelled || error?.name === 'AbortError') return;
        if (error?.status === 400) {
          setPhase('invalid');
          setErrorMessage('This room URL is malformed or incomplete.');
        } else if (error?.status === 404) {
          setPhase('not-found');
          setErrorMessage('Room not found. Visiting an unknown URL never creates a room.');
        } else {
          setPhase('error');
          setErrorMessage(error?.message || 'Unable to connect to the collaboration server.');
        }
      });

    return () => {
      cancelled = true;
      abortController.abort();
      if (providerRef.current) {
        providerRef.current.destroy();
        providerRef.current = null;
      }
      if (docRef.current) {
        docRef.current.destroy();
        docRef.current = null;
      }
      yContentRef.current = null;
      yTitleRef.current = null;
    };
  }, [roomId]);

  const updateContent = useCallback((nextValue) => {
    const yContent = yContentRef.current;
    if (!yContent) return;
    applyTextDiffToYText(yContent, nextValue, LOCAL_EDIT_ORIGIN);
  }, []);

  const updateTitle = useCallback((nextValue) => {
    const yTitle = yTitleRef.current;
    if (!yTitle) return;
    const bounded = nextValue.replace(/[\r\n]/g, ' ').slice(0, 120);
    applyTextDiffToYText(yTitle, bounded, LOCAL_EDIT_ORIGIN);
  }, []);

  const updateDisplayName = useCallback((rawName) => {
    const cleaned = rawName.replace(/\s+/g, ' ').trim().slice(0, 32);
    if (!cleaned) return;
    const nextIdentity = { ...identityRef.current, name: cleaned };
    identityRef.current = nextIdentity;
    saveIdentity(nextIdentity);
    setIdentity(nextIdentity);
    if (providerRef.current) {
      providerRef.current.setAwarenessField('user', nextIdentity);
    }
  }, []);

  return {
    phase,
    errorMessage,
    roomMeta,
    content,
    title,
    connectionStatus,
    isSynced,
    peers,
    identity,
    updateContent,
    updateTitle,
    updateDisplayName,
  };
}
