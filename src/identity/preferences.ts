import { z } from 'zod';

export const palettes = [
  { id: 'violet', name: 'بنفش نئون', main: '#7c5cfa', section: '#22d3ee' },
  { id: 'indigo', name: 'نیلی', main: '#4f46e5', section: '#a78bfa' },
  { id: 'electric', name: 'آبی برقی', main: '#2563eb', section: '#38bdf8' },
  { id: 'cyan', name: 'فیروزه‌ای', main: '#0891b2', section: '#67e8f9' },
  { id: 'ocean', name: 'اقیانوسی', main: '#0f766e', section: '#5eead4' },
  { id: 'navy', name: 'سرمه‌ای', main: '#1e3a8a', section: '#60a5fa' },
  { id: 'magenta', name: 'سرخابی', main: '#c026d3', section: '#f0abfc' },
  { id: 'pink', name: 'صورتی نئون', main: '#db2777', section: '#f472b6' },
  { id: 'lilac', name: 'یاسی', main: '#8b5cf6', section: '#f0abfc' },
  { id: 'lajevard', name: 'لاجوردی', main: '#3b5bdb', section: '#e879f9' },
] as const;
export const hexColor = z.string().regex(/^#[0-9a-f]{6}$/i).transform((value) => value.toLowerCase());
export const preferenceSchema = z.object({
  profile: z.enum(['simple', 'advanced', 'professional']),
  appearance: z.enum(['light', 'dark']),
  preset: z.enum(palettes.map((palette) => palette.id)),
  colors: z.object({ menu: hexColor.optional(), button: hexColor.optional(), section: hexColor.optional(), bg: hexColor.optional() }).strict(),
}).strict();
export type Preferences = z.infer<typeof preferenceSchema>;
export const defaultPreferences: Preferences = { profile: 'advanced', appearance: 'light', preset: 'violet', colors: {} };
export const semanticColors = Object.freeze({ alarm: '#f97316', warning: '#eab308', success: '#16a34a', error: '#dc2626', disabled: '#9ca3af' });

function rgb(hex: string) { return [1, 3, 5].map((offset) => Number.parseInt(hex.slice(offset, offset + 2), 16)); }
export function contrast(one: string, two: string): number {
  const luminance = (color: string) => rgb(color).map((part) => part / 255)
    .map((part) => part <= 0.04045 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4)
    .reduce((sum, part, index) => sum + part * [0.2126, 0.7152, 0.0722][index]!, 0);
  const [low, high] = [luminance(one), luminance(two)].sort((a, b) => a - b);
  return (high! + 0.05) / (low! + 0.05);
}
function ink(background: string) { return contrast(background, '#ffffff') > contrast(background, '#000000') ? '#ffffff' : '#000000'; }
function tint(base: string, color: string, fraction: number) {
  const target = rgb(color);
  return `#${rgb(base).map((part, index) => Math.round(part * (1 - fraction) + target[index]! * fraction).toString(16).padStart(2, '0')).join('')}`;
}
export function themeTokens(input: Preferences) {
  const preferences = preferenceSchema.parse(input);
  const palette = palettes.find((item) => item.id === preferences.preset)!;
  const colors = { menu: preferences.colors.menu ?? palette.main, button: preferences.colors.button ?? palette.main,
    section: preferences.colors.section ?? palette.section, bg: preferences.colors.bg ?? palette.main };
  const dark = preferences.appearance === 'dark';
  const surface = dark ? '#211e35' : '#ffffff';
  let link = colors.button;
  for (let step = 1; contrast(link, surface) < 4.5 && step <= 20; step++) link = tint(colors.button, ink(surface), step / 20);
  return {
    '--background': tint(dark ? '#141225' : '#faf9fd', colors.bg, dark ? 0.07 : 0.04),
    '--surface': surface, '--text': dark ? '#f5f3ff' : '#19152f', '--link': link,
    '--muted': dark ? '#c5bfd9' : '#625d78', '--border': dark ? '#514963' : '#dedbea',
    '--accent': colors.button, '--button-ink': ink(colors.button), '--menu-accent': colors.menu,
    '--menu-ink': ink(colors.menu), '--section-accent': colors.section,
  };
}
export function buttonColors(preferences: Preferences, publishedFormColor?: string) {
  const background = publishedFormColor ? hexColor.parse(publishedFormColor) : themeTokens(preferences)['--accent'];
  return { background, color: ink(background) };
}
