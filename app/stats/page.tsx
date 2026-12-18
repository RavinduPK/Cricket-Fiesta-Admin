'use client';

import React, { useEffect, useRef, useState } from 'react';
import { BarChart3, RefreshCw, Shield, Trophy } from 'lucide-react';
import { supabase } from '@/lib/supabaseClient';

interface PlayerInfo {
  id: string;
  team_id: string;
  name: string;
}

interface TeamInfo {
  id: string;
  name: string;
}

interface MatchStatusInfo {
  id: string;
  status: string;
}

interface StatsDelivery {
  match_id: string;
  batter_id: string | null;
  bowler_id: string | null;
  batter_runs: number | null;
  extra_runs: number | null;
  extra_type: string | null;
  is_wicket: boolean | null;
  wicket_type: string | null;
  dismissed_player_id: string | null;
}

interface PlayerTotals {
  playerId: string;
  name: string;
  teamName: string;
  matches: Set<string>;
  runs: number;
  ballsFaced: number;
  fours: number;
  sixes: number;
  dismissals: number;
  wickets: number;
  ballsBowled: number;
  runsConceded: number;
}

interface LeaderboardPlayer extends Omit<PlayerTotals, 'matches'> {
  matches: number;
  battingAverage: number | null;
  strikeRate: number | null;
  bowlingAverage: number | null;
  economy: number | null;
}

function formatRate(rate: number | null): string {
  return rate === null ? '-' : rate.toFixed(2);
}

function formatOvers(balls: number): string {
  return `${Math.floor(balls / 6)}.${balls % 6}`;
}

function createTotals(player: PlayerInfo, teamName: string): PlayerTotals {
  return {
    playerId: player.id,
    name: player.name,
    teamName,
    matches: new Set(),
    runs: 0,
    ballsFaced: 0,
    fours: 0,
    sixes: 0,
    dismissals: 0,
    wickets: 0,
    ballsBowled: 0,
    runsConceded: 0,
  };
}

