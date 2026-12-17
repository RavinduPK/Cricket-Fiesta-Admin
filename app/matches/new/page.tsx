'use client';

import React, { useState, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { ArrowLeft, Save, PlayCircle } from 'lucide-react';
import { supabase } from '@/lib/supabaseClient';
import { Team } from '@/types/cricket';

export default function NewMatchPage() {
  const router = useRouter();
  const [teams, setTeams] = useState<Team[]>([]);
  const [teamAId, setTeamAId] = useState('');
  const [teamBId, setTeamBId] = useState('');
  const [totalOvers, setTotalOvers] = useState(10);
  const [maxWickets, setMaxWickets] = useState(10);
  const [matchNumber, setMatchNumber] = useState<number>(1);
  const [matchDate, setMatchDate] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    async function loadInitialData() {
      const [teamsRes, matchesRes] = await Promise.all([
        supabase.from('teams').select('*').order('name'),
        supabase.from('matches').select('id, match_number'),
      ]);
      if (teamsRes.data && teamsRes.data.length >= 2) {
        setTeams(teamsRes.data);
        setTeamAId(teamsRes.data[0].id);
        setTeamBId(teamsRes.data[1].id);
      } else if (teamsRes.data) {
        setTeams(teamsRes.data);
      }
      if (matchesRes.data && matchesRes.data.length > 0) {
        const highestNum = matchesRes.data.reduce(
          (max, m) => Math.max(max, m.match_number || 0),
          0
        );
        setMatchNumber(highestNum + 1);
      }
    }
    loadInitialData();
  }, []);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (teamAId === teamBId) {
      setErrorMsg('Please select two distinct teams.');
      return;
    }
    if (totalOvers < 1 || totalOvers > 50) {
      setErrorMsg('Total overs must be between 1 and 50.');
      return;
    }
    if (maxWickets < 1 || maxWickets > 15) {
      setErrorMsg('Max wickets must be between 1 and 15.');
      return;
    }

    setSubmitting(true);
    setErrorMsg(null);

    const payload: Record<string, unknown> = {
      team_a_id: teamAId,
      team_b_id: teamBId,
      match_number: Number(matchNumber) || 1,
      total_overs: totalOvers,
      max_wickets: maxWickets,
      match_date: matchDate ? new Date(matchDate).toISOString() : new Date().toISOString(),
      status: 'upcoming',
      current_innings: 1,
    };

    let { error } = await supabase.from('matches').insert([payload]).select().single();

    // Graceful fallback if max_wickets column hasn't been added via SQL yet
    if (error && error.message.toLowerCase().includes('max_wickets')) {
      const { max_wickets: _, ...fallbackPayload } = payload;
      const retry = await supabase.from('matches').insert([fallbackPayload]).select().single();
      error = retry.error;
    }

    if (error) {
      setErrorMsg(error.message);
      setSubmitting(false);
    } else {
      router.push('/matches');
    }
  };

  return (
    <div className="max-w-xl mx-auto space-y-6">
      <Link
        href="/matches"
        className="inline-flex items-center gap-2 text-sm font-semibold text-blue-700 hover:text-blue-900"
      >
        <ArrowLeft className="w-4 h-4" />
        Back to Matches
      </Link>

      <div className="bg-white border border-blue-100 rounded-2xl p-6 sm:p-8 space-y-6 shadow-sm">
        <div>
          <h1 className="text-2xl font-extrabold text-blue-950 flex items-center gap-2">
            <PlayCircle className="w-6 h-6 text-blue-600" />
            Schedule Cricket Match
          </h1>
          <p className="text-sm text-slate-600">
            Configure teams, overs limit, and max wickets per innings.
          </p>
        </div>

        {errorMsg && (
          <div className="p-3 bg-red-50 border border-red-200 rounded-xl text-red-700 text-sm font-medium">
            {errorMsg}
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-6">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-sm font-semibold text-blue-950 mb-1">
                Team A *
              </label>
              <select
                required
                value={teamAId}
                onChange={(e) => setTeamAId(e.target.value)}
                className="w-full bg-white border border-blue-200 rounded-xl px-4 py-2.5 text-blue-950 text-sm focus:outline-none focus:border-blue-600"
              >
                {teams.map((t) => (
                  <option key={t.id} value={t.id} disabled={t.id === teamBId}>
                    {t.name} ({t.short_name})
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-sm font-semibold text-blue-950 mb-1">
                Team B *
              </label>
              <select
                required
                value={teamBId}
                onChange={(e) => setTeamBId(e.target.value)}
                className="w-full bg-white border border-blue-200 rounded-xl px-4 py-2.5 text-blue-950 text-sm focus:outline-none focus:border-blue-600"
              >
                {teams.map((t) => (
                  <option key={t.id} value={t.id} disabled={t.id === teamAId}>
                    {t.name} ({t.short_name})
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Pre-Match Coin Toss Notice */}
          <div className="p-4 bg-blue-50/80 border border-blue-200 rounded-2xl flex items-start gap-3 shadow-sm">
            <span className="text-xl">🪙</span>
            <div className="space-y-0.5">
              <h4 className="text-xs font-black uppercase tracking-wider text-blue-950">
                Official Coin Toss at Match Start
              </h4>
              <p className="text-xs text-slate-600 leading-relaxed">
                Before play begins, the scorer will record the official coin toss (Who won the toss & whether they choose to <strong>Bat</strong> or <strong>Bowl</strong>). Scoring will be locked until the toss decision is confirmed.
              </p>
            </div>
          </div>

          {/* Overs & Wickets Settings */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 p-4 bg-blue-50/60 border border-blue-100 rounded-2xl">
            <div>
              <label className="block text-sm font-semibold text-blue-950 mb-1">
                Overs per Innings *
              </label>
              <input
                type="number"
                min={1}
                max={50}
                required
                value={totalOvers}
                onChange={(e) => setTotalOvers(Math.max(1, parseInt(e.target.value) || 1))}
                className="w-full bg-white border border-blue-200 rounded-xl px-4 py-2 text-blue-950 font-bold text-sm focus:outline-none focus:border-blue-600"
              />
              <div className="flex flex-wrap gap-1.5 mt-2">
                {[5, 6, 8, 10, 15, 20].map((ov) => (
                  <button
                    key={ov}
                    type="button"
                    onClick={() => setTotalOvers(ov)}
                    className={`px-2 py-0.5 rounded-lg text-xs font-bold transition ${
                      totalOvers === ov
                        ? 'bg-blue-600 text-white'
                        : 'bg-white text-blue-700 border border-blue-200 hover:bg-blue-100'
                    }`}
                  >
                    {ov} ov
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label className="block text-sm font-semibold text-blue-950 mb-1">
                Max Wickets (All Out) *
              </label>
              <input
                type="number"
                min={1}
                max={15}
                required
                value={maxWickets}
                onChange={(e) => setMaxWickets(Math.max(1, parseInt(e.target.value) || 1))}
                className="w-full bg-white border border-blue-200 rounded-xl px-4 py-2 text-blue-950 font-bold text-sm focus:outline-none focus:border-blue-600"
              />
              <div className="flex flex-wrap gap-1.5 mt-2">
                {[5, 6, 7, 8, 10].map((wk) => (
                  <button
                    key={wk}
                    type="button"
                    onClick={() => setMaxWickets(wk)}
                    className={`px-2 py-0.5 rounded-lg text-xs font-bold transition ${
                      maxWickets === wk
                        ? 'bg-blue-600 text-white'
                        : 'bg-white text-blue-700 border border-blue-200 hover:bg-blue-100'
                    }`}
                  >
                    {wk} wkt
                  </button>
                ))}
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-sm font-semibold text-blue-950 mb-1">
                Match Number
              </label>
              <input
                type="number"
                min={1}
                max={999}
                value={matchNumber}
                onChange={(e) => setMatchNumber(Number(e.target.value))}
                placeholder="e.g. 1"
                className="w-full bg-white border border-blue-200 rounded-xl px-4 py-2.5 text-blue-950 text-sm focus:outline-none focus:border-blue-600 font-mono font-bold"
                required
              />
              <p className="text-xs text-slate-500 mt-1">Number shown to audience (e.g. Match #1, Match #2)</p>
            </div>

            <div>
              <label className="block text-sm font-semibold text-blue-950 mb-1">
                Match Date & Time
              </label>
              <input
                type="datetime-local"
                value={matchDate}
                onChange={(e) => setMatchDate(e.target.value)}
                className="w-full bg-white border border-blue-200 rounded-xl px-4 py-2.5 text-blue-950 text-sm focus:outline-none focus:border-blue-600"
              />
            </div>
          </div>

          <div className="pt-4 border-t border-blue-100 flex justify-end gap-3">
            <Link
              href="/matches"
              className="px-5 py-2.5 rounded-xl text-sm font-semibold text-blue-800 bg-blue-50 hover:bg-blue-100 transition"
            >
              Cancel
            </Link>
            <button
              type="submit"
              disabled={submitting || teams.length < 2}
              className="flex items-center gap-2 px-6 py-2.5 rounded-xl text-sm font-bold text-white bg-blue-600 hover:bg-blue-700 transition shadow-sm disabled:opacity-50"
            >
              <Save className="w-4 h-4" />
              {submitting ? 'Creating...' : 'Create Fixture'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
