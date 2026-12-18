'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import {
  PlayCircle,
  PlusCircle,
  Trophy,
  RefreshCw,
  CloudRain,
  Ban,
  Calendar,
  CheckCircle2,
  X,
  AlertCircle,
  Check,
  Zap,
  AlertTriangle,
  Edit3,
  Trash2,
} from 'lucide-react';
import { supabase } from '@/lib/supabaseClient';
import {
  encodeMatchRules,
  getMatchBallsPerOver,
  getMatchMaxWickets,
  parseMatchRules,
} from '@/lib/matchRules';
import { Match, Team } from '@/types/cricket';
import TeamLogo from '@/components/TeamLogo';

interface MatchWithTeams extends Omit<Match, 'team_a' | 'team_b' | 'team_a_id' | 'team_b_id'> {
  team_a_id?: string | null;
  team_b_id?: string | null;
  team_a?: Team | null;
  team_b?: Team | null;
}

interface MatchEditForm {
  stageName: string;
  teamAId: string;
  teamBId: string;
  matchDate: string;
  totalOvers: number;
  maxWickets: number;
  ballsPerOver: number;
  venue: string;
}

function toLocalDateTime(value?: string | null): string {
  const date = value ? new Date(value) : new Date();
  if (Number.isNaN(date.getTime())) return '';
  date.setMinutes(date.getMinutes() - date.getTimezoneOffset());
  return date.toISOString().slice(0, 16);
}

function extractSlotName(statusNote: string | null | undefined, slot: 'A' | 'B'): string {
  const cleanNote = parseMatchRules(statusNote).cleanNote;
  if (!cleanNote) return 'TBD (To Be Decided)';
  if (cleanNote.includes('[') && cleanNote.includes(']')) {
    const inside = cleanNote.split('[')[1].split(']')[0];
    if (inside.includes(' vs ')) {
      const parts = inside.split(' vs ');
      if (slot === 'A') return parts[0].replace('TBD:', '').trim();
      if (slot === 'B') return parts[1].replace('TBD:', '').trim();
    }
  }
  return slot === 'A' ? 'TBD (Winner Match A)' : 'TBD (Winner Match B)';
}

