'use client';

import { useEffect } from 'react';
import { supabase } from '@/lib/supabaseClient';
import { parseMatchRules } from '@/lib/matchRules';

const THEME_PREFERENCE_KEY = 'cricket-fiesta-theme';
const THEME_STATE_EVENT = 'cricket-fiesta-theme-state';

export default function RainDelayTheme() {
  useEffect(() => {
    let active = true;

    const applyTheme = (weatherPauseActive: boolean) => {
      const manualDarkMode = window.localStorage.getItem(THEME_PREFERENCE_KEY) === 'dark';
      document.body.classList.toggle('weather-pause-active', weatherPauseActive);
      document.body.classList.toggle(
        'rain-delay-dark-theme',
        weatherPauseActive || manualDarkMode
      );
      window.dispatchEvent(new Event(THEME_STATE_EVENT));
    };

    applyTheme(document.body.classList.contains('weather-pause-active'));

    const updateTheme = async () => {
      const { data, error } = await supabase
        .from('matches')
        .select('status, status_note')
        .in('status', ['paused', 'suspended']);

      if (!active) return;
      if (error) {
        console.error('Failed to check for a weather-paused match:', error);
        return;
      }

      const weatherPauseActive = (data || []).some((match) => {
        const statusNote = match.status_note || '';
        const pauseReason = parseMatchRules(statusNote).cleanNote || '';
        const normalizedReason = `${pauseReason} ${statusNote}`.normalize('NFKC');
        return (
          /(rain|bad[\s_-]*light)/i.test(normalizedReason) ||
          (match.status === 'paused' && !statusNote.trim())
        );
      });

      applyTheme(weatherPauseActive);
    };

    void updateTheme();
    const channel = supabase
      .channel('admin-weather-pause-theme')
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'matches' },
        () => {
          void updateTheme();
        }
      )
      .subscribe();
    const pollInterval = window.setInterval(() => {
      void updateTheme();
    }, 3000);

    return () => {
      active = false;
      window.clearInterval(pollInterval);
      void supabase.removeChannel(channel);
      document.body.classList.remove('weather-pause-active');
      document.body.classList.remove('rain-delay-dark-theme');
    };
  }, []);

  return null;
}
