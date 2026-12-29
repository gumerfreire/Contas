/** Stable palette for categories, derived from the category id (same on every device). */
const PALETTE = [
  '#0d9488',
  '#f59e0b',
  '#6366f1',
  '#ef4444',
  '#10b981',
  '#ec4899',
  '#3b82f6',
  '#8b5cf6',
  '#f97316',
  '#64748b',
  '#14b8a6',
  '#ca8a04',
];

export const OTHER_COLOR = '#94a3b8';

export function colorForId(id: string): string {
  let hash = 0;
  for (let i = 0; i < id.length; i++) {
    hash = (hash * 31 + id.charCodeAt(i)) >>> 0;
  }
  return PALETTE[hash % PALETTE.length] ?? OTHER_COLOR;
}
