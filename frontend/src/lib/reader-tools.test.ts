import { describe, expect, it } from 'vitest';
import { findSnippet } from './search';
import { annotationsMarkdown } from './exportNotes';
import { rotateRect } from './geometry';
import type { Note } from '../types';

describe('reader tools', () => {
  it('finds text across line breaks, ignoring case', () => {
    expect(findSnippet('The Quick\n  brown fox', 'quick BROWN')).toBe('The Quick brown fox');
    expect(findSnippet('abc', 'zzz')).toBeNull();
  });
  it('orders exported notes by page', () => {
    const notes = [
      { pageNumber: 9, content: 'later' },
      { pageNumber: 2, content: 'first' },
    ] as Note[];
    const md = annotationsMarkdown('T', [], notes);
    expect(md.indexOf('first')).toBeLessThan(md.indexOf('later'));
  });
});

describe('highlight geometry', () => {
  it('survives rotating there and back', () => {
    const rect = { x: 0.1, y: 0.2, w: 0.3, h: 0.05 };
    for (const deg of [0, 90, 180, 270]) {
      const back = rotateRect(rotateRect(rect, deg), -deg);
      for (const k of ['x', 'y', 'w', 'h'] as const) expect(back[k]).toBeCloseTo(rect[k]);
    }
  });
});
