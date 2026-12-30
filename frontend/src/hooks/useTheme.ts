import { useCallback, useEffect, useState } from 'react';
import type { ThemeMode } from '../types';

const THEME_KEY = 'folio_theme';
const INVERT_PDF_KEY = 'folio_invert_pdf';

function initialTheme(): ThemeMode {
  try {
    const saved = localStorage.getItem(THEME_KEY);
    if (saved === 'light' || saved === 'comfort' || saved === 'dark') {
      return saved;
    }
    if (window.matchMedia('(prefers-color-scheme: dark)').matches) {
      return 'dark';
    }
  } catch {
    // ignore storage errors
  }
  return 'light';
}

function initialInvert(): boolean {
  try {
    return localStorage.getItem(INVERT_PDF_KEY) === 'true';
  } catch {
    return false;
  }
}

export function useTheme() {
  const [theme, setThemeState] = useState<ThemeMode>(initialTheme);
  const [invertPdfInDark, setInvertState] = useState<boolean>(initialInvert);

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
    try {
      localStorage.setItem(THEME_KEY, theme);
    } catch {
      // ignore
    }
  }, [theme]);

  useEffect(() => {
    document.documentElement.setAttribute('data-invert-pdf', invertPdfInDark ? 'true' : 'false');
    try {
      localStorage.setItem(INVERT_PDF_KEY, invertPdfInDark ? 'true' : 'false');
    } catch {
      // ignore
    }
  }, [invertPdfInDark]);

  const setTheme = useCallback((next: ThemeMode) => {
    setThemeState(next);
  }, []);

  const cycleTheme = useCallback(() => {
    setThemeState((prev) => (prev === 'light' ? 'comfort' : prev === 'comfort' ? 'dark' : 'light'));
  }, []);

  const toggleInvertPdf = useCallback(() => {
    setInvertState((prev) => !prev);
  }, []);

  return { theme, setTheme, cycleTheme, invertPdfInDark, toggleInvertPdf };
}