export default function StatsPage() {
  const [battingLeaders, setBattingLeaders] = useState<LeaderboardPlayer[]>([]);
  const [bowlingLeaders, setBowlingLeaders] = useState<LeaderboardPlayer[]>([]);
  const [players, setPlayers] = useState<PlayerInfo[]>([]);
  const [selectedAwardPlayerId, setSelectedAwardPlayerId] = useState('');
  const [tournamentComplete, setTournamentComplete] = useState(false);
  const [awardPublished, setAwardPublished] = useState(false);
  const [awardSaving, setAwardSaving] = useState(false);
  const [awardMessage, setAwardMessage] = useState<string | null>(null);
  const [awardMessageIsError, setAwardMessageIsError] = useState(false);
  const [awardSetupError, setAwardSetupError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [refreshRequest, setRefreshRequest] = useState(0);
  const awardSelectionDirty = useRef(false);

  useEffect(() => {
    let active = true;
    let refreshInProgress = false;

    const loadStats = async (showLoader = false) => {
      if (refreshInProgress) return;
      refreshInProgress = true;
      if (showLoader && active) {
        setLoading(true);
        setError(null);
      }

      try {
        const [playersResult, teamsResult, matchesResult, deliveriesResult, awardResult] =
          await Promise.all([
            supabase.from('players').select('id, team_id, name'),
            supabase.from('teams').select('id, name'),
            supabase.from('matches').select('id, status'),
            supabase
              .from('deliveries')
              .select(
                'match_id, batter_id, bowler_id, batter_runs, extra_runs, extra_type, is_wicket, wicket_type, dismissed_player_id'
              ),
            supabase
              .from('tournament_awards')
              .select('player_id, is_published')
              .eq('id', 'player_of_tournament')
              .maybeSingle(),
          ]);

        const queryError =
          playersResult.error ||
          teamsResult.error ||
          matchesResult.error ||
          deliveriesResult.error;
        if (queryError) throw new Error(queryError.message);

        const players = (playersResult.data || []) as PlayerInfo[];
        const teams = (teamsResult.data || []) as TeamInfo[];
        const matches = (matchesResult.data || []) as MatchStatusInfo[];
        const validMatchIds = new Set(matches.map((match) => match.id));
        const allMatchesComplete =
          matches.length > 0 &&
          matches.every((match) => match.status === 'completed' || match.status === 'abandoned');
        const deliveries = (deliveriesResult.data || []) as StatsDelivery[];
        const teamNames = new Map(teams.map((team) => [team.id, team.name]));
        const playersById = new Map(players.map((player) => [player.id, player]));
        const batters = new Map<string, PlayerTotals>();
        const bowlers = new Map<string, PlayerTotals>();

        const getTotals = (
          totalsByPlayer: Map<string, PlayerTotals>,
          playerId: string
        ): PlayerTotals | null => {
          const existing = totalsByPlayer.get(playerId);
          if (existing) return existing;

          const player = playersById.get(playerId);
          if (!player) return null;

          const totals = createTotals(player, teamNames.get(player.team_id) || 'Unknown team');
          totalsByPlayer.set(playerId, totals);
          return totals;
        };

        for (const delivery of deliveries) {
          if (!validMatchIds.has(delivery.match_id)) continue;

          if (delivery.batter_id) {
            const batter = getTotals(batters, delivery.batter_id);
            if (batter) {
              batter.matches.add(delivery.match_id);
              batter.runs += delivery.batter_runs || 0;
              if (delivery.extra_type !== 'wide') batter.ballsFaced += 1;
              if (delivery.batter_runs === 4) batter.fours += 1;
              if (delivery.batter_runs === 6) batter.sixes += 1;
            }
          }

          if (delivery.dismissed_player_id) {
            const dismissedBatter = getTotals(batters, delivery.dismissed_player_id);
            if (dismissedBatter) {
              dismissedBatter.matches.add(delivery.match_id);
              dismissedBatter.dismissals += 1;
            }
          }

          if (delivery.bowler_id) {
            const bowler = getTotals(bowlers, delivery.bowler_id);
            if (bowler) {
              bowler.matches.add(delivery.match_id);
              const isWide = delivery.extra_type === 'wide';
              const isNoBall = delivery.extra_type === 'no_ball';
              if (!isWide && !isNoBall) bowler.ballsBowled += 1;
              bowler.runsConceded +=
                (delivery.batter_runs || 0) +
                (isWide || isNoBall ? delivery.extra_runs || 0 : 0);

              if (delivery.is_wicket && !/run[\s_-]?out/i.test(delivery.wicket_type || '')) {
                bowler.wickets += 1;
              }
            }
          }
        }

        const toLeaderboard = (totals: PlayerTotals): LeaderboardPlayer => ({
          ...totals,
          matches: totals.matches.size,
          battingAverage: totals.dismissals ? totals.runs / totals.dismissals : null,
          strikeRate: totals.ballsFaced ? (totals.runs / totals.ballsFaced) * 100 : null,
          bowlingAverage: totals.wickets ? totals.runsConceded / totals.wickets : null,
          economy: totals.ballsBowled
            ? (totals.runsConceded / totals.ballsBowled) * 6
            : null,
        });

        const batting = Array.from(batters.values())
          .filter((player) => player.runs > 0 || player.ballsFaced > 0)
          .map(toLeaderboard)
          .sort(
            (a, b) =>
              b.runs - a.runs ||
              (b.battingAverage || 0) - (a.battingAverage || 0) ||
              (b.strikeRate || 0) - (a.strikeRate || 0)
          )
          .slice(0, 10);
        const bowling = Array.from(bowlers.values())
          .filter((player) => player.matches.size > 0)
          .map(toLeaderboard)
          .sort(
            (a, b) =>
              b.wickets - a.wickets ||
              (a.economy ?? Number.POSITIVE_INFINITY) -
                (b.economy ?? Number.POSITIVE_INFINITY) ||
              a.runsConceded - b.runsConceded
          )
          .slice(0, 10);

        if (active) {
          setBattingLeaders(batting);
          setBowlingLeaders(bowling);
          setPlayers(players);
          setTournamentComplete(allMatchesComplete);
          setAwardSetupError(awardResult.error?.message || null);
          setAwardPublished(Boolean(awardResult.data?.is_published));
          if (!awardSelectionDirty.current) {
            setSelectedAwardPlayerId(awardResult.data?.player_id || '');
          }
          setError(null);
        }
      } catch (loadError) {
        console.error('Error loading tournament stats:', loadError);
        if (active) {
          setError(
            loadError instanceof Error
              ? loadError.message
              : 'Unable to load tournament statistics.'
          );
        }
      } finally {
        refreshInProgress = false;
        if (active && showLoader) setLoading(false);
      }
    };

    loadStats(true);
    const channel = supabase
      .channel('admin-tournament-stats-realtime')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'deliveries' }, () =>
        loadStats()
      )
      .on('postgres_changes', { event: '*', schema: 'public', table: 'players' }, () =>
        loadStats()
      )
      .on('postgres_changes', { event: '*', schema: 'public', table: 'teams' }, () =>
        loadStats()
      )
      .on('postgres_changes', { event: '*', schema: 'public', table: 'matches' }, () =>
        loadStats()
      )
      .on('postgres_changes', { event: '*', schema: 'public', table: 'tournament_awards' }, () =>
        loadStats()
      )
      .subscribe();

    const pollTimer = window.setInterval(() => {
      if (document.visibilityState === 'visible') loadStats();
    }, 10000);
    const handleFocus = () => loadStats();
    window.addEventListener('focus', handleFocus);

    return () => {
      active = false;
      window.clearInterval(pollTimer);
      window.removeEventListener('focus', handleFocus);
      supabase.removeChannel(channel);
    };
  }, [refreshRequest]);

  const publishPlayerOfTournament = async () => {
    if (!selectedAwardPlayerId || awardSetupError) return;

    setAwardSaving(true);
    setAwardMessage(null);
    setAwardMessageIsError(false);
    try {
      const { error: saveError } = await supabase.from('tournament_awards').upsert(
        {
          id: 'player_of_tournament',
          player_id: selectedAwardPlayerId,
          is_published: true,
          updated_at: new Date().toISOString(),
        },
        { onConflict: 'id' }
      );
      if (saveError) throw new Error(saveError.message);

      awardSelectionDirty.current = false;
      setAwardPublished(true);
      setAwardMessage('Player of the Tournament published to the user stats page.');
    } catch (saveError) {
      console.error('Error publishing Player of the Tournament:', saveError);
      setAwardMessageIsError(true);
      setAwardMessage(
        saveError instanceof Error ? saveError.message : 'Unable to publish the award.'
      );
    } finally {
      setAwardSaving(false);
    }
  };

  const removePlayerOfTournament = async () => {
    if (!awardPublished) {
      awardSelectionDirty.current = true;
      setSelectedAwardPlayerId('');
      setAwardMessage(null);
      setAwardMessageIsError(false);
      return;
    }

    setAwardSaving(true);
    setAwardMessage(null);
    setAwardMessageIsError(false);
    try {
      const { error: saveError } = await supabase.from('tournament_awards').upsert(
        {
          id: 'player_of_tournament',
          player_id: null,
          is_published: false,
          updated_at: new Date().toISOString(),
        },
        { onConflict: 'id' }
      );
      if (saveError) throw new Error(saveError.message);

      awardSelectionDirty.current = false;
      setSelectedAwardPlayerId('');
      setAwardPublished(false);
      setAwardMessage('Published winner removed.');
    } catch (saveError) {
      console.error('Error removing Player of the Tournament:', saveError);
      setAwardMessageIsError(true);
      setAwardMessage(
        saveError instanceof Error ? saveError.message : 'Unable to remove the published winner.'
      );
    } finally {
      setAwardSaving(false);
    }
  };

  const topRunScorer = battingLeaders[0];
  const topWicketTaker = bowlingLeaders[0];

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="flex items-center gap-2 text-2xl font-extrabold text-blue-950">
            <BarChart3 className="h-6 w-6 text-blue-600" />
            Tournament Stats
          </h1>
          <p className="text-sm text-slate-600">
            Live batting and bowling leaders, updated as match scores change.
          </p>
        </div>
        <button
          onClick={() => setRefreshRequest((current) => current + 1)}
          disabled={loading}
          className="inline-flex items-center gap-1.5 self-start rounded-xl border border-blue-200 bg-white px-3.5 py-1.5 text-xs font-bold text-blue-700 shadow-sm transition hover:bg-blue-50 disabled:opacity-60 sm:self-auto"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
          Refresh Stats
        </button>
      </div>

      {error && (
        <div
          role="alert"
          className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm font-medium text-red-700"
        >
          Could not load tournament stats: {error}
        </div>
      )}

      <section className="rounded-2xl border border-amber-200 bg-gradient-to-r from-amber-50 via-white to-orange-50 p-5 shadow-sm">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-start gap-3">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-amber-100 text-amber-700">
              <Trophy className="h-5 w-5" />
            </span>
            <div>
              <h2 className="font-extrabold text-blue-950">Player of the Tournament</h2>
              <p className="mt-1 text-sm text-slate-600">
                {awardSetupError
                  ? 'Set up the award table in Supabase before publishing the winner.'
                  : tournamentComplete
                  ? 'All matches are finalized. Select and publish the award winner.'
                  : 'Select and publish a player now. The public result appears after all matches are finalized.'}
              </p>
              {awardSetupError && (
                <p className="mt-1 text-xs font-semibold text-amber-800">
                  Run database/player-of-tournament-migration.sql in Supabase SQL Editor, then
                  refresh this page.
                </p>
              )}
              {awardPublished && (
                <p className="mt-1 text-xs font-semibold text-emerald-700">
                  {tournamentComplete
                    ? 'A winner is currently published.'
                    : 'The published result is hidden until all matches are finalized.'}
                </p>
              )}
            </div>
          </div>
          <div className="flex flex-col gap-2 sm:w-[min(100%,520px)] sm:flex-row">
            <select
              aria-label="Select Player of the Tournament"
              value={selectedAwardPlayerId}
              disabled={players.length === 0 || awardSaving || Boolean(awardSetupError)}
              onChange={(event) => {
                awardSelectionDirty.current = true;
                setSelectedAwardPlayerId(event.target.value);
                setAwardMessage(null);
                setAwardMessageIsError(false);
              }}
              className="min-w-0 flex-1 rounded-xl border border-blue-200 bg-white px-3 py-2 text-sm text-blue-950 outline-none transition focus:border-blue-500 focus:ring-2 focus:ring-blue-100 disabled:bg-slate-50 disabled:text-slate-400"
            >
              <option value="">Select a player</option>
              {players.map((player) => (
                <option key={player.id} value={player.id}>
                  {player.name}
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={publishPlayerOfTournament}
              disabled={
                !selectedAwardPlayerId ||
                awardSaving ||
                Boolean(awardSetupError)
              }
              className="inline-flex shrink-0 items-center justify-center rounded-xl bg-amber-600 px-4 py-2 text-sm font-bold text-white transition hover:bg-amber-700 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {awardSaving ? 'Publishing...' : awardPublished ? 'Update winner' : 'Publish winner'}
            </button>
            {(selectedAwardPlayerId || awardPublished) && (
              <button
                type="button"
                onClick={removePlayerOfTournament}
                disabled={awardSaving || Boolean(awardSetupError)}
                className="inline-flex shrink-0 items-center justify-center rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm font-bold text-slate-600 transition hover:border-red-200 hover:bg-red-50 hover:text-red-700 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {awardPublished ? 'Remove winner' : 'Clear'}
              </button>
            )}
          </div>
        </div>
        {awardMessage && (
          <p
            role="status"
            className={`mt-3 text-sm font-semibold ${
              awardMessageIsError ? 'text-red-700' : 'text-emerald-700'
            }`}
          >
            {awardMessage}
          </p>
        )}
      </section>

      <div className="grid gap-4 md:grid-cols-2">
        <div className="flex items-center justify-between gap-4 rounded-2xl border border-blue-100 bg-white p-5 shadow-sm">
          <div className="min-w-0">
            <p className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-blue-600">
              <Trophy className="h-4 w-4" />
              Most Runs
            </p>
            <p className="mt-2 truncate text-lg font-extrabold text-blue-950">
              {topRunScorer?.name || (loading ? 'Loading...' : 'No batting stats yet')}
            </p>
            {topRunScorer && (
              <p className="mt-0.5 truncate text-xs font-semibold text-slate-500">
                {topRunScorer.teamName} · {topRunScorer.matches} matches
              </p>
            )}
          </div>
          {topRunScorer && (
            <span className="shrink-0 rounded-xl bg-blue-50 px-4 py-2 text-2xl font-black text-blue-800">
              {topRunScorer.runs}
            </span>
          )}
        </div>

        <div className="flex items-center justify-between gap-4 rounded-2xl border border-emerald-100 bg-white p-5 shadow-sm">
          <div className="min-w-0">
            <p className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-emerald-700">
              <Shield className="h-4 w-4" />
              Most Wickets
            </p>
            <p className="mt-2 truncate text-lg font-extrabold text-blue-950">
              {topWicketTaker?.name || (loading ? 'Loading...' : 'No bowling stats yet')}
            </p>
            {topWicketTaker && (
              <p className="mt-0.5 truncate text-xs font-semibold text-slate-500">
                {topWicketTaker.teamName} · {topWicketTaker.matches} matches
              </p>
            )}
          </div>
          {topWicketTaker && (
            <span className="shrink-0 rounded-xl bg-emerald-50 px-4 py-2 text-2xl font-black text-emerald-800">
              {topWicketTaker.wickets}
            </span>
          )}
        </div>
      </div>

      <div className="grid items-start gap-5 lg:grid-cols-2">
        <section className="overflow-hidden rounded-2xl border border-blue-100 bg-white shadow-sm">
          <div className="border-b border-blue-100 bg-blue-50/70 px-4 py-3">
            <h2 className="font-extrabold text-blue-950">Top Run Scorers</h2>
            <p className="text-xs text-slate-500">
              Runs, balls faced, boundaries, average and strike rate
            </p>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[690px] text-left text-xs">
              <thead className="bg-blue-700 text-[10px] uppercase tracking-wide text-white">
                <tr>
                  <th className="px-3 py-2.5">Player</th>
                  <th className="px-2 py-2.5 text-center">Mat</th>
                  <th className="px-2 py-2.5 text-center">Runs</th>
                  <th className="px-2 py-2.5 text-center">BF</th>
                  <th className="px-2 py-2.5 text-center">4s</th>
                  <th className="px-2 py-2.5 text-center">6s</th>
                  <th className="px-2 py-2.5 text-center">Avg</th>
                  <th className="px-3 py-2.5 text-center">SR</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-blue-50">
                {loading ? (
                  <tr>
                    <td colSpan={8} className="py-8 text-center text-slate-500">
                      Loading stats...
                    </td>
                  </tr>
                ) : battingLeaders.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="py-8 text-center text-slate-500">
                      No batting records yet.
                    </td>
                  </tr>
                ) : (
                  battingLeaders.map((player, index) => (
                    <tr key={player.playerId} className="hover:bg-blue-50/50">
                      <td className="px-3 py-2.5">
                        <div className="flex items-center gap-2">
                          <span className="w-5 text-center font-mono font-bold text-slate-400">
                            {index + 1}
                          </span>
                          <div>
                            <p className="font-bold text-blue-950">{player.name}</p>
                            <p className="text-[10px] text-slate-500">{player.teamName}</p>
                          </div>
                        </div>
                      </td>
                      <td className="px-2 py-2.5 text-center">{player.matches}</td>
                      <td className="px-2 py-2.5 text-center font-black text-blue-800">
                        {player.runs}
                      </td>
                      <td className="px-2 py-2.5 text-center">{player.ballsFaced}</td>
                      <td className="px-2 py-2.5 text-center">{player.fours}</td>
                      <td className="px-2 py-2.5 text-center">{player.sixes}</td>
                      <td className="px-2 py-2.5 text-center">
                        {formatRate(player.battingAverage)}
                      </td>
                      <td className="px-3 py-2.5 text-center font-semibold">
                        {formatRate(player.strikeRate)}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </section>

        <section className="overflow-hidden rounded-2xl border border-emerald-100 bg-white shadow-sm">
          <div className="border-b border-emerald-100 bg-emerald-50/70 px-4 py-3">
            <h2 className="font-extrabold text-blue-950">Top Wicket Takers</h2>
            <p className="text-xs text-slate-500">
              Wickets, overs, runs conceded, bowling average and economy
            </p>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[610px] text-left text-xs">
              <thead className="bg-emerald-700 text-[10px] uppercase tracking-wide text-white">
                <tr>
                  <th className="px-3 py-2.5">Player</th>
                  <th className="px-2 py-2.5 text-center">Mat</th>
                  <th className="px-2 py-2.5 text-center">Overs</th>
                  <th className="px-2 py-2.5 text-center">Runs</th>
                  <th className="px-2 py-2.5 text-center">Wkts</th>
                  <th className="px-2 py-2.5 text-center">Avg</th>
                  <th className="px-3 py-2.5 text-center">Econ</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-emerald-50">
                {loading ? (
                  <tr>
                    <td colSpan={7} className="py-8 text-center text-slate-500">
                      Loading stats...
                    </td>
                  </tr>
                ) : bowlingLeaders.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="py-8 text-center text-slate-500">
                      No bowling records yet.
                    </td>
                  </tr>
                ) : (
                  bowlingLeaders.map((player, index) => (
                    <tr key={player.playerId} className="hover:bg-emerald-50/50">
                      <td className="px-3 py-2.5">
                        <div className="flex items-center gap-2">
                          <span className="w-5 text-center font-mono font-bold text-slate-400">
                            {index + 1}
                          </span>
                          <div>
                            <p className="font-bold text-blue-950">{player.name}</p>
                            <p className="text-[10px] text-slate-500">{player.teamName}</p>
                          </div>
                        </div>
                      </td>
                      <td className="px-2 py-2.5 text-center">{player.matches}</td>
                      <td className="px-2 py-2.5 text-center">
                        {formatOvers(player.ballsBowled)}
                      </td>
                      <td className="px-2 py-2.5 text-center">{player.runsConceded}</td>
                      <td className="px-2 py-2.5 text-center font-black text-emerald-800">
                        {player.wickets}
                      </td>
                      <td className="px-2 py-2.5 text-center">
                        {formatRate(player.bowlingAverage)}
                      </td>
                      <td className="px-3 py-2.5 text-center font-semibold">
                        {formatRate(player.economy)}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </section>
      </div>
    </div>
  );
}
