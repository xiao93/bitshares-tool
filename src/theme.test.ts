import { describe, expect, it } from 'vitest';
import { resolveTheme } from './theme.tsx';

describe('theme', () => {
  it('follows the computer until the user chooses', () => {
    expect(resolveTheme(null, false)).toBe('day');
    expect(resolveTheme(null, true)).toBe('night');
  });

  it('keeps a manual choice over the system preference', () => {
    expect(resolveTheme('night', false)).toBe('night');
    expect(resolveTheme('day', true)).toBe('day');
  });
});
