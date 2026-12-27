// Pin the runtime and models together: the TinyASR C ABI is version-specific.
export const REVISION = '39021c5372df3d311c9968583c60331e03ab097b';
export const BASE = `https://raw.githubusercontent.com/dkaraush/tinyasr/${REVISION}/`;
export const languages = [
  { code: 'en', name: 'English', file: 'en-ru-uk', bytes: 33400935 },
  { code: 'ru', name: 'Russian', file: 'en-ru-uk', bytes: 33400935 },
  { code: 'uk', name: 'Ukrainian', file: 'en-ru-uk', bytes: 33400935 },
  { code: 'es', name: 'Spanish', file: 'en-es-it-pt', bytes: 32201841 },
  { code: 'it', name: 'Italian', file: 'en-es-it-pt', bytes: 32201841 },
  { code: 'pt', name: 'Portuguese', file: 'en-es-it-pt', bytes: 32201841 },
  { code: 'fr', name: 'French', file: 'fr-de', bytes: 32274593 },
  { code: 'de', name: 'German', file: 'fr-de', bytes: 32274593 },
] as const;
export type Language = typeof languages[number];
// Separate from the app service worker's release caches; survives app updates.
export const cachePrefix = () => `mdpad-dictation:${new URL(import.meta.env.BASE_URL, location.href).href}:`;
export const cacheName = () => cachePrefix() + REVISION;
