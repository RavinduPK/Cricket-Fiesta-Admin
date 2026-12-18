'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import {
  UserCheck,
  ShieldCheck,
  Users,
  CheckCircle2,
  XCircle,
  Save,
  AlertTriangle,
  ExternalLink,
  RefreshCw,
  Power,
  Copy,
  Check,
  FileCode,
  Calendar,
} from 'lucide-react';
import { supabase } from '@/lib/supabaseClient';
import { RegistrationSettings } from '@/types/cricket';
import { encodeMatchRules } from '@/lib/matchRules';

const PLAYER_COUNT_OPTIONS = [
  { count: 5, label: '5 Players (Mini Cricket / 5-a-side)' },
  { count: 6, label: '6 Players (Hong Kong Sixes)' },
  { count: 7, label: '7 Players (7s Tournament)' },
  { count: 8, label: '8 Players (8-a-side)' },
  { count: 9, label: '9 Players' },
  { count: 10, label: '10 Players' },
  { count: 11, label: '11 Players (Standard Cricket XI - Recommended)' },
  { count: 12, label: '12 Players (11 Playing + 1 Reserve)' },
  { count: 13, label: '13 Players (11 Playing + 2 Reserves)' },
  { count: 14, label: '14 Players' },
  { count: 15, label: '15 Players (Full Tournament Squad)' },
  { count: 16, label: '16 Players (Full Squad + Extra)' },
];

function toLocalDateTimeInput(value: string | null | undefined): string {
  if (!value) return '';
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return '';
  return new Date(date.getTime() - date.getTimezoneOffset() * 60_000)
    .toISOString()
    .slice(0, 16);
}

function getErrorMessage(error: unknown, fallback: string): string {
  if (error instanceof Error) return error.message;
  if (!error || typeof error !== 'object') return fallback;

  const details: string[] = [];
  if ('message' in error && typeof error.message === 'string') details.push(error.message);
  if ('details' in error && typeof error.details === 'string' && error.details) {
    details.push(error.details);
  }
  if ('hint' in error && typeof error.hint === 'string' && error.hint) {
    details.push(`Hint: ${error.hint}`);
  }
  if ('code' in error && typeof error.code === 'string' && error.code) {
    details.push(`Code: ${error.code}`);
  }

  return details.join(' ') || fallback;
}

async function syncMatchWicketLimits(requiredPlayerCount: number): Promise<number> {
  const { data: matches, error: loadError } = await supabase
    .from('matches')
    .select('id, status_note');
  if (loadError) throw loadError;
  if (!matches?.length) return 0;

  const updateResults = await Promise.all(
    matches.map(async (match) => {
      const updatePayload = {
        max_wickets: requiredPlayerCount,
        status_note: encodeMatchRules(match.status_note, {
          maxWickets: requiredPlayerCount,
        }),
      };
      let { error } = await supabase
        .from('matches')
        .update(updatePayload)
        .eq('id', match.id);

      if (error?.message.toLowerCase().includes('max_wickets')) {
        const retry = await supabase
          .from('matches')
          .update({ status_note: updatePayload.status_note })
          .eq('id', match.id);
        error = retry.error;
      }

      return error;
    })
  );
  const failedUpdates = updateResults.filter((error) => error !== null);
  if (failedUpdates.length > 0) {
    throw new Error(
      `Could not update max wickets for ${failedUpdates.length} of ${matches.length} matches. ${failedUpdates[0]?.message || ''}`.trim()
    );
  }

  return matches.length;
}

