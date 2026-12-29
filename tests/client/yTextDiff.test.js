import { describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import {
  applyTextDiffToYText,
  computeTextDiff,
  transformSelection,
} from '../../src/client/lib/yTextDiff.js';

describe('computeTextDiff', () => {
  it('returns null for identical strings', () => {
    expect(computeTextDiff('hello', 'hello')).toBeNull();
  });

  it('finds minimal insertion diff', () => {
    expect(computeTextDiff('hello world', 'hello brave world')).toEqual({
      index: 6,
      deleteCount: 0,
      insertText: 'brave ',
    });
  });

  it('finds minimal deletion diff', () => {
    expect(computeTextDiff('hello brave world', 'hello world')).toEqual({
      index: 6,
      deleteCount: 6,
      insertText: '',
    });
  });

  it('finds minimal replacement diff', () => {
    expect(computeTextDiff('cat sat', 'bat sat')).toEqual({
      index: 0,
      deleteCount: 1,
      insertText: 'b',
    });
  });
});

describe('applyTextDiffToYText', () => {
  it('merges concurrent edits without last-write-wins replacement', () => {
    const docA = new Y.Doc();
    const docB = new Y.Doc();
    const textA = docA.getText('content');
    const textB = docB.getText('content');

    textA.insert(0, 'Hello world!');
    Y.applyUpdate(docB, Y.encodeStateAsUpdate(docA));

    // Both clients make independent edits before syncing.
    applyTextDiffToYText(textA, '[A] Hello world!');
    applyTextDiffToYText(textB, 'Hello world! [B]');

    const updateA = Y.encodeStateAsUpdate(docA);
    const updateB = Y.encodeStateAsUpdate(docB);
    Y.applyUpdate(docA, updateB);
    Y.applyUpdate(docB, updateA);

    expect(textA.toString()).toBe('[A] Hello world! [B]');
    expect(textB.toString()).toBe('[A] Hello world! [B]');
  });
});

describe('transformSelection', () => {
  it('shifts caret right when remote text is inserted before it', () => {
    const delta = [{ retain: 1 }, { insert: 'XX' }];
    expect(transformSelection(5, 5, delta, 8)).toEqual({ start: 7, end: 7 });
  });

  it('shifts caret left when remote text is deleted before it', () => {
    const delta = [{ retain: 1 }, { delete: 2 }];
    expect(transformSelection(5, 7, delta, 6)).toEqual({ start: 3, end: 5 });
  });

  it('handles mixed insert and delete deltas accurately', () => {
    // "abcdef" -> "aXXbcef", cursor at 5 ('f') -> 6 ('f')
    const delta = [{ retain: 1 }, { insert: 'XX' }, { retain: 2 }, { delete: 1 }];
    expect(transformSelection(5, 5, delta, 7)).toEqual({ start: 6, end: 6 });
  });
});
