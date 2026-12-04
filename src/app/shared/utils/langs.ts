/**
 * SUPPORTED_LANGS is the single source of truth for available languages.
 * To add a new language, add a new entry here — the rest of the app adapts automatically.
 */
export const SUPPORTED_LANGS = [
  { code: 'pt', label: 'Português 🇵🇹' },
  { code: 'en', label: 'English 🇬🇧' },
] as const;

export type Lang = (typeof SUPPORTED_LANGS)[number]['code'];
