import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { AppRoutes } from '../../src/client/App.jsx';
import { StatusPill } from '../../src/client/components/StatusPill.jsx';

vi.mock('@hocuspocus/provider', () => ({
  HocuspocusProvider: class MockHocuspocusProvider {
    constructor(options) {
      this.awareness = {
        getStates: () => new Map(),
      };
      options.onStatus?.({ status: 'connected' });
      options.onSynced?.({ state: true });
    }
    setAwarenessField() {}
    disconnect() {}
    destroy() {}
  },
}));

describe('Collab Rooms anonymous routing and UI', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('renders anonymous home page with room creation and no login or signup UI', () => {
    render(
      <MemoryRouter initialEntries={['/']}>
        <AppRoutes />
      </MemoryRouter>
    );

    expect(screen.getByRole('heading', { name: /instant shared text/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /new room/i })).toBeInTheDocument();
    expect(screen.queryByText(/login/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/sign up/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/register/i)).not.toBeInTheDocument();
  });

  it('rejects malformed room links without calling the backend API', () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');

    render(
      <MemoryRouter initialEntries={['/room/invalid-id']}>
        <AppRoutes />
      </MemoryRouter>
    );

    expect(screen.getByRole('heading', { name: /invalid room link/i })).toBeInTheDocument();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('shows room not found for unknown valid-format room IDs', async () => {
    const unknownId = 'A'.repeat(32);
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(JSON.stringify({ error: 'Room not found.' }), {
        status: 404,
        headers: { 'Content-Type': 'application/json' },
      })
    );

    render(
      <MemoryRouter initialEntries={[`/room/${unknownId}`]}>
        <AppRoutes />
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: /room not found/i })).toBeInTheDocument();
    });
    expect(screen.getByText(/never creates a room/i)).toBeInTheDocument();
  });

  it('renders not found page for retired legacy /login route', () => {
    render(
      <MemoryRouter initialEntries={['/login']}>
        <AppRoutes />
      </MemoryRouter>
    );

    expect(screen.getByRole('heading', { name: /page not found/i })).toBeInTheDocument();
  });

  it('shows a clear error when creating a new room fails from the editor page', async () => {
    const roomId = 'B'.repeat(32);
    vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ roomId, title: 'Notes', url: null, maxRoomBytes: 2048 }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ error: 'Too many rooms created. Please wait a moment.' }), {
          status: 429,
          headers: { 'Content-Type': 'application/json' },
        })
      );

    const unhandled = vi.fn();
    window.addEventListener('unhandledrejection', unhandled);
    try {
      render(
        <MemoryRouter initialEntries={[`/room/${roomId}`]}>
          <AppRoutes />
        </MemoryRouter>
      );

      await waitFor(() => {
        expect(screen.getByRole('textbox', { name: /collaborative plain-text editor/i })).toBeInTheDocument();
      });

      fireEvent.click(screen.getByRole('button', { name: /\+ new room/i }));

      await waitFor(() => {
        expect(screen.getByRole('alert')).toHaveTextContent(/too many rooms created/i);
      });
      expect(unhandled).not.toHaveBeenCalled();

      fireEvent.click(screen.getByRole('button', { name: /dismiss error/i }));
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    } finally {
      window.removeEventListener('unhandledrejection', unhandled);
    }
  });

  it('shows a clear error when creating a new room fails from the room-not-found screen', async () => {
    const unknownId = 'C'.repeat(32);
    vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ error: 'Room not found.' }), {
          status: 404,
          headers: { 'Content-Type': 'application/json' },
        })
      )
      .mockRejectedValueOnce(new Error('Network offline'));

    const unhandled = vi.fn();
    window.addEventListener('unhandledrejection', unhandled);
    try {
      render(
        <MemoryRouter initialEntries={[`/room/${unknownId}`]}>
          <AppRoutes />
        </MemoryRouter>
      );

      await waitFor(() => {
        expect(screen.getByRole('heading', { name: /room not found/i })).toBeInTheDocument();
      });

      fireEvent.click(screen.getByRole('button', { name: /create new room/i }));

      await waitFor(() => {
        expect(screen.getByRole('alert')).toHaveTextContent(/network offline/i);
      });
      expect(unhandled).not.toHaveBeenCalled();
    } finally {
      window.removeEventListener('unhandledrejection', unhandled);
    }
  });
});

describe('StatusPill save visibility', () => {
  it('shows unsaved size-limit error instead of synced when over MAX_ROOM_BYTES', () => {
    const { rerender } = render(
      <StatusPill status="connected" isSynced={true} saveStatus="error" saveReason="room-size-limit" />
    );
    expect(screen.getByRole('status')).toHaveTextContent(/not saved · too large/i);

    rerender(<StatusPill status="connected" isSynced={true} saveStatus="saving" />);
    expect(screen.getByRole('status')).toHaveTextContent(/saving/i);

    rerender(<StatusPill status="connected" isSynced={true} saveStatus="saved" />);
    expect(screen.getByRole('status')).toHaveTextContent(/live · saved/i);
  });
});
