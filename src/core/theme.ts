export interface Theme { bg: string; ink: string; ink2: string; grid: string; axis: string; series: string[] }

/** Series colors are a colorblind-checked order; keep the order when changing values. */
export const THEMES: Record<'light' | 'dark', Theme> = {
  light: { bg: '#ffffff', ink: '#191919', ink2: '#666666', grid: '#e6e6e6', axis: '#9a9a9a', series: ['#257de0', '#f47230', '#00b894', '#f2a600', '#ee7fac', '#008a17', '#6a4ce2', '#ec4647'] },
  dark: { bg: '#191919', ink: '#efefef', ink2: '#a6a6a6', grid: '#333333', axis: '#707070', series: ['#338ced', '#e76624', '#00a888', '#d28e05', '#e24d8b', '#0aac23', '#9887ef', '#eb6263'] },
};

const HUES: Record<string, number> = { blue: 0, orange: 1, aqua: 2, teal: 2, yellow: 3, magenta: 4, pink: 4, green: 5, violet: 6, purple: 6, red: 7 };

export function resolveColor(c: string, t: Theme): string {
  if (c[0] === '@') return t.series[Number(c.slice(1))] ?? t.ink;
  const k = c.toLowerCase();
  if (Object.hasOwn(HUES, k)) return t.series[HUES[k]!]!;
  if (k === 'ink' || k === 'black') return t.ink;
  if (k === 'gray' || k === 'grey') return t.ink2;
  return /^(#[0-9a-f]{3,8}|[a-z]+)$/i.test(c) ? c : t.ink;
}
