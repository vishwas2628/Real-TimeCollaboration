const STORAGE_KEY = 'collab-rooms-identity-v1';

const ADJECTIVES = [
  'Amber',
  'Azure',
  'Calm',
  'Cobalt',
  'Crisp',
  'Dusk',
  'Echo',
  'Ember',
  'Indigo',
  'Jade',
  'Lunar',
  'Moss',
  'Nova',
  'Silver',
  'Slate',
  'Solar',
];

const NOUNS = [
  'Badger',
  'Comet',
  'Falcon',
  'Finch',
  'Fox',
  'Heron',
  'Lynx',
  'Otter',
  'Owl',
  'Panda',
  'Pine',
  'Raven',
  'Robin',
  'Seal',
  'Swift',
  'Wren',
];

const COLORS = [
  '#38bdf8',
  '#818cf8',
  '#34d399',
  '#fbbf24',
  '#fb7185',
  '#a78bfa',
  '#2dd4bf',
  '#f97316',
];

function randomInt(max) {
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    const buffer = new Uint32Array(1);
    crypto.getRandomValues(buffer);
    return buffer[0] % max;
  }
  return Math.floor(Math.random() * max);
}

export function createAnonymousIdentity() {
  const adjective = ADJECTIVES[randomInt(ADJECTIVES.length)];
  const noun = NOUNS[randomInt(NOUNS.length)];
  const color = COLORS[randomInt(COLORS.length)];
  return { name: `${adjective} ${noun}`, color };
}

export function loadIdentity() {
  try {
    const raw = window.sessionStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed.name === 'string' && parsed.name.trim() && typeof parsed.color === 'string') {
        return { name: parsed.name.trim().slice(0, 32), color: parsed.color };
      }
    }
  } catch {
    // Ignore storage errors (e.g. private mode).
  }

  const identity = createAnonymousIdentity();
  saveIdentity(identity);
  return identity;
}

export function saveIdentity(identity) {
  try {
    window.sessionStorage.setItem(STORAGE_KEY, JSON.stringify(identity));
  } catch {
    // Ignore storage errors.
  }
}

export function getInitials(name) {
  if (!name) return '?';
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
}