export default function AdminRegistrationSettingsPage() {
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [saveSuccess, setSaveSuccess] = useState(false);
  const [saveSuccessMessage, setSaveSuccessMessage] = useState('');
  const [dbError, setDbError] = useState<string | null>(null);

  // Stats
  const [teamCount, setTeamCount] = useState<number>(0);
  const [playerCount, setPlayerCount] = useState<number>(0);

  // Settings State
  const [isOpen, setIsOpen] = useState<boolean>(true);
  const [requiredPlayerCount, setRequiredPlayerCount] = useState<number>(11);
  const [matchDay, setMatchDay] = useState('');
  const [closeMessage, setCloseMessage] = useState<string>(
    'Team registration for Cricket Fiesta 27 is currently closed by the tournament administrators.'
  );

  // UI helpers
  const [copiedLink, setCopiedLink] = useState(false);
  const [showSqlModal, setShowSqlModal] = useState(false);

  // Load Settings and Stats
  const fetchSettingsAndStats = async () => {
    setLoading(true);
    setDbError(null);

    try {
      // 1. Fetch Stats
      const [teamsRes, playersRes] = await Promise.all([
        supabase.from('teams').select('id', { count: 'exact', head: true }),
        supabase.from('players').select('id', { count: 'exact', head: true }),
      ]);

      if (teamsRes.count !== null && teamsRes.count !== undefined) {
        setTeamCount(teamsRes.count);
      }
      if (playersRes.count !== null && playersRes.count !== undefined) {
        setPlayerCount(playersRes.count);
      }

      // 2. Fetch Settings from Registration Portal API & Supabase
      try {
        const localRes = await fetch('http://localhost:3002/api/settings', { cache: 'no-store' });
        if (localRes.ok) {
          const lData = await localRes.json();
          if (typeof lData.is_open === 'boolean') setIsOpen(lData.is_open);
          if (lData.required_player_count) setRequiredPlayerCount(lData.required_player_count);
          if ('match_day' in lData) setMatchDay(toLocalDateTimeInput(lData.match_day));
          if (lData.close_message) setCloseMessage(lData.close_message);
        }
      } catch (err) {
        console.warn('Registration portal API fetch notice:', err);
      }

      const { data, error } = await supabase
        .from('registration_settings')
        .select('*')
        .eq('id', 'default')
        .single();

      if (error) {
        // If table doesn't exist yet, we notify the user
        if (
          error.message.includes('does not exist') ||
          error.message.includes('relation') ||
          error.code === '42P01'
        ) {
          setDbError(
            'The "registration_settings" table has not been created in Supabase yet. Please run the SQL migration below in your Supabase SQL Editor.'
          );
        } else if (error.code !== 'PGRST116') {
          // PGRST116 is no rows found, which is fine
          console.warn('Registration settings fetch warning:', error);
        }
      } else if (data) {
        setIsOpen(data.is_open ?? true);
        setRequiredPlayerCount(data.required_player_count ?? 11);
        if ('match_day' in data) setMatchDay(toLocalDateTimeInput(data.match_day));
        if (data.close_message) {
          setCloseMessage(data.close_message);
        }
      }
    } catch (err: any) {
      console.error(err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchSettingsAndStats();
  }, []);

  // Save Settings
  const handleSaveSettings = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (matchDay && !Number.isFinite(new Date(matchDay).getTime())) {
      setSaveSuccess(false);
      setDbError('Choose a valid Match Day date and time.');
      return;
    }

    setSaving(true);
    setSaveSuccess(false);
    setSaveSuccessMessage('');
    setDbError(null);

    const payload: RegistrationSettings = {
      id: 'default',
      is_open: isOpen,
      required_player_count: requiredPlayerCount,
      close_message: closeMessage.trim(),
      match_day: matchDay ? new Date(matchDay).toISOString() : null,
      updated_at: new Date().toISOString(),
    };

    try {
      let localUpdated = false;
      try {
        const localRes = await fetch('http://localhost:3002/api/settings', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        });
        if (localRes.ok) localUpdated = true;
      } catch (err) {
        console.warn('Direct local API update failed:', err);
      }

      let registrationSaved = false;
      let registrationWarning: string | null = null;
      try {
        const { error } = await supabase
          .from('registration_settings')
          .upsert(payload, { onConflict: 'id' });

        if (error) {
          if (
            error.message.includes('does not exist') ||
            error.message.includes('relation') ||
            error.code === '42P01'
          ) {
            if (localUpdated) {
              registrationSaved = true;
              registrationWarning =
                'Settings saved to Registration Portal, but registration_settings is not created in Supabase. Run the SQL migration below for cloud sync.';
            } else {
              setDbError(
                'Supabase error: Table "registration_settings" does not exist yet. Please execute the SQL migration below in Supabase SQL editor.'
              );
              setShowSqlModal(true);
              return;
            }
          } else if (
            error.code === '42703' ||
            error.message.toLowerCase().includes('match_day')
          ) {
            if (localUpdated) {
              registrationSaved = true;
              registrationWarning =
                'Match Day was saved locally, but the Supabase match_day column is missing. Run the SQL migration below for cloud sync.';
              setShowSqlModal(true);
            } else {
              setDbError(
                'The match_day column is missing from registration_settings. Please run the SQL migration below.'
              );
              setShowSqlModal(true);
              return;
            }
          } else {
            throw error;
          }
        } else {
          registrationSaved = true;
        }
      } catch (err) {
        if (localUpdated) {
          registrationSaved = true;
          registrationWarning =
            'Settings saved to the Registration Portal, but Supabase registration settings could not be updated. Check that the Match Day database column exists.';
          console.error('Failed to sync registration settings to Supabase:', err);
        } else {
          console.error('Failed to save settings:', err);
          setDbError(getErrorMessage(err, 'Failed to update registration settings.'));
          return;
        }
      }

      if (!registrationSaved) return;

      try {
        const updatedMatches = await syncMatchWicketLimits(requiredPlayerCount);
        const matchDayMessage = matchDay
          ? 'Match Day countdown saved.'
          : 'Match Day countdown cleared.';
        setSaveSuccess(true);
        setSaveSuccessMessage(
          updatedMatches > 0
            ? `Registration settings saved. ${matchDayMessage} Max wickets set to ${requiredPlayerCount} for all ${updatedMatches} matches.`
            : `Registration settings saved. ${matchDayMessage} New fixtures will use the selected squad size as max wickets.`
        );
        setTimeout(() => {
          setSaveSuccess(false);
          setSaveSuccessMessage('');
        }, 5000);
        if (registrationWarning) setDbError(registrationWarning);
      } catch (err) {
        console.error('Failed to sync squad size to match settings:', err);
        setSaveSuccess(true);
        setSaveSuccessMessage(
          `Registration settings and Match Day countdown were saved, but match wicket limits were not fully synced.`
        );
        setTimeout(() => {
          setSaveSuccess(false);
          setSaveSuccessMessage('');
        }, 5000);
        const message = getErrorMessage(err, 'Unknown sync error.');
        setDbError(
          `Squad size was saved, but match wicket limits could not be fully synced: ${message}`
        );
      }
    } finally {
      setSaving(false);
    }
  };

  const copyRegistrationUrl = () => {
    const url = 'http://localhost:3002';
    navigator.clipboard.writeText(url);
    setCopiedLink(true);
    setTimeout(() => setCopiedLink(false), 2500);
  };

  const sqlMigrationCode = `-- Run this in your Supabase SQL Editor (SQL Editor -> New Query -> Run):
CREATE TABLE IF NOT EXISTS registration_settings (
    id VARCHAR(50) PRIMARY KEY DEFAULT 'default',
    is_open BOOLEAN DEFAULT TRUE,
    required_player_count INT DEFAULT 11,
    close_message TEXT DEFAULT 'Team registration for Cricket Fiesta 27 is currently closed by the tournament administrators.',
    match_day TIMESTAMPTZ,
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

ALTER TABLE registration_settings ADD COLUMN IF NOT EXISTS match_day TIMESTAMPTZ;

INSERT INTO registration_settings (id, is_open, required_player_count, close_message)
VALUES ('default', true, 11, 'Team registration for Cricket Fiesta 27 is currently closed by the tournament administrators.')
ON CONFLICT (id) DO NOTHING;

ALTER TABLE registration_settings ENABLE ROW LEVEL SECURITY;
GRANT SELECT, INSERT, UPDATE ON TABLE registration_settings TO anon, authenticated;

DROP POLICY IF EXISTS "Public Read Registration Settings" ON registration_settings;
DROP POLICY IF EXISTS "Public Update Registration Settings" ON registration_settings;
DROP POLICY IF EXISTS "Public Insert Registration Settings" ON registration_settings;
CREATE POLICY "Public Read Registration Settings" ON registration_settings FOR SELECT TO anon, authenticated USING (true);
CREATE POLICY "Public Update Registration Settings" ON registration_settings FOR UPDATE TO anon, authenticated USING (true) WITH CHECK (true);
CREATE POLICY "Public Insert Registration Settings" ON registration_settings FOR INSERT TO anon, authenticated WITH CHECK (true);

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime'
      AND schemaname = 'public'
      AND tablename = 'registration_settings'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.registration_settings;
  END IF;
END $$;`;

  return (
    <div className="space-y-8 max-w-5xl mx-auto">
      {/* Header Banner */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <span className="text-xs uppercase tracking-widest font-bold text-blue-700 bg-blue-100 px-2.5 py-0.5 rounded-full">
              Tournament Portal Control
            </span>
            <span
              className={`text-xs font-extrabold px-2.5 py-0.5 rounded-full flex items-center gap-1.5 ${
                isOpen
                  ? 'bg-emerald-100 text-emerald-800 border border-emerald-300'
                  : 'bg-rose-100 text-rose-800 border border-rose-300'
              }`}
            >
              <span
                className={`w-2 h-2 rounded-full ${
                  isOpen ? 'bg-emerald-600 animate-pulse' : 'bg-rose-600'
                }`}
              />
              {isOpen ? 'Portal Open' : 'Portal Closed'}
            </span>
          </div>
          <h1 className="text-2xl sm:text-3xl font-extrabold text-blue-950 mt-1 flex items-center gap-2.5">
            <UserCheck className="w-8 h-8 text-blue-600" />
            Registration Control &amp; Squad Rules
          </h1>
          <p className="text-slate-600 text-sm mt-0.5">
            Set whether registration is open or closed, and specify the exact squad player count required per team.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            onClick={fetchSettingsAndStats}
            disabled={loading}
            className="p-2.5 text-blue-700 hover:bg-blue-50 bg-white border border-blue-200 rounded-xl shadow-sm transition"
            title="Refresh Settings"
          >
            <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
          </button>
          <a
            href="http://localhost:3002"
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-2 px-4 py-2.5 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-sm font-bold shadow-sm transition"
          >
            <span>Live Portal</span>
            <ExternalLink className="w-4 h-4" />
          </a>
        </div>
      </div>

      {/* SQL Migration Warning if Table not in Supabase yet */}
      {dbError && (
        <div className="p-4 sm:p-5 bg-amber-50 border border-amber-300 rounded-2xl text-amber-900 space-y-3 shadow-sm">
          <div className="flex items-start gap-3">
            <AlertTriangle className="w-5 h-5 text-amber-600 flex-shrink-0 mt-0.5" />
            <div>
              <h3 className="font-bold text-sm text-amber-950">Registration Settings Could Not Be Saved</h3>
              <p className="text-xs text-amber-800 mt-0.5 leading-relaxed">{dbError}</p>
            </div>
          </div>
          <div className="flex items-center gap-2 pt-1">
            <button
              type="button"
              onClick={() => setShowSqlModal(true)}
              className="text-xs font-bold bg-amber-600 hover:bg-amber-700 text-white px-3 py-1.5 rounded-lg shadow-sm flex items-center gap-1.5 transition"
            >
              <FileCode className="w-3.5 h-3.5" />
              <span>View SQL Setup Script</span>
            </button>
            <button
              type="button"
              onClick={fetchSettingsAndStats}
              className="text-xs font-semibold text-amber-900 hover:text-amber-950 px-2.5 py-1.5"
            >
              Check Again
            </button>
          </div>
        </div>
      )}

      {/* Success Notification */}
      {saveSuccess && (
        <div className="p-4 bg-emerald-50 border border-emerald-300 rounded-2xl text-emerald-900 flex items-center gap-3 shadow-sm animate-fade-in">
          <CheckCircle2 className="w-5 h-5 text-emerald-600 flex-shrink-0" />
          <p className="text-sm font-bold">
            ✓ {saveSuccessMessage || 'Registration settings updated successfully!'}
          </p>
        </div>
      )}

      {/* Overview Stats Bar */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="bg-white border border-blue-100 rounded-2xl p-4 shadow-sm flex items-center gap-3.5">
          <div className="w-12 h-12 rounded-xl bg-blue-50 text-blue-600 flex items-center justify-center">
            <ShieldCheck className="w-6 h-6" />
          </div>
          <div>
            <span className="text-2xl font-black text-blue-950">{teamCount}</span>
            <p className="text-xs text-slate-500 font-semibold">Registered Teams</p>
          </div>
        </div>

        <div className="bg-white border border-blue-100 rounded-2xl p-4 shadow-sm flex items-center gap-3.5">
          <div className="w-12 h-12 rounded-xl bg-indigo-50 text-indigo-600 flex items-center justify-center">
            <Users className="w-6 h-6" />
          </div>
          <div>
            <span className="text-2xl font-black text-blue-950">{playerCount}</span>
            <p className="text-xs text-slate-500 font-semibold">Registered Squad Players</p>
          </div>
        </div>

        <div className="bg-white border border-blue-100 rounded-2xl p-4 shadow-sm flex items-center justify-between">
          <div>
            <span className="text-2xl font-black text-blue-950">{requiredPlayerCount}</span>
            <p className="text-xs text-slate-500 font-semibold">Players Required Per Team</p>
          </div>
          <span className="text-xs font-bold text-blue-700 bg-blue-50 px-2.5 py-1 rounded-lg border border-blue-200">
            Strict Exact Count
          </span>
        </div>
      </div>

      {/* Main Settings Form */}
      <form onSubmit={handleSaveSettings} className="space-y-6">
        {/* Card 1: Open / Close Portal Toggle */}
        <div className="bg-white border border-blue-100 rounded-3xl p-6 sm:p-7 shadow-sm space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-5 border-b border-blue-100">
            <div>
              <h2 className="text-lg font-extrabold text-blue-950 flex items-center gap-2">
                <Power className="w-5 h-5 text-blue-600" />
                <span>Registration Status (Open / Close)</span>
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Toggle whether students/players can access and submit the team registration form.
              </p>
            </div>

            {/* Toggle Button */}
            <button
              type="button"
              onClick={() => setIsOpen(!isOpen)}
              className={`px-5 py-2.5 rounded-xl font-extrabold text-sm flex items-center gap-2 shadow-sm transition active:scale-95 ${
                isOpen
                  ? 'bg-emerald-600 hover:bg-emerald-700 text-white'
                  : 'bg-rose-600 hover:bg-rose-700 text-white'
              }`}
            >
              <Power className="w-4 h-4" />
              <span>{isOpen ? 'Close Registration' : 'Open Registration'}</span>
            </button>
          </div>

          {/* Status Display Card */}
          <div
            className={`p-4 rounded-2xl border transition flex items-start gap-3.5 ${
              isOpen
                ? 'bg-emerald-50/70 border-emerald-200 text-emerald-950'
                : 'bg-rose-50/70 border-rose-200 text-rose-950'
            }`}
          >
            {isOpen ? (
              <CheckCircle2 className="w-6 h-6 text-emerald-600 flex-shrink-0 mt-0.5" />
            ) : (
              <XCircle className="w-6 h-6 text-rose-600 flex-shrink-0 mt-0.5" />
            )}
            <div>
              <h3 className="font-bold text-sm flex items-center gap-2">
                {isOpen ? 'Registration is currently OPEN' : 'Registration is currently CLOSED'}
              </h3>
              <p className="text-xs text-slate-600 mt-1 leading-relaxed">
                {isOpen
                  ? 'The public registration portal is live and accessible. Teams and players can enter their details, upload logos, and submit complete squads.'
                  : 'The public registration portal will display a polite "Registration Closed" notice. Users cannot submit teams or squad players.'}
              </p>
            </div>
          </div>

          {/* Closure Notice Message Box */}
          {!isOpen && (
            <div className="space-y-1.5 pt-2 animate-fade-in">
              <label className="text-xs font-bold text-blue-950 uppercase tracking-wider block">
                Custom Message Shown When Closed
              </label>
              <textarea
                rows={2}
                value={closeMessage}
                onChange={(e) => setCloseMessage(e.target.value)}
                placeholder="e.g. Team registration is currently closed. Fixtures will be announced shortly."
                className="w-full px-4 py-2.5 rounded-xl border border-blue-200 focus:outline-none focus:ring-2 focus:ring-blue-600 text-sm font-medium bg-slate-50 focus:bg-white text-slate-800"
              />
              <span className="text-[11px] text-slate-400">
                This notice will be prominently displayed to visitors on the registration page while it remains closed.
              </span>
            </div>
          )}
        </div>

        {/* Card 2: Match Day Countdown */}
        <div className="bg-white border border-blue-100 rounded-3xl p-6 sm:p-7 shadow-sm space-y-4">
          <div className="pb-4 border-b border-blue-100">
            <h2 className="text-lg font-extrabold text-blue-950 flex items-center gap-2">
              <Calendar className="w-5 h-5 text-blue-600" />
              <span>Match Day</span>
            </h2>
            <p className="text-xs text-slate-500 mt-1">
              Set and save the match date and time to show a countdown on the Registration form, before and after teams register.
            </p>
          </div>
          <label className="block space-y-1.5 sm:max-w-md">
            <span className="text-xs font-bold text-blue-950 uppercase tracking-wider">
              Match date and time
            </span>
            <input
              type="datetime-local"
              value={matchDay}
              onChange={(event) => setMatchDay(event.target.value)}
              className="w-full rounded-xl border-2 border-blue-200 bg-blue-50/50 px-4 py-3 text-sm font-bold text-blue-900 shadow-sm transition focus:border-blue-600 focus:bg-white focus:outline-none"
            />
          </label>
        </div>

        {/* Card 3: Required Players per Team (Dropdown Rule) */}
        <div className="bg-white border border-blue-100 rounded-3xl p-6 sm:p-7 shadow-sm space-y-5">
          <div className="pb-5 border-b border-blue-100">
            <h2 className="text-lg font-extrabold text-blue-950 flex items-center gap-2">
              <Users className="w-5 h-5 text-blue-600" />
              <span>Required Squad Size Per Team</span>
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Specify how many players a team MUST register. Teams will not be allowed to submit more or fewer players.
            </p>
          </div>

          <div className="space-y-3">
            <label className="text-xs font-bold text-blue-950 uppercase tracking-wider block">
              Select Required Players Count (Dropdown)
            </label>
            <select
              value={requiredPlayerCount}
              onChange={(e) => setRequiredPlayerCount(parseInt(e.target.value, 10))}
              className="w-full sm:max-w-md px-4 py-3 rounded-xl border-2 border-blue-200 focus:border-blue-600 focus:outline-none text-sm font-bold text-blue-900 bg-blue-50/50 focus:bg-white cursor-pointer shadow-sm transition"
            >
              {PLAYER_COUNT_OPTIONS.map((opt) => (
                <option key={opt.count} value={opt.count}>
                  {opt.label}
                </option>
              ))}
            </select>

            <div className="p-3.5 bg-blue-50/60 rounded-xl border border-blue-100 text-xs text-blue-900 space-y-1">
              <p className="font-bold flex items-center gap-1.5">
                <span>Rule Enforcement:</span>
                <span className="bg-blue-600 text-white px-2 py-0.5 rounded text-[11px] font-black">
                  Exactly {requiredPlayerCount} Players
                </span>
              </p>
              <p className="text-slate-600 text-[11px] leading-relaxed">
                When players register on the portal, they will only be able to submit their team once exactly{' '}
                <strong>{requiredPlayerCount} players</strong> have been added to their squad. If there are fewer than{' '}
                {requiredPlayerCount} or more than {requiredPlayerCount}, the portal will block submission and show an error.
              </p>
            </div>
          </div>
        </div>

        {/* Save Bar */}
        <div className="flex flex-col sm:flex-row items-center justify-between gap-4 pt-2">
          <div className="flex items-center gap-2 text-xs text-slate-500">
            <span>Portal Address:</span>
            <code className="bg-slate-100 text-blue-700 px-2 py-1 rounded font-mono text-[11px] border border-slate-200">
              http://localhost:3002
            </code>
            <button
              type="button"
              onClick={copyRegistrationUrl}
              className="p-1 hover:text-blue-700 text-slate-400 transition"
              title="Copy URL"
            >
              {copiedLink ? <Check className="w-3.5 h-3.5 text-green-600" /> : <Copy className="w-3.5 h-3.5" />}
            </button>
          </div>

          <button
            type="submit"
            disabled={saving}
            className="w-full sm:w-auto px-8 py-3.5 bg-blue-600 hover:bg-blue-700 text-white font-extrabold text-sm sm:text-base rounded-2xl shadow-md hover:shadow-lg transition flex items-center justify-center gap-2 disabled:opacity-50"
          >
            <Save className="w-5 h-5" />
            <span>{saving ? 'Saving Settings...' : 'Save Registration Settings'}</span>
          </button>
        </div>
      </form>

      {/* SQL Migration Modal */}
      {showSqlModal && (
        <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl max-w-2xl w-full p-6 space-y-4 shadow-2xl border border-blue-100 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between pb-3 border-b border-slate-100">
              <h3 className="font-extrabold text-base sm:text-lg text-blue-950 flex items-center gap-2">
                <FileCode className="w-5 h-5 text-blue-600" />
                <span>Supabase SQL Migration Script</span>
              </h3>
              <button
                type="button"
                onClick={() => setShowSqlModal(false)}
                className="text-slate-400 hover:text-slate-700 text-sm font-bold"
              >
                ✕ Close
              </button>
            </div>

            <p className="text-xs text-slate-600 leading-relaxed">
              Copy this SQL script, open your <strong>Supabase Dashboard &rarr; SQL Editor &rarr; New Query</strong>, paste
              it and click <strong>Run</strong>:
            </p>

            <pre className="p-4 bg-slate-900 text-emerald-400 font-mono text-xs rounded-xl overflow-x-auto leading-relaxed">
              {sqlMigrationCode}
            </pre>

            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => {
                  navigator.clipboard.writeText(sqlMigrationCode);
                  alert('SQL script copied to clipboard!');
                }}
                className="px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white font-bold text-xs rounded-xl shadow-sm transition flex items-center gap-1.5"
              >
                <Copy className="w-3.5 h-3.5" />
                <span>Copy SQL Script</span>
              </button>
              <button
                type="button"
                onClick={() => setShowSqlModal(false)}
                className="px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold text-xs rounded-xl transition"
              >
                Done
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