// Helper to find which completed match produced the winner for a given TBD slot
function resolveSourceMatch(slotText: string, allMatches: MatchWithTeams[]): MatchWithTeams | null {
  const text = (slotText || '').toLowerCase();

  // 1. Direct match reference: "(Match 1)", "Match 2", "M#1"
  const matchNum = text.match(/(?:match|m#)\s*(\d+)/i);
  if (matchNum) {
    const targetNum = parseInt(matchNum[1], 10);
    const found = allMatches.find((m) => m.match_number === targetNum);
    if (found) return found;
  }

  // 2. Quarter-Final reference: "Quarter-Final 1", "QF1", "QF 1"
  const qfMatch = text.match(/(?:quarter[- ]?final|qf)\s*(\d+)/i);
  if (qfMatch) {
    const qfNum = parseInt(qfMatch[1], 10);
    const found = allMatches.find((m) => {
      const note = (m.status_note || '').toLowerCase();
      return (
        note.includes(`quarter-final ${qfNum}`) ||
        note.includes(`quarter-final${qfNum}`) ||
        note.includes(`qf ${qfNum}`) ||
        note.includes(`qf${qfNum}`) ||
        m.match_number === qfNum
      );
    });
    if (found) return found;
  }

  // 3. Semi-Final reference: "Semi-Final 1", "SF1", "SF 1"
  const sfMatch = text.match(/(?:semi[- ]?final|sf)\s*(\d+)/i);
  if (sfMatch) {
    const sfNum = parseInt(sfMatch[1], 10);
    const found = allMatches.find((m) => {
      const note = (m.status_note || '').toLowerCase();
      return (
        note.includes(`semi-final ${sfNum}`) ||
        note.includes(`semi-final${sfNum}`) ||
        note.includes(`sf ${sfNum}`) ||
        note.includes(`sf${sfNum}`)
      );
    });
    if (found) return found;
  }

  return null;
}

export default function MatchesPage() {
  const [matches, setMatches] = useState<MatchWithTeams[]>([]);
  const [allTeams, setAllTeams] = useState<Team[]>([]);
  const [loading, setLoading] = useState(true);
  const [autoAdvanceNotice, setAutoAdvanceNotice] = useState<string | null>(null);
  const [autoAdvancing, setAutoAdvancing] = useState(false);
  const [deletingMatchId, setDeletingMatchId] = useState<string | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [matchToDelete, setMatchToDelete] = useState<MatchWithTeams | null>(null);
  const [showDeleteUpcomingConfirm, setShowDeleteUpcomingConfirm] = useState(false);
  const [deletingUpcomingMatches, setDeletingUpcomingMatches] = useState(false);
  const [deleteUpcomingError, setDeleteUpcomingError] = useState<string | null>(null);
  const [deleteUpcomingNotice, setDeleteUpcomingNotice] = useState<string | null>(null);
  const [editingMatch, setEditingMatch] = useState<MatchWithTeams | null>(null);
  const [editForm, setEditForm] = useState<MatchEditForm | null>(null);
  const [savingMatchEdit, setSavingMatchEdit] = useState(false);
  const [editError, setEditError] = useState<string | null>(null);

  // Assign Qualified Teams Modal
  const [qualifyingMatch, setQualifyingMatch] = useState<MatchWithTeams | null>(null);
  const [selectedTeamAId, setSelectedTeamAId] = useState<string>('');
  const [selectedTeamBId, setSelectedTeamBId] = useState<string>('');
  const [tiedSrcA, setTiedSrcA] = useState<MatchWithTeams | null>(null);
  const [tiedSrcB, setTiedSrcB] = useState<MatchWithTeams | null>(null);
  const [assigningLoading, setAssigningLoading] = useState(false);
  const [assignError, setAssignError] = useState<string | null>(null);

  // Automatic playoff bracket resolver: fills completed match winners into TBD slots
  const autoAdvanceMatches = async (
    currentMatches: MatchWithTeams[],
    teamsList: Team[],
    showNotice = false
  ) => {
    setAutoAdvancing(true);
    let updatedCount = 0;
    const workingMatches = [...currentMatches];

    // Two passes so QF -> Semi-Final advances, then Semi-Final -> Grand Final can also advance
    for (let pass = 0; pass < 2; pass++) {
      let passUpdated = false;

      for (let i = 0; i < workingMatches.length; i++) {
        const m = workingMatches[i];
        if (m.status !== 'upcoming') continue;
        if (m.team_a_id && m.team_b_id) continue;

        let newTeamAId = m.team_a_id || null;
        let newTeamBId = m.team_b_id || null;
        let matchChanged = false;

        // Check Slot A if not set
        if (!newTeamAId) {
          const slotA = extractSlotName(m.status_note, 'A');
          const srcA = resolveSourceMatch(slotA, workingMatches);
          if (srcA && srcA.status === 'completed' && srcA.winner_team_id) {
            newTeamAId = srcA.winner_team_id;
            matchChanged = true;
          }
        }

        // Check Slot B if not set
        if (!newTeamBId) {
          const slotB = extractSlotName(m.status_note, 'B');
          const srcB = resolveSourceMatch(slotB, workingMatches);
          if (srcB && srcB.status === 'completed' && srcB.winner_team_id) {
            newTeamBId = srcB.winner_team_id;
            matchChanged = true;
          }
        }

        if (matchChanged) {
          const { error } = await supabase
            .from('matches')
            .update({
              team_a_id: newTeamAId,
              team_b_id: newTeamBId,
            })
            .eq('id', m.id);

          if (!error) {
            const tA = teamsList.find((t) => t.id === newTeamAId) || null;
            const tB = teamsList.find((t) => t.id === newTeamBId) || null;
            workingMatches[i] = {
              ...m,
              team_a_id: newTeamAId,
              team_b_id: newTeamBId,
              team_a: tA,
              team_b: tB,
            };
            passUpdated = true;
            updatedCount++;
          }
        }
      }

      if (!passUpdated) break;
    }

    if (updatedCount > 0) {
      setMatches([...workingMatches]);
      setAutoAdvanceNotice(`⚡ Auto-advanced ${updatedCount} team slot(s) into playoff bracket!`);
      setTimeout(() => setAutoAdvanceNotice(null), 7000);
    } else if (showNotice) {
      setAutoAdvanceNotice('All available match winners have already been advanced.');
      setTimeout(() => setAutoAdvanceNotice(null), 4000);
    }

    setAutoAdvancing(false);
  };

  const fetchData = async () => {
    setLoading(true);
    const [matchesRes, teamsRes] = await Promise.all([
      supabase
        .from('matches')
        .select('*, team_a:team_a_id(*), team_b:team_b_id(*)')
        .order('match_number', { ascending: true }),
      supabase.from('teams').select('*').order('name'),
    ]);

    if (!matchesRes.error && matchesRes.data && teamsRes.data) {
      let localNotes: Record<number, string> = {};
      try {
        localNotes = JSON.parse(localStorage.getItem('cricket_fiesta_fixture_notes') || '{}');
      } catch {}

      const sorted = [...matchesRes.data].sort((a: any, b: any) => {
        const numA = typeof a.match_number === 'number' ? a.match_number : 9999;
        const numB = typeof b.match_number === 'number' ? b.match_number : 9999;
        if (numA !== numB) return numA - numB;
        return new Date(a.match_date || 0).getTime() - new Date(b.match_date || 0).getTime();
      });

      const enhanced: MatchWithTeams[] = sorted.map((m: any) => ({
        ...m,
        status_note: m.status_note || localNotes[m.match_number] || null,
      }));

      setMatches(enhanced);
      setAllTeams(teamsRes.data);

      // Automatically advance any qualified winners into TBD playoff fixtures!
      await autoAdvanceMatches(enhanced, teamsRes.data);
    } else {
      if (matchesRes.data) setMatches(matchesRes.data as any);
      if (teamsRes.data) setAllTeams(teamsRes.data);
    }
    setLoading(false);
  };

  useEffect(() => {
    fetchData();
  }, []);

  const handleDeleteMatch = async () => {
    if (!matchToDelete) return;
    const match = matchToDelete;
    const teamsLabel = [match.team_a?.name, match.team_b?.name].filter(Boolean).join(' vs ');
    const matchLabel = `Match #${match.match_number ?? '—'}${teamsLabel ? ` (${teamsLabel})` : ''}`;
    setDeletingMatchId(match.id);
    setDeleteError(null);
    try {
      const { data, error } = await supabase
        .from('matches')
        .delete()
        .eq('id', match.id)
        .select('id')
        .maybeSingle();

      if (error) throw error;
      if (!data) {
        throw new Error(`${matchLabel} could not be found or removed.`);
      }

      setMatches((previous) => previous.filter((item) => item.id !== match.id));
      setMatchToDelete(null);
      setDeleteError(null);
    } catch (error) {
      setDeleteError(
        error instanceof Error ? error.message : 'Failed to remove the match.'
      );
    } finally {
      setDeletingMatchId(null);
    }
  };

  const handleDeleteUpcomingMatches = async () => {
    const upcomingIds = matches
      .filter((match) => match.status === 'upcoming')
      .map((match) => match.id);
    if (upcomingIds.length === 0) {
      setShowDeleteUpcomingConfirm(false);
      return;
    }

    setDeletingUpcomingMatches(true);
    setDeleteUpcomingError(null);
    setDeleteUpcomingNotice(null);
    try {
      const { data, error } = await supabase
        .from('matches')
        .delete()
        .in('id', upcomingIds)
        .select('id');

      if (error) throw error;

      const deletedIds = (data || []).map((match) => match.id);
      if (deletedIds.length !== upcomingIds.length) {
        await fetchData();
        throw new Error(
          `Only ${deletedIds.length} of ${upcomingIds.length} upcoming matches were removed. Refresh and check your database permissions.`
        );
      }

      const deletedIdSet = new Set(deletedIds);
      setMatches((previous) => previous.filter((match) => !deletedIdSet.has(match.id)));
      setShowDeleteUpcomingConfirm(false);
      setDeleteUpcomingNotice(
        `Deleted ${deletedIds.length} upcoming fixture${deletedIds.length === 1 ? '' : 's'} with all related innings, scorecards, and ball-by-ball data. Live, paused, and completed matches were kept.`
      );
    } catch (error) {
      setDeleteUpcomingError(
        error instanceof Error ? error.message : 'Failed to delete upcoming matches.'
      );
    } finally {
      setDeletingUpcomingMatches(false);
    }
  };

  const openEditMatch = (match: MatchWithTeams) => {
    const parsedRules = parseMatchRules(match.status_note);
    setEditingMatch(match);
    setEditForm({
      stageName: parsedRules.cleanNote || `Match #${match.match_number ?? ''}`,
      teamAId: match.team_a_id || '',
      teamBId: match.team_b_id || '',
      matchDate: toLocalDateTime(match.match_date),
      totalOvers: match.total_overs,
      maxWickets: getMatchMaxWickets(match),
      ballsPerOver: getMatchBallsPerOver(match),
      venue: match.venue || '',
    });
    setEditError(null);
  };

  const handleSaveMatchEdit = async () => {
    if (!editingMatch || !editForm) return;
    if (
      editForm.teamAId &&
      editForm.teamBId &&
      editForm.teamAId === editForm.teamBId
    ) {
      setEditError('Team A and Team B must be different.');
      return;
    }
    if (!Number.isInteger(editForm.totalOvers) || editForm.totalOvers < 1 || editForm.totalOvers > 50) {
      setEditError('Overs must be a whole number between 1 and 50.');
      return;
    }
    if (!Number.isInteger(editForm.ballsPerOver) || editForm.ballsPerOver < 1 || editForm.ballsPerOver > 12) {
      setEditError('Balls per over must be a whole number between 1 and 12.');
      return;
    }
    if (!Number.isInteger(editForm.maxWickets) || editForm.maxWickets < 1 || editForm.maxWickets > 15) {
      setEditError('Max wickets must be a whole number between 1 and 15.');
      return;
    }

    const matchDate = new Date(editForm.matchDate);
    if (!editForm.matchDate || Number.isNaN(matchDate.getTime())) {
      setEditError('Choose a valid match date and time.');
      return;
    }

    setSavingMatchEdit(true);
    setEditError(null);
    try {
      const payload = {
        team_a_id: editForm.teamAId || null,
        team_b_id: editForm.teamBId || null,
        match_date: matchDate.toISOString(),
        total_overs: editForm.totalOvers,
        max_wickets: editForm.maxWickets,
        venue: editForm.venue.trim() || null,
        status_note: encodeMatchRules(editForm.stageName.trim() || null, {
          ballsPerOver: editForm.ballsPerOver,
          maxWickets: editForm.maxWickets,
          dls: parseMatchRules(editingMatch.status_note).dls,
        }),
      };
      let { data, error } = await supabase
        .from('matches')
        .update(payload)
        .eq('id', editingMatch.id)
        .select('id')
        .maybeSingle();

      if (error?.message.toLowerCase().includes('max_wickets')) {
        const fallbackPayload: Partial<typeof payload> = { ...payload };
        delete fallbackPayload.max_wickets;
        const retry = await supabase
          .from('matches')
          .update(fallbackPayload)
          .eq('id', editingMatch.id)
          .select('id')
          .maybeSingle();
        data = retry.data;
        error = retry.error;
      }

      if (error) throw error;
      if (!data) throw new Error('The match could not be found or updated.');

      const teamA = allTeams.find((team) => team.id === editForm.teamAId) || null;
      const teamB = allTeams.find((team) => team.id === editForm.teamBId) || null;
      setMatches((previous) =>
        previous.map((match) =>
          match.id === editingMatch.id
            ? {
                ...match,
                status_note: payload.status_note,
                team_a_id: editForm.teamAId || null,
                team_b_id: editForm.teamBId || null,
                team_a: teamA,
                team_b: teamB,
                match_date: matchDate.toISOString(),
                total_overs: editForm.totalOvers,
                max_wickets: editForm.maxWickets,
                balls_per_over: editForm.ballsPerOver,
                venue: editForm.venue.trim() || undefined,
              }
            : match
        )
      );
      setEditingMatch(null);
      setEditForm(null);
    } catch (error) {
      setEditError(error instanceof Error ? error.message : 'Failed to update the match.');
    } finally {
      setSavingMatchEdit(false);
    }
  };

  const openAssignModal = (match: MatchWithTeams) => {
    setQualifyingMatch(match);
    const slotA = extractSlotName(match.status_note, 'A');
    const slotB = extractSlotName(match.status_note, 'B');
    const srcA = resolveSourceMatch(slotA, matches);
    const srcB = resolveSourceMatch(slotB, matches);

    // Auto-predict winner from source matches if known
    setSelectedTeamAId(match.team_a_id || srcA?.winner_team_id || '');
    setSelectedTeamBId(match.team_b_id || srcB?.winner_team_id || '');

    // Check if source match ended in a tie
    const isTiedA =
      srcA?.status === 'completed' &&
      !srcA.winner_team_id &&
      (srcA.win_margin?.toLowerCase().includes('tie') || false);
    const isTiedB =
      srcB?.status === 'completed' &&
      !srcB.winner_team_id &&
      (srcB.win_margin?.toLowerCase().includes('tie') || false);

    setTiedSrcA(isTiedA ? srcA : null);
    setTiedSrcB(isTiedB ? srcB : null);
    setAssignError(null);
  };

  const handleSaveQualifiedTeams = async () => {
    if (!qualifyingMatch) return;
    if (!selectedTeamAId || !selectedTeamBId) {
      setAssignError('Please select both Team A and Team B.');
      return;
    }
    if (selectedTeamAId === selectedTeamBId) {
      setAssignError('Team A and Team B cannot be the same team.');
      return;
    }

    setAssigningLoading(true);
    setAssignError(null);

    // 1. Update this playoff match
    const { error } = await supabase
      .from('matches')
      .update({
        team_a_id: selectedTeamAId,
        team_b_id: selectedTeamBId,
      })
      .eq('id', qualifyingMatch.id);

    if (error) {
      setAssignError(`Failed to save teams: ${error.message}`);
      setAssigningLoading(false);
      return;
    }

    // 2. If tied match had its winner chosen, also update that source match in Supabase
    if (tiedSrcA && (selectedTeamAId === tiedSrcA.team_a_id || selectedTeamAId === tiedSrcA.team_b_id)) {
      const winnerName = allTeams.find((t) => t.id === selectedTeamAId)?.name || 'Team';
      await supabase
        .from('matches')
        .update({
          winner_team_id: selectedTeamAId,
          win_margin: `${winnerName} won Super Over`,
        })
        .eq('id', tiedSrcA.id);
    }
    if (tiedSrcB && (selectedTeamBId === tiedSrcB.team_a_id || selectedTeamBId === tiedSrcB.team_b_id)) {
      const winnerName = allTeams.find((t) => t.id === selectedTeamBId)?.name || 'Team';
      await supabase
        .from('matches')
        .update({
          winner_team_id: selectedTeamBId,
          win_margin: `${winnerName} won Super Over`,
        })
        .eq('id', tiedSrcB.id);
    }

    // 3. Update local state
    const tA = allTeams.find((t) => t.id === selectedTeamAId) || null;
    const tB = allTeams.find((t) => t.id === selectedTeamBId) || null;

    setMatches((prev) =>
      prev.map((m) =>
        m.id === qualifyingMatch.id
          ? {
              ...m,
              team_a_id: selectedTeamAId,
              team_b_id: selectedTeamBId,
              team_a: tA,
              team_b: tB,
            }
          : m
      )
    );

    setAssigningLoading(false);
    setQualifyingMatch(null);
  };

  // Find completed matches with winners for smart quick-fill
  const completedWinners = matches
    .filter((m) => m.status === 'completed' && m.winner_team_id)
    .map((m) => {
      const winner = allTeams.find((t) => t.id === m.winner_team_id);
      return {
        matchNumber: m.match_number,
        winnerTeam: winner,
      };
    })
    .filter((w) => Boolean(w.winnerTeam));
  const upcomingMatchCount = matches.filter((match) => match.status === 'upcoming').length;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-extrabold text-blue-950 flex items-center gap-2">
            <PlayCircle className="w-6 h-6 text-blue-600" />
            Tournament Matches
          </h1>
          <p className="text-sm text-slate-600">Fixtures, live scoring console, and results</p>
        </div>
        <div className="flex flex-wrap items-center justify-end gap-2">
          <Link
            href="/matches/schedule"
            className="flex items-center gap-1.5 bg-blue-600 hover:bg-blue-700 text-white px-3.5 py-2 rounded-xl text-xs font-bold shadow-xs transition"
            title="Add one match without replacing existing fixtures"
          >
            <PlusCircle className="w-3.5 h-3.5" />
            <span>Add Match</span>
          </Link>
          <button
            onClick={fetchData}
            className="flex items-center gap-1.5 px-3 py-2 text-blue-700 hover:bg-blue-50 bg-white border border-blue-200 rounded-xl shadow-xs text-xs font-bold transition"
            title="Refresh Matches"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>
          {matches.length > 0 && (
            <Link
              href="/matches/schedule"
              className="flex items-center gap-1.5 bg-indigo-50 hover:bg-indigo-100 text-indigo-700 border border-indigo-200 px-3.5 py-2 rounded-xl text-xs font-bold shadow-xs transition"
              title="View locked fixtures and add new matches"
            >
              <Calendar className="w-3.5 h-3.5 text-indigo-600" />
              <span>View Fixtures</span>
            </Link>
          )}
          <button
            type="button"
            onClick={() => {
              setDeleteUpcomingError(null);
              setShowDeleteUpcomingConfirm(true);
            }}
            disabled={deletingUpcomingMatches || upcomingMatchCount === 0}
            className="flex items-center gap-1.5 rounded-xl border border-red-200 bg-red-50 px-3.5 py-2 text-xs font-bold text-red-700 shadow-xs transition hover:bg-red-100 disabled:cursor-not-allowed disabled:opacity-50"
            title={`Delete all upcoming fixtures (${upcomingMatchCount}), preserving live and completed matches`}
          >
            <Trash2 className="h-3.5 w-3.5" />
            <span>Delete Fixtures ({upcomingMatchCount})</span>
          </button>
        </div>
      </div>

      {deleteUpcomingNotice && (
        <div role="status" className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm font-semibold text-emerald-800">
          {deleteUpcomingNotice}
        </div>
      )}

      {deleteUpcomingError && !showDeleteUpcomingConfirm && (
        <div role="alert" className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm font-semibold text-red-700">
          {deleteUpcomingError}
        </div>
      )}

      {loading ? (
        <div className="text-center py-16 text-slate-500">Loading matches...</div>
      ) : matches.length === 0 ? (
        <div className="bg-white border border-blue-100 rounded-2xl p-12 text-center space-y-4 shadow-sm">
          <div className="w-16 h-16 rounded-full bg-blue-50 flex items-center justify-center mx-auto text-blue-600">
            <Trophy className="w-8 h-8" />
          </div>
          <h3 className="text-lg font-bold text-blue-950">No matches scheduled</h3>
          <p className="text-sm text-slate-600 max-w-sm mx-auto">
            Schedule a match between two registered teams to start scoring.
          </p>
          <div className="flex items-center justify-center gap-3 flex-wrap pt-2">
            <Link
              href="/matches/schedule"
              className="inline-flex items-center gap-2 px-5 py-2.5 bg-gradient-to-r from-blue-700 to-indigo-600 hover:from-blue-800 hover:to-indigo-700 text-white font-bold rounded-xl text-sm shadow-md transition"
            >
              <PlusCircle className="w-4 h-4" />
              Add Match
            </Link>
            <Link
              href="/matches/schedule"
              className="inline-flex items-center gap-2 px-5 py-2.5 bg-white hover:bg-blue-50 text-blue-800 border border-blue-200 font-bold rounded-xl text-sm transition"
            >
              <Calendar className="w-4 h-4" />
              Schedule Tournament Fixtures
            </Link>
          </div>
        </div>
      ) : (
        <div className="space-y-4">
          {matches.map((match) => {
            const hasBothTeams = Boolean(match.team_a_id && match.team_b_id);
            const parsedRules = parseMatchRules(match.status_note);
            const slotAName = match.team_a?.name || extractSlotName(match.status_note, 'A');
            const slotBName = match.team_b?.name || extractSlotName(match.status_note, 'B');
            const isTbdMatch = !hasBothTeams;
            const stageTitle = parsedRules.cleanNote?.split(' • ')[0] || null;
            const matchBpo = getMatchBallsPerOver(match);
            const matchWkts = getMatchMaxWickets(match);

            return (
              <div
                key={match.id}
                className={`bg-white border rounded-2xl p-5 shadow-sm transition flex flex-col sm:flex-row sm:items-center justify-between gap-4 ${
                  isTbdMatch
                    ? 'border-amber-200 hover:border-amber-300'
                    : 'border-blue-100 hover:border-blue-300'
                }`}
              >
                <div className="space-y-3">
                  <div className="flex items-center gap-4 sm:gap-6 flex-wrap sm:flex-nowrap">
                    {/* Team A */}
                    <div className="flex items-center gap-3 min-w-[160px] sm:min-w-[200px]">
                      {match.team_a ? (
                        <TeamLogo
                          name={match.team_a.name}
                          shortName={match.team_a.short_name}
                          logoUrl={match.team_a.logo_url}
                          size={42}
                        />
                      ) : (
                        <div className="w-10 h-10 rounded-xl bg-amber-50 border border-amber-300 text-amber-800 flex items-center justify-center font-extrabold text-xs flex-shrink-0 shadow-2xs">
                          TBD
                        </div>
                      )}
                      <div className="min-w-0">
                        <h4
                          className={`font-bold text-sm ${
                            match.team_a ? 'text-blue-950' : 'text-slate-800'
                          }`}
                        >
                          {slotAName}
                        </h4>
                        {match.team_a ? (
                          <span className="text-xs font-mono font-semibold text-blue-600">
                            {match.team_a.short_name}
                          </span>
                        ) : null}
                      </div>
                    </div>

                    <div className="relative flex items-center justify-center flex-shrink-0">
                      <span className="absolute w-7 h-7 rounded-full bg-blue-500/25 animate-ping" />
                      <span className="relative z-10 w-7 h-7 rounded-full bg-gradient-to-tr from-blue-700 via-indigo-600 to-blue-500 text-white font-black text-[10px] flex items-center justify-center shadow-md shadow-blue-500/30 border border-white/60 tracking-wider">
                        VS
                      </span>
                    </div>

                    {/* Team B */}
                    <div className="flex items-center gap-3 min-w-[160px] sm:min-w-[200px]">
                      {match.team_b ? (
                        <TeamLogo
                          name={match.team_b.name}
                          shortName={match.team_b.short_name}
                          logoUrl={match.team_b.logo_url}
                          size={42}
                        />
                      ) : (
                        <div className="w-10 h-10 rounded-xl bg-amber-50 border border-amber-300 text-amber-800 flex items-center justify-center font-extrabold text-xs flex-shrink-0 shadow-2xs">
                          TBD
                        </div>
                      )}
                      <div className="min-w-0">
                        <h4
                          className={`font-bold text-sm ${
                            match.team_b ? 'text-blue-950' : 'text-slate-800'
                          }`}
                        >
                          {slotBName}
                        </h4>
                        {match.team_b ? (
                          <span className="text-xs font-mono font-semibold text-blue-600">
                            {match.team_b.short_name}
                          </span>
                        ) : null}
                      </div>
                    </div>
                  </div>

                  {/* Clean info bar */}
                  <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
                    <span className="font-extrabold text-blue-950 bg-blue-50 px-2 py-0.5 rounded-md">
                      Match #{match.match_number ?? '—'}
                    </span>

                    {stageTitle && (
                      <span className="font-bold text-indigo-900 bg-indigo-50 border border-indigo-200 px-2 py-0.5 rounded-md">
                        {stageTitle}
                      </span>
                    )}

                    <span>•</span>
                    <span>{match.total_overs} Overs ({matchBpo}b/ov)</span>
                    <span>•</span>
                    <span>Max {matchWkts} Wickets</span>

                    {match.win_margin && (
                      <>
                        <span>•</span>
                        <span className="font-bold text-blue-700">{match.win_margin}</span>
                      </>
                    )}
                  </div>
                </div>

                <div className="flex items-center gap-2.5 flex-wrap">
                  <span
                    className={`text-xs px-3 py-1 rounded-full font-bold uppercase tracking-wider inline-flex items-center gap-1 ${
                      match.status === 'live'
                        ? 'bg-blue-600 text-white animate-pulse'
                        : match.status === 'paused'
                        ? 'bg-blue-100 text-blue-800 border border-blue-300'
                        : match.status === 'suspended' || match.status === 'abandoned'
                        ? 'bg-slate-200 text-slate-700'
                        : match.status === 'completed'
                        ? 'bg-blue-950 text-white'
                        : isTbdMatch
                        ? 'bg-amber-100 text-amber-900 border border-amber-300 font-extrabold'
                        : 'bg-blue-50 text-blue-700 border border-blue-200'
                    }`}
                  >
                    {match.status === 'paused' && <CloudRain className="w-3.5 h-3.5" />}
                    {(match.status === 'suspended' || match.status === 'abandoned') && (
                      <Ban className="w-3.5 h-3.5" />
                    )}
                    {isTbdMatch ? 'TBD Knockout' : match.status}
                  </span>

                  {/* Assign Qualified Teams Button */}
                  {isTbdMatch ? (
                    <button
                      type="button"
                      onClick={() => openAssignModal(match)}
                      className="px-4 py-2 bg-gradient-to-r from-amber-500 to-amber-600 hover:from-amber-600 hover:to-amber-700 text-white rounded-xl text-xs font-extrabold transition flex items-center gap-1.5 shadow-sm active:scale-95"
                    >
                      <Trophy className="w-3.5 h-3.5 text-white" />
                      <span>Assign Qualified Teams</span>
                    </button>
                  ) : (
                    <Link
                      href={`/scorer/${match.id}`}
                      className="px-4 py-2 bg-blue-700 hover:bg-blue-800 text-white rounded-xl text-xs font-bold transition flex items-center gap-1.5 shadow-sm"
                    >
                      <PlayCircle className="w-4 h-4" />
                      Open Scorer
                    </Link>
                  )}
                  <button
                    type="button"
                    disabled
                    title="Saved fixtures are locked. Add a new match instead."
                    className="px-3 py-2 bg-slate-100 text-slate-400 border border-slate-200 rounded-xl text-xs font-bold cursor-not-allowed flex items-center gap-1.5"
                  >
                    <Edit3 className="w-3.5 h-3.5" />
                    Match Locked
                  </button>
                  <button
                    type="button"
                    disabled
                    title="Saved fixtures cannot be removed."
                    className="px-3 py-2 bg-slate-100 text-slate-400 border border-slate-200 rounded-xl text-xs font-bold cursor-not-allowed flex items-center gap-1.5"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    Locked
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {editingMatch && editForm && (
        <div className="fixed inset-0 z-50 bg-blue-950/60 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl max-w-xl w-full p-6 sm:p-7 border border-blue-200 shadow-2xl space-y-5">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div>
                <h3 className="text-lg font-extrabold text-blue-950">Edit Match</h3>
                <p className="text-xs text-slate-500">
                  Match #{editingMatch.match_number ?? '—'} · Update this fixture without replacing the tournament schedule.
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setEditingMatch(null);
                  setEditForm(null);
                }}
                disabled={savingMatchEdit}
                className="p-1.5 text-slate-400 hover:text-slate-600 rounded-xl hover:bg-slate-100 transition"
                aria-label="Close edit match dialog"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {editError && (
              <div role="alert" className="p-3 bg-red-50 border border-red-200 text-red-700 text-sm rounded-xl">
                {editError}
              </div>
            )}

            {editingMatch.status !== 'upcoming' && (
              <p className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-xl p-3">
                This match has started or finished. Team assignments are locked to preserve its score history.
              </p>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <label className="text-xs font-bold text-blue-950 space-y-1.5">
                <span>Stage / match title</span>
                <input
                  type="text"
                  value={editForm.stageName}
                  disabled={editingMatch.status !== 'upcoming' || savingMatchEdit}
                  onChange={(event) => setEditForm({ ...editForm, stageName: event.target.value })}
                  className="w-full px-3 py-2.5 rounded-xl border border-blue-200 bg-white text-sm disabled:bg-slate-100"
                />
              </label>
              <label className="text-xs font-bold text-blue-950 space-y-1.5">
                <span>Team A</span>
                <select
                  value={editForm.teamAId}
                  disabled={editingMatch.status !== 'upcoming' || savingMatchEdit}
                  onChange={(event) => setEditForm({ ...editForm, teamAId: event.target.value })}
                  className="w-full px-3 py-2.5 rounded-xl border border-blue-200 bg-white text-sm disabled:bg-slate-100"
                >
                  <option value="">TBD</option>
                  {allTeams.map((team) => (
                    <option key={team.id} value={team.id}>{team.name}</option>
                  ))}
                </select>
              </label>
              <label className="text-xs font-bold text-blue-950 space-y-1.5">
                <span>Team B</span>
                <select
                  value={editForm.teamBId}
                  disabled={editingMatch.status !== 'upcoming' || savingMatchEdit}
                  onChange={(event) => setEditForm({ ...editForm, teamBId: event.target.value })}
                  className="w-full px-3 py-2.5 rounded-xl border border-blue-200 bg-white text-sm disabled:bg-slate-100"
                >
                  <option value="">TBD</option>
                  {allTeams.map((team) => (
                    <option key={team.id} value={team.id}>{team.name}</option>
                  ))}
                </select>
              </label>
              <label className="text-xs font-bold text-blue-950 space-y-1.5">
                <span>Kickoff date and time</span>
                <input
                  type="datetime-local"
                  required
                  value={editForm.matchDate}
                  disabled={savingMatchEdit}
                  onChange={(event) => setEditForm({ ...editForm, matchDate: event.target.value })}
                  className="w-full px-3 py-2.5 rounded-xl border border-blue-200 bg-white text-sm disabled:bg-slate-100"
                />
                <p className="text-[10px] font-medium text-slate-500">
                  Saving this time updates the User dashboard countdown.
                </p>
              </label>
              <label className="text-xs font-bold text-blue-950 space-y-1.5">
                <span>Venue</span>
                <input
                  type="text"
                  value={editForm.venue}
                  disabled={savingMatchEdit}
                  onChange={(event) => setEditForm({ ...editForm, venue: event.target.value })}
                  className="w-full px-3 py-2.5 rounded-xl border border-blue-200 bg-white text-sm disabled:bg-slate-100"
                />
              </label>
              <label className="text-xs font-bold text-blue-950 space-y-1.5">
                <span>Overs per innings</span>
                <input
                  type="number"
                  min={1}
                  max={50}
                  value={editForm.totalOvers}
                  disabled={editingMatch.status !== 'upcoming' || savingMatchEdit}
                  onChange={(event) => setEditForm({ ...editForm, totalOvers: Number(event.target.value) })}
                  className="w-full px-3 py-2.5 rounded-xl border border-blue-200 bg-white text-sm disabled:bg-slate-100"
                />
              </label>
              <label className="text-xs font-bold text-blue-950 space-y-1.5">
                <span>Balls per over</span>
                <input
                  type="number"
                  min={1}
                  max={12}
                  value={editForm.ballsPerOver}
                  disabled={editingMatch.status !== 'upcoming' || savingMatchEdit}
                  onChange={(event) => setEditForm({ ...editForm, ballsPerOver: Number(event.target.value) })}
                  className="w-full px-3 py-2.5 rounded-xl border border-blue-200 bg-white text-sm disabled:bg-slate-100"
                />
              </label>
              <label className="text-xs font-bold text-blue-950 space-y-1.5">
                <span>Maximum wickets</span>
                <input
                  type="number"
                  min={1}
                  max={15}
                  value={editForm.maxWickets}
                  disabled={editingMatch.status !== 'upcoming' || savingMatchEdit}
                  onChange={(event) => setEditForm({ ...editForm, maxWickets: Number(event.target.value) })}
                  className="w-full px-3 py-2.5 rounded-xl border border-blue-200 bg-white text-sm disabled:bg-slate-100"
                />
              </label>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => {
                  setEditingMatch(null);
                  setEditForm(null);
                }}
                disabled={savingMatchEdit}
                className="px-4 py-2 rounded-xl text-sm font-semibold bg-slate-100 text-slate-700 hover:bg-slate-200 disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleSaveMatchEdit}
                disabled={savingMatchEdit}
                className="px-4 py-2 rounded-xl text-sm font-bold bg-blue-700 text-white hover:bg-blue-800 disabled:opacity-50 flex items-center gap-2"
              >
                <Check className="w-4 h-4" />
                {savingMatchEdit ? 'Saving...' : 'Save Changes'}
              </button>
            </div>
          </div>
        </div>
      )}

      {showDeleteUpcomingConfirm && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-blue-950/60 p-4 backdrop-blur-sm">
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="delete-upcoming-title"
            className="w-full max-w-md space-y-4 rounded-2xl border border-red-200 bg-white p-6 shadow-2xl"
          >
            <div className="flex items-start gap-3">
              <div className="flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-xl bg-red-100 text-red-700">
                <Trash2 className="h-5 w-5" />
              </div>
              <div>
                <h3 id="delete-upcoming-title" className="text-lg font-extrabold text-blue-950">
                  Delete fixtures?
                </h3>
                <p className="mt-1 text-sm text-slate-600">
                  This will remove {upcomingMatchCount} upcoming fixture{upcomingMatchCount === 1 ? '' : 's'}.
                </p>
              </div>
            </div>

            <p className="rounded-xl border border-red-100 bg-red-50 p-3 text-xs text-red-700">
              This cannot be undone. Linked score data will also be removed. Live, paused, and
              completed matches will not be deleted.
            </p>

            {deleteUpcomingError && (
              <div role="alert" className="rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-700">
                {deleteUpcomingError}
              </div>
            )}

            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => {
                  setShowDeleteUpcomingConfirm(false);
                  setDeleteUpcomingError(null);
                }}
                disabled={deletingUpcomingMatches}
                className="rounded-xl bg-slate-100 px-4 py-2 text-sm font-semibold text-slate-700 transition hover:bg-slate-200 disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleDeleteUpcomingMatches}
                disabled={deletingUpcomingMatches || upcomingMatchCount === 0}
                className="rounded-xl bg-red-600 px-4 py-2 text-sm font-bold text-white transition hover:bg-red-700 disabled:opacity-50"
              >
                {deletingUpcomingMatches ? 'Deleting...' : 'Delete Fixtures'}
              </button>
            </div>
          </div>
        </div>
      )}

      {matchToDelete && (
        <div className="fixed inset-0 z-50 bg-blue-950/60 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-md w-full p-6 border border-red-200 shadow-2xl space-y-4">
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-xl bg-red-100 text-red-700 flex items-center justify-center flex-shrink-0">
                <Trash2 className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-lg font-extrabold text-blue-950">Remove this match?</h3>
                <p className="text-sm text-slate-600 mt-1">
                  Match #{matchToDelete.match_number ?? '—'}: {matchToDelete.team_a?.name || 'TBD'} vs {matchToDelete.team_b?.name || 'TBD'}
                </p>
              </div>
            </div>
            <p className="text-xs text-red-700 bg-red-50 border border-red-100 rounded-xl p-3">
              The match and its score data will be permanently removed. This cannot be undone.
            </p>
            {deleteError && (
              <div role="alert" className="p-3 bg-red-50 border border-red-200 text-red-700 text-sm rounded-xl">
                {deleteError}
              </div>
            )}
            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => {
                  setMatchToDelete(null);
                  setDeleteError(null);
                }}
                disabled={deletingMatchId === matchToDelete.id}
                className="px-4 py-2 rounded-xl text-sm font-semibold bg-slate-100 text-slate-700 hover:bg-slate-200 disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleDeleteMatch}
                disabled={deletingMatchId === matchToDelete.id}
                className="px-4 py-2 rounded-xl text-sm font-bold bg-red-600 text-white hover:bg-red-700 disabled:opacity-50"
              >
                {deletingMatchId === matchToDelete.id ? 'Removing...' : 'Confirm Remove'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ======================================================== */}
      {/* MODAL: ASSIGN QUALIFIED TEAMS TO SEMI-FINAL / FINAL      */}
      {/* ======================================================== */}
      {qualifyingMatch && (
        <div className="fixed inset-0 z-50 bg-blue-950/60 backdrop-blur-sm flex items-center justify-center p-4 animate-fade-in">
          <div className="bg-white rounded-3xl max-w-lg w-full p-6 sm:p-7 border border-blue-200 shadow-2xl space-y-5 animate-scale-up">
            <div className="flex items-center justify-between pb-3 border-b border-slate-100">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-amber-100 text-amber-800 flex items-center justify-center font-black">
                  <Trophy className="w-5 h-5 text-amber-600" />
                </div>
                <div>
                  <h3 className="text-base font-extrabold text-blue-950">
                    Assign Qualified Teams
                  </h3>
                  <p className="text-xs text-slate-500">
                    Match #{qualifyingMatch.match_number} • {qualifyingMatch.status_note || 'Playoff Stage'}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setQualifyingMatch(null)}
                className="p-1.5 text-slate-400 hover:text-slate-600 rounded-xl hover:bg-slate-100 transition"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {assignError && (
              <div className="p-3 bg-red-50 border border-red-200 text-red-700 text-xs font-semibold rounded-xl flex items-center gap-2">
                <AlertCircle className="w-4 h-4 flex-shrink-0" />
                <span>{assignError}</span>
              </div>
            )}

            {/* Smart Winner Chips from completed matches */}
            {completedWinners.length > 0 && (
              <div className="space-y-1.5 bg-blue-50/60 border border-blue-200 p-3 rounded-2xl">
                <span className="text-[11px] font-bold text-blue-900 uppercase tracking-wider block">
                  ⚡ Recent Match Winners (Click to fill):
                </span>
                <div className="flex flex-wrap gap-2 pt-1">
                  {completedWinners.map((w, idx) => (
                    <div
                      key={idx}
                      className="flex items-center gap-1.5 bg-white border border-blue-200 px-2.5 py-1 rounded-xl text-xs shadow-xs"
                    >
                      <Trophy className="w-3 h-3 text-amber-500 flex-shrink-0" />
                      <span className="font-extrabold text-blue-950">
                        {w.winnerTeam?.name}
                      </span>
                      <span className="text-[10px] text-slate-400">(M#{w.matchNumber})</span>
                      <div className="flex items-center gap-1 pl-1.5 border-l border-slate-200">
                        <button
                          type="button"
                          onClick={() => setSelectedTeamAId(w.winnerTeam?.id || '')}
                          className="text-[10px] font-black text-blue-700 hover:text-blue-900 bg-blue-100 hover:bg-blue-200 px-1.5 py-0.5 rounded"
                          title="Assign as Team A"
                        >
                          Team A
                        </button>
                        <button
                          type="button"
                          onClick={() => setSelectedTeamBId(w.winnerTeam?.id || '')}
                          className="text-[10px] font-black text-indigo-700 hover:text-indigo-900 bg-indigo-100 hover:bg-indigo-200 px-1.5 py-0.5 rounded"
                          title="Assign as Team B"
                        >
                          Team B
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Tied Match Resolution Prompt */}
            {tiedSrcA && (
              <div className="p-3.5 bg-amber-50 border border-amber-300 rounded-2xl text-xs space-y-2">
                <div className="font-bold text-amber-950 flex items-center gap-1.5">
                  <AlertTriangle className="w-4 h-4 text-amber-600 flex-shrink-0" />
                  <span>
                    Match #{tiedSrcA.match_number} ended in a TIE! Who won the Super Over / Advanced for Team A?
                  </span>
                </div>
                <div className="flex gap-2">
                  {tiedSrcA.team_a && (
                    <button
                      type="button"
                      onClick={() => setSelectedTeamAId(tiedSrcA.team_a_id || '')}
                      className={`flex-1 py-2 px-2.5 rounded-xl font-bold text-xs border transition ${
                        selectedTeamAId === tiedSrcA.team_a_id
                          ? 'bg-amber-600 text-white border-amber-700 shadow-sm'
                          : 'bg-white hover:bg-amber-100 text-amber-950 border-amber-300'
                      }`}
                    >
                      {tiedSrcA.team_a.name}
                    </button>
                  )}
                  {tiedSrcA.team_b && (
                    <button
                      type="button"
                      onClick={() => setSelectedTeamAId(tiedSrcA.team_b_id || '')}
                      className={`flex-1 py-2 px-2.5 rounded-xl font-bold text-xs border transition ${
                        selectedTeamAId === tiedSrcA.team_b_id
                          ? 'bg-amber-600 text-white border-amber-700 shadow-sm'
                          : 'bg-white hover:bg-amber-100 text-amber-950 border-amber-300'
                      }`}
                    >
                      {tiedSrcA.team_b.name}
                    </button>
                  )}
                </div>
              </div>
            )}

            {tiedSrcB && (
              <div className="p-3.5 bg-amber-50 border border-amber-300 rounded-2xl text-xs space-y-2">
                <div className="font-bold text-amber-950 flex items-center gap-1.5">
                  <AlertTriangle className="w-4 h-4 text-amber-600 flex-shrink-0" />
                  <span>
                    Match #{tiedSrcB.match_number} ended in a TIE! Who won the Super Over / Advanced for Team B?
                  </span>
                </div>
                <div className="flex gap-2">
                  {tiedSrcB.team_a && (
                    <button
                      type="button"
                      onClick={() => setSelectedTeamBId(tiedSrcB.team_a_id || '')}
                      className={`flex-1 py-2 px-2.5 rounded-xl font-bold text-xs border transition ${
                        selectedTeamBId === tiedSrcB.team_a_id
                          ? 'bg-amber-600 text-white border-amber-700 shadow-sm'
                          : 'bg-white hover:bg-amber-100 text-amber-950 border-amber-300'
                      }`}
                    >
                      {tiedSrcB.team_a.name}
                    </button>
                  )}
                  {tiedSrcB.team_b && (
                    <button
                      type="button"
                      onClick={() => setSelectedTeamBId(tiedSrcB.team_b_id || '')}
                      className={`flex-1 py-2 px-2.5 rounded-xl font-bold text-xs border transition ${
                        selectedTeamBId === tiedSrcB.team_b_id
                          ? 'bg-amber-600 text-white border-amber-700 shadow-sm'
                          : 'bg-white hover:bg-amber-100 text-amber-950 border-amber-300'
                      }`}
                    >
                      {tiedSrcB.team_b.name}
                    </button>
                  )}
                </div>
              </div>
            )}

            {/* Team A Dropdown */}
            <div className="space-y-1.5">
              <label className="text-xs font-bold text-blue-950 uppercase tracking-wider">
                Select Team A
              </label>
              <select
                value={selectedTeamAId}
                onChange={(e) => setSelectedTeamAId(e.target.value)}
                className="w-full px-3.5 py-2.5 rounded-xl border border-blue-200 text-xs font-bold text-blue-950 bg-slate-50 focus:bg-white cursor-pointer"
              >
                <option value="">-- Choose Qualified Team A --</option>
                {allTeams.map((team) => (
                  <option key={team.id} value={team.id}>
                    {team.name} ({team.short_name}) • {team.academic_year || 'No Batch'}
                  </option>
                ))}
              </select>
            </div>

            {/* Team B Dropdown */}
            <div className="space-y-1.5">
              <label className="text-xs font-bold text-blue-950 uppercase tracking-wider">
                Select Team B
              </label>
              <select
                value={selectedTeamBId}
                onChange={(e) => setSelectedTeamBId(e.target.value)}
                className="w-full px-3.5 py-2.5 rounded-xl border border-blue-200 text-xs font-bold text-blue-950 bg-slate-50 focus:bg-white cursor-pointer"
              >
                <option value="">-- Choose Qualified Team B --</option>
                {allTeams.map((team) => (
                  <option key={team.id} value={team.id}>
                    {team.name} ({team.short_name}) • {team.academic_year || 'No Batch'}
                  </option>
                ))}
              </select>
            </div>

            {/* Actions */}
            <div className="pt-3 border-t border-slate-100 flex items-center justify-end gap-3">
              <button
                type="button"
                onClick={() => setQualifyingMatch(null)}
                className="px-4 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-100 rounded-xl transition"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={assigningLoading}
                onClick={handleSaveQualifiedTeams}
                className="px-5 py-2.5 bg-blue-600 hover:bg-blue-700 text-white font-bold text-xs rounded-xl shadow-md transition flex items-center gap-1.5 disabled:opacity-50"
              >
                {assigningLoading ? (
                  <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Check className="w-3.5 h-3.5" />
                )}
                <span>Confirm & Lock Matchup</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
