'use client';

import { useEffect, useState } from 'react';
import { CloudRain, Moon, Sun } from 'lucide-react';

const THEME_PREFERENCE_KEY = 'cricket-fiesta-theme';
const THEME_STATE_EVENT = 'cricket-fiesta-theme-state';

export default function ThemeToggleButton({ className = '' }: { className?: string }) {
  const [isDarkMode, setIsDarkMode] = useState(false);
  const [weatherPauseActive, setWeatherPauseActive] = useState(false);

  useEffect(() => {
    const syncThemeState = () => {
      setIsDarkMode(window.localStorage.getItem(THEME_PREFERENCE_KEY) === 'dark');
      setWeatherPauseActive(document.body.classList.contains('weather-pause-active'));
    };

    syncThemeState();
    window.addEventListener(THEME_STATE_EVENT, syncThemeState);
    return () => window.removeEventListener(THEME_STATE_EVENT, syncThemeState);
  }, []);

  const toggleTheme = () => {
    if (weatherPauseActive) return;

    const nextIsDarkMode = !isDarkMode;
    window.localStorage.setItem(THEME_PREFERENCE_KEY, nextIsDarkMode ? 'dark' : 'light');
    document.body.classList.toggle('rain-delay-dark-theme', nextIsDarkMode);
    setIsDarkMode(nextIsDarkMode);
  };

  return (
    <button
      type="button"
      onClick={toggleTheme}
      disabled={weatherPauseActive}
      aria-label={
        weatherPauseActive
          ? 'Dark mode is automatic during rain or bad light'
          : isDarkMode
            ? 'Switch to light mode'
            : 'Switch to dark mode'
      }
      title={
        weatherPauseActive
          ? 'Dark mode is automatic during rain or bad light'
          : isDarkMode
            ? 'Switch to light mode'
            : 'Switch to dark mode'
      }
      className={`inline-flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-full border border-white/35 bg-white/10 text-white shadow-sm transition hover:bg-white/20 disabled:cursor-not-allowed disabled:opacity-70 ${className}`}
    >
      {weatherPauseActive ? (
        <CloudRain className="h-4 w-4" />
      ) : isDarkMode ? (
        <Sun className="h-4 w-4" />
      ) : (
        <Moon className="h-4 w-4" />
      )}
    </button>
  );
}
