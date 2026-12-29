export const LOCAL_EDIT_ORIGIN = 'local-textarea-edit';

/**
 * Computes a single minimal splice diff between two strings using common prefix/suffix.
 * Returns null if strings are identical.
 */
export function computeTextDiff(previous, next) {
  if (previous === next) return null;

  const prevLen = previous.length;
  const nextLen = next.length;
  const minLen = Math.min(prevLen, nextLen);

  let prefix = 0;
  while (prefix < minLen && previous.charCodeAt(prefix) === next.charCodeAt(prefix)) {
    prefix += 1;
  }

  let suffix = 0;
  while (
    suffix < minLen - prefix &&
    previous.charCodeAt(prevLen - 1 - suffix) === next.charCodeAt(nextLen - 1 - suffix)
  ) {
    suffix += 1;
  }

  const deleteCount = prevLen - prefix - suffix;
  const insertText = next.slice(prefix, nextLen - suffix);

  return { index: prefix, deleteCount, insertText };
}

/**
 * Applies a minimal CRDT insert/delete transaction to a Y.Text instead of replacing all text.
 */
export function applyTextDiffToYText(ytext, nextValue, origin = LOCAL_EDIT_ORIGIN) {
  const previous = ytext.toString();
  const diff = computeTextDiff(previous, nextValue);
  if (!diff) return false;

  const apply = () => {
    if (diff.deleteCount > 0) {
      ytext.delete(diff.index, diff.deleteCount);
    }
    if (diff.insertText.length > 0) {
      ytext.insert(diff.index, diff.insertText);
    }
  };

  if (ytext.doc) {
    ytext.doc.transact(apply, origin);
  } else {
    apply();
  }
  return true;
}

/**
 * Transforms a single caret position through a Quill-style Y.Text delta array.
 */
export function transformOffset(offset, delta) {
  let cursor = offset;
  let pos = 0;

  for (const op of delta) {
    if (typeof op.retain === 'number') {
      pos += op.retain;
      continue;
    }

    if (typeof op.insert === 'string') {
      const insertLen = op.insert.length;
      if (pos < cursor) {
        cursor += insertLen;
      }
      pos += insertLen;
      continue;
    }

    if (typeof op.delete === 'number') {
      const deleteLen = op.delete;
      if (pos < cursor) {
        const deletedBeforeCursor = Math.min(deleteLen, cursor - pos);
        cursor -= deletedBeforeCursor;
      }
      // Deletion does not advance `pos` because remaining characters shift left.
    }
  }

  return Math.max(0, cursor);
}

/**
 * Transforms a textarea selection range through a Y.Text delta and clamps to the new length.
 */
export function transformSelection(selectionStart, selectionEnd, delta, newLength) {
  const nextStart = Math.min(transformOffset(selectionStart, delta), newLength);
  const nextEnd = Math.min(transformOffset(selectionEnd, delta), newLength);
  return {
    start: nextStart,
    end: Math.max(nextStart, nextEnd),
  };
}
