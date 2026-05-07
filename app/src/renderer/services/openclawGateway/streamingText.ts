type TextStreamMode = 'unknown' | 'delta' | 'snapshot';

const computeSuffixPrefixOverlap = (left: string, right: string): number => {
  const leftProbe = left.slice(-256);
  const rightProbe = right.slice(0, 256);
  const maxOverlap = Math.min(leftProbe.length, rightProbe.length);
  for (let size = maxOverlap; size > 0; size -= 1) {
    if (leftProbe.slice(-size) === rightProbe.slice(0, size)) return size;
  }
  return 0;
};

export const mergeStreamingText = (
  previousText: string,
  incomingText: string,
  mode: TextStreamMode,
): { text: string; mode: TextStreamMode } => {
  if (!incomingText) return { text: previousText, mode };
  if (!previousText) return { text: incomingText, mode };
  if (incomingText === previousText) return { text: previousText, mode };

  if (mode === 'snapshot') {
    if (previousText.startsWith(incomingText) && incomingText.length < previousText.length) {
      return { text: previousText, mode };
    }
    return { text: incomingText, mode };
  }

  if (mode === 'delta') {
    if (incomingText.startsWith(previousText)) return { text: incomingText, mode: 'snapshot' };
    const overlap = computeSuffixPrefixOverlap(previousText, incomingText);
    return { text: previousText + incomingText.slice(overlap), mode };
  }

  if (incomingText.startsWith(previousText)) return { text: incomingText, mode: 'snapshot' };
  if (previousText.startsWith(incomingText)) return { text: previousText, mode: 'snapshot' };
  if (incomingText.includes(previousText) && incomingText.length > previousText.length) {
    return { text: incomingText, mode: 'snapshot' };
  }

  const overlap = computeSuffixPrefixOverlap(previousText, incomingText);
  if (overlap > 0) return { text: previousText + incomingText.slice(overlap), mode: 'delta' };

  return { text: previousText + incomingText, mode: 'delta' };
};

