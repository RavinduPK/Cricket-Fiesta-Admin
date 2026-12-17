'use client';

import React, { useEffect, useState, useMemo } from 'react';
import Link from 'next/link';
import {
  ShieldCheck,
  RefreshCw,
  Upload,
  Loader2,
  GraduationCap,
  Search,
  ChevronDown,
  ChevronUp,
  Users,
  Trash2,
  AlertTriangle,
} from 'lucide-react';
import { supabase } from '@/lib/supabaseClient';
import { deleteStoredAsset, uploadAsset } from '@/lib/storage';
import { Team, Player } from '@/types/cricket';
import TeamLogo from '@/components/TeamLogo';

const ACADEMIC_CATEGORIES = [
  '1st Year',
  '2nd Year',
  '3rd Year',
  '4th Year',
  'Staff / Alumni',
];

export default function TeamsPage() {
  const [teams, setTeams] = useState<Team[]>([]);
  const [playersByTeam, setPlayersByTeam] = useState<Record<string, Player[]>>({});
  const [expandedTeams, setExpandedTeams] = useState<Record<string, boolean>>({});
  const [loading, setLoading] = useState(true);
  const [uploadingTeamId, setUploadingTeamId] = useState<string | null>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [copiedSql, setCopiedSql] = useState(false);
  const [deleteTargetTeam, setDeleteTargetTeam] = useState<Team | null>(null);
  const [deletingTeamId, setDeletingTeamId] = useState<string | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const fetchTeams = async () => {
    setLoading(true);
    const [teamsRes, playersRes] = await Promise.all([
      supabase.from('teams').select('*').order('name'),
      supabase.from('players').select('*').order('created_at', { ascending: true }),
    ]);

    if (!teamsRes.error && teamsRes.data) {
      setTeams(teamsRes.data);
    }

    if (!playersRes.error && playersRes.data) {
      const grouped: Record<string, Player[]> = {};
      playersRes.data.forEach((p: Player) => {
        if (!grouped[p.team_id]) {
          grouped[p.team_id] = [];
        }
        grouped[p.team_id].push(p);
      });
      Object.keys(grouped).forEach((tid) => {
        grouped[tid].sort((a, b) => (a.jersey_number ?? 999) - (b.jersey_number ?? 999));
      });
      setPlayersByTeam(grouped);
    }

    setLoading(false);
  };

  const toggleTeamDropdown = (teamId: string) => {
    setExpandedTeams((prev) => ({
      ...prev,
      [teamId]: !prev[teamId],
    }));
  };

  const toggleAllDropdowns = (expand: boolean) => {
    const next: Record<string, boolean> = {};
    teams.forEach((t) => {
      next[t.id] = expand;
    });
    setExpandedTeams(next);
  };

  useEffect(() => {
    fetchTeams();
  }, []);

  const handleCopySql = () => {
    navigator.clipboard.writeText('ALTER TABLE teams ADD COLUMN IF NOT EXISTS academic_year VARCHAR(50);');
    setCopiedSql(true);
    setTimeout(() => setCopiedSql(false), 3000);
  };

  const handleQuickLogoUpload = async (team: Team, e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    setUploadError(null);
    setUploadingTeamId(team.id);

    const result = await uploadAsset(file, 'teams', team.short_name || team.id);
    if (result.url) {
      const { error } = await supabase
        .from('teams')
        .update({ logo_url: result.url })
        .eq('id', team.id);

      if (error) {
        setUploadError(`DB update failed: ${error.message}`);
      } else {
        setTeams((prev) =>
          prev.map((t) => (t.id === team.id ? { ...t, logo_url: result.url } : t))
        );
      }
    } else {
      setUploadError(result.error || 'Logo upload failed');
    }

    setUploadingTeamId(null);
  };

  const handleDeleteTeam = async () => {
    if (!deleteTargetTeam || deletingTeamId) return;

    const team = deleteTargetTeam;
    setDeletingTeamId(team.id);
    setDeleteError(null);
    setUploadError(null);
    let linkedMatchesDeleted = false;

    try {
      const [teamAMatchesResult, teamBMatchesResult, playersResult] = await Promise.all([
        supabase.from('matches').select('id').eq('team_a_id', team.id),
        supabase.from('matches').select('id').eq('team_b_id', team.id),
        supabase.from('players').select('id').eq('team_id', team.id),
      ]);

      const lookupError =
        teamAMatchesResult.error || teamBMatchesResult.error || playersResult.error;
      if (lookupError) throw new Error(lookupError.message);

      const matchIds = Array.from(
        new Set([
          ...(teamAMatchesResult.data || []).map((match) => match.id),
          ...(teamBMatchesResult.data || []).map((match) => match.id),
        ])
      );
      const playerIds = (playersResult.data || []).map((player) => player.id);

      if (matchIds.length > 0) {
        const { error } = await supabase.from('matches').delete().in('id', matchIds);
        if (error) throw new Error(error.message);
        linkedMatchesDeleted = true;
      }

      const teamReferenceCleanup = await Promise.all([
        supabase.from('matches').update({ winner_team_id: null }).eq('winner_team_id', team.id),
        supabase.from('matches').update({ toss_won_by: null }).eq('toss_won_by', team.id),
        supabase.from('innings').update({ batting_team_id: null }).eq('batting_team_id', team.id),
        supabase.from('innings').update({ bowling_team_id: null }).eq('bowling_team_id', team.id),
        supabase.from('scorecards').update({ batting_team_id: null }).eq('batting_team_id', team.id),
        supabase.from('scorecards').update({ bowling_team_id: null }).eq('bowling_team_id', team.id),
      ]);
      const teamReferenceError = teamReferenceCleanup.find((result) => result.error)?.error;
      if (teamReferenceError) throw new Error(teamReferenceError.message);

      if (playerIds.length > 0) {
        const playerReferenceCleanup = await Promise.all([
          supabase.from('deliveries').update({ batter_id: null }).in('batter_id', playerIds),
          supabase.from('deliveries').update({ bowler_id: null }).in('bowler_id', playerIds),
          supabase.from('deliveries').update({ non_striker_id: null }).in('non_striker_id', playerIds),
          supabase
            .from('deliveries')
            .update({ dismissed_player_id: null })
            .in('dismissed_player_id', playerIds),
          supabase.from('deliveries').update({ fielder_id: null }).in('fielder_id', playerIds),
          supabase.from('scorecards').update({ striker_id: null }).in('striker_id', playerIds),
          supabase
            .from('scorecards')
            .update({ non_striker_id: null })
            .in('non_striker_id', playerIds),
          supabase.from('scorecards').update({ bowler_id: null }).in('bowler_id', playerIds),
        ]);
        const playerReferenceError = playerReferenceCleanup.find((result) => result.error)?.error;
        if (playerReferenceError) throw new Error(playerReferenceError.message);
      }

      const { data: deletedTeam, error: deleteError } = await supabase
        .from('teams')
        .delete()
        .eq('id', team.id)
        .select('id')
        .maybeSingle();
      if (deleteError) throw new Error(deleteError.message);
      if (!deletedTeam) throw new Error('The team could not be found or deleted.');

      setTeams((previous) => previous.filter((item) => item.id !== team.id));
      setPlayersByTeam((previous) => {
        const next = { ...previous };
        delete next[team.id];
        return next;
      });
      setExpandedTeams((previous) => {
        const next = { ...previous };
        delete next[team.id];
        return next;
      });
      setDeleteTargetTeam(null);

      try {
        const assetCleanupError = await deleteStoredAsset(team.logo_url);
        if (assetCleanupError) {
          setUploadError(`Team deleted, but its stored logo could not be removed: ${assetCleanupError}`);
        }
      } catch (assetError) {
        const message =
          assetError instanceof Error ? assetError.message : 'Unknown storage cleanup error';
        setUploadError(`Team deleted, but its stored logo could not be removed: ${message}`);
      }
    } catch (error) {
      console.error('Error deleting team:', error);
      const message = error instanceof Error ? error.message : 'Unexpected team deletion error.';
      setDeleteError(
        linkedMatchesDeleted
          ? `Some linked matches were deleted, but team deletion did not finish: ${message}`
          : message
      );
    } finally {
      setDeletingTeamId(null);
    }
  };

  // Filtered by Search
  const filteredTeams = useMemo(() => {
    return teams.filter((t) => {
      const q = searchQuery.toLowerCase().trim();
      const matchSearch =
        !q ||
        t.name.toLowerCase().includes(q) ||
        t.short_name.toLowerCase().includes(q) ||
        (t.academic_year && t.academic_year.toLowerCase().includes(q));
      return matchSearch;
    });
  }, [teams, searchQuery]);

  // Group teams by academic year
  const groupedTeams = useMemo(() => {
    const groups: { [cat: string]: Team[] } = {};
    ACADEMIC_CATEGORIES.forEach((cat) => {
      groups[cat] = [];
    });
    groups['Unassigned Year'] = [];

    filteredTeams.forEach((t) => {
      const yr = t.academic_year?.trim();
      if (yr && groups[yr]) {
        groups[yr].push(t);
      } else {
        groups['Unassigned Year'].push(t);
      }
    });

    return groups;
  }, [filteredTeams]);

  const unassignedCount = teams.filter(
    (team) => !team.academic_year || !ACADEMIC_CATEGORIES.includes(team.academic_year.trim())
  ).length;

  const categoriesToDisplay = useMemo(() => {
    const categories = ACADEMIC_CATEGORIES.filter(
      (category) => (groupedTeams[category] || []).length > 0
    );
    if ((groupedTeams['Unassigned Year'] || []).length > 0) {
      categories.push('Unassigned Year');
    }
    return categories;
  }, [groupedTeams]);

  return (
    <div className="space-y-6">
      {/* Top Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <span className="text-xs uppercase tracking-widest font-bold text-blue-700 bg-blue-100 px-2.5 py-0.5 rounded-full">
              Tournament Teams Directory
            </span>
            <span className="text-xs font-extrabold text-blue-900 bg-blue-50 border border-blue-200 px-2.5 py-0.5 rounded-full">
              {teams.length} Teams Registered
            </span>
          </div>
          <h1 className="text-2xl sm:text-3xl font-extrabold text-blue-950 mt-1 flex items-center gap-2.5">
            <ShieldCheck className="w-8 h-8 text-blue-600" />
            Registered Teams &amp; Squads
          </h1>
          <p className="text-sm text-slate-600 mt-0.5">
            View each team&apos;s registered academic year, official logo, and squad roster.
          </p>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          {teams.length > 0 && (
            <button
              type="button"
              onClick={() => {
                const allExpanded = teams.every((t) => expandedTeams[t.id]);
                toggleAllDropdowns(!allExpanded);
              }}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-slate-700 hover:text-blue-700 hover:bg-blue-50 bg-white border border-slate-200 rounded-xl shadow-xs text-xs font-bold transition"
            >
              <Users className="w-3.5 h-3.5 text-blue-600" />
              <span>{teams.every((t) => expandedTeams[t.id]) ? 'Collapse All Squads' : 'Expand All Squads'}</span>
            </button>
          )}
          <button
            onClick={fetchTeams}
            disabled={loading}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-blue-700 hover:bg-blue-50 bg-white border border-blue-200 rounded-xl shadow-sm text-xs font-semibold transition"
            title="Refresh Teams"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
        </div>
      </div>

      {/* Registration year storage notice */}
      {unassignedCount > 0 && (
        <div className="bg-amber-50 border border-amber-200 rounded-2xl p-4 sm:p-5 flex flex-col md:flex-row md:items-center justify-between gap-4 shadow-sm animate-fade-in">
          <div className="space-y-1.5">
            <div className="flex items-center gap-2">
              <span className="text-xs font-extrabold uppercase tracking-wider text-amber-800 bg-amber-200/80 px-2.5 py-0.5 rounded-full">
                Year Not Recorded
              </span>
              <h3 className="font-extrabold text-amber-950 text-sm sm:text-base">
                {unassignedCount} {unassignedCount === 1 ? 'team has' : 'teams have'} no registered academic year
              </h3>
            </div>
            <p className="text-xs text-amber-900 max-w-2xl leading-relaxed">
              This page displays the year submitted during registration. Add the database column below to save academic years for future registrations; existing missing years cannot be inferred here.
            </p>
            <div className="flex items-center gap-2 pt-1 flex-wrap">
              <code className="text-[11px] font-mono bg-white text-blue-950 border border-amber-300 px-3 py-1 rounded-lg font-bold select-all">
                ALTER TABLE teams ADD COLUMN IF NOT EXISTS academic_year VARCHAR(50);
              </code>
              <button
                type="button"
                onClick={handleCopySql}
                className="text-xs font-bold px-2.5 py-1 bg-amber-200 hover:bg-amber-300 text-amber-900 rounded-lg transition"
              >
                {copiedSql ? '✓ Copied SQL!' : 'Copy SQL'}
              </button>
              <a
                href="https://supabase.com/dashboard/project/xsdzrwdxjnqrlawutxvc/sql/new"
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 text-xs font-bold px-3 py-1 bg-blue-600 hover:bg-blue-700 text-white rounded-lg transition shadow-sm"
              >
                <span>Open Supabase SQL Editor ↗</span>
              </a>
            </div>
          </div>
        </div>
      )}

      {uploadError && (
        <div
          className={`p-3.5 rounded-xl text-xs font-semibold flex items-center justify-between gap-3 animate-fade-in ${
            uploadError.startsWith('✓')
              ? 'bg-emerald-50 border border-emerald-300 text-emerald-900'
              : 'bg-red-50 border border-red-200 text-red-700'
          }`}
        >
          <span>{uploadError}</span>
          <button
            type="button"
            onClick={() => setUploadError(null)}
            className="text-slate-400 hover:text-slate-600 font-bold px-2"
          >
            ✕
          </button>
        </div>
      )}

      {/* Search */}
      <div className="flex flex-col gap-3 rounded-2xl border border-blue-100 bg-white p-4 shadow-sm sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="text-sm font-extrabold text-blue-950">Teams by registered year</h2>
          <p className="mt-0.5 text-xs text-slate-500">All year groups are shown below.</p>
        </div>
        <div className="relative w-full sm:max-w-sm">
          <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input
            type="text"
            placeholder="Search team, code, or year..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="w-full rounded-xl border border-slate-200 bg-slate-50 py-2 pl-9 pr-3 text-sm text-slate-800 outline-none transition placeholder:text-slate-400 focus:border-blue-400 focus:bg-white focus:ring-2 focus:ring-blue-100"
          />
        </div>
      </div>

      {/* Main Content */}
      {loading ? (
        <div className="text-center py-16 text-slate-500">Loading categorized teams...</div>
      ) : teams.length === 0 ? (
        <div className="bg-white border border-blue-100 rounded-3xl p-12 text-center space-y-4 shadow-sm">
          <div className="w-16 h-16 rounded-full bg-blue-50 flex items-center justify-center mx-auto text-blue-600">
            <ShieldCheck className="w-8 h-8" />
          </div>
          <h3 className="text-lg font-bold text-blue-950">No teams registered yet</h3>
          <p className="text-sm text-slate-600 max-w-md mx-auto">
            Teams will automatically appear here categorized by academic year once submitted by players through the{' '}
            <strong>Cricket Fiesta Registration Portal</strong>.
          </p>
        </div>
      ) : filteredTeams.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-10 text-center">
          <Search className="mx-auto h-8 w-8 text-slate-300" />
          <h3 className="mt-3 text-base font-bold text-blue-950">No teams found</h3>
          <p className="mt-1 text-sm text-slate-500">Try another team name, code, or year.</p>
        </div>
      ) : (
        <div className="space-y-8">
          {categoriesToDisplay.map((category) => {
            const catTeams = groupedTeams[category] || [];
            if (catTeams.length === 0) return null;

            return (
              <section key={category} className="space-y-4">
                {/* Category Header Strip */}
                <div className="flex items-center justify-between pb-2.5 border-b border-blue-200/80">
                  <div className="flex items-center gap-2.5">
                    <div className="w-8 h-8 rounded-xl bg-blue-100 text-blue-700 flex items-center justify-center font-bold">
                      <GraduationCap className="w-4 h-4" />
                    </div>
                    <div>
                      <h2 className="text-base sm:text-lg font-extrabold text-blue-950 flex items-center gap-2">
                        <span>{category} Teams</span>
                      </h2>
                    </div>
                  </div>

                  <span className="text-xs font-bold bg-blue-50 text-blue-700 border border-blue-200 px-3 py-1 rounded-full shadow-sm">
                    {catTeams.length} {catTeams.length === 1 ? 'Team' : 'Teams'}
                  </span>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                    {catTeams.map((team) => {
                      const teamPlayers = playersByTeam[team.id] || [];
                      const isExpanded = Boolean(expandedTeams[team.id]);

                      return (
                        <div
                          key={team.id}
                          className="flex flex-col justify-between rounded-3xl border border-slate-200 bg-white p-4 shadow-sm transition duration-200 hover:-translate-y-0.5 hover:border-blue-300 hover:shadow-lg sm:p-5"
                        >
                          <div className="flex items-start gap-3.5">
                            <TeamLogo
                              key={team.logo_url || team.id}
                              name={team.name}
                              shortName={team.short_name}
                              logoUrl={team.logo_url}
                              size={52}
                            />
                            <div className="flex-1 min-w-0">
                              <div className="flex items-center gap-1.5 flex-wrap">
                                <h3 className="font-extrabold text-blue-950 truncate text-sm sm:text-base">
                                  {team.name}
                                </h3>
                                <span className="text-xs px-2 py-0.5 rounded bg-blue-50 border border-blue-200 font-mono font-bold text-blue-700">
                                  {team.short_name}
                                </span>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setDeleteError(null);
                                    setDeleteTargetTeam(team);
                                  }}
                                  disabled={deletingTeamId !== null || uploadingTeamId === team.id}
                                  aria-label={`Delete ${team.name} permanently`}
                                  title="Delete team and all linked match data"
                                  className="ml-auto inline-flex items-center gap-1 rounded-lg border border-red-200 bg-red-50 px-2 py-1 text-[10px] font-bold text-red-700 transition hover:bg-red-100 disabled:cursor-not-allowed disabled:opacity-50"
                                >
                                  <Trash2 className="h-3 w-3" />
                                  Delete
                                </button>
                              </div>

                              <div
                                className={`mt-2 inline-flex max-w-full items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-bold ${
                                  team.academic_year
                                    ? 'border-blue-100 bg-blue-50 text-blue-800'
                                    : 'border-amber-200 bg-amber-50 text-amber-800'
                                }`}
                              >
                                <GraduationCap className="h-3.5 w-3.5 flex-shrink-0" />
                                <span className="truncate">
                                  {team.academic_year?.trim() || 'Year not recorded'}
                                </span>
                              </div>

                              <div className="flex items-center justify-between gap-2 mt-2 pt-2 border-t border-slate-100">
                                <div className="flex items-center gap-1.5">
                                  <div
                                    className="w-3 h-3 rounded-full border border-blue-200"
                                    style={{ backgroundColor: team.color_code || '#2563EB' }}
                                  />
                                  <span className="text-[11px] text-slate-500">
                                    {team.logo_url ? 'Logo saved' : 'No logo'}
                                  </span>
                                </div>

                                <label className="inline-flex items-center gap-1 text-[11px] font-semibold text-blue-700 bg-blue-50 hover:bg-blue-100 border border-blue-200 px-2 py-0.5 rounded-lg cursor-pointer transition">
                                  {uploadingTeamId === team.id ? (
                                    <>
                                      <Loader2 className="w-3 h-3 animate-spin" />
                                      <span>Uploading</span>
                                    </>
                                  ) : (
                                    <>
                                      <Upload className="w-3 h-3" />
                                      <span>{team.logo_url ? 'Change' : 'Upload'}</span>
                                    </>
                                  )}
                                  <input
                                    type="file"
                                    accept="image/*"
                                    onChange={(e) => handleQuickLogoUpload(team, e)}
                                    className="hidden"
                                  />
                                </label>
                              </div>
                            </div>
                          </div>

                          {/* Squad Dropdown Trigger Button */}
                          <div className="mt-3 pt-2.5 border-t border-slate-100">
                            <button
                              type="button"
                              onClick={() => toggleTeamDropdown(team.id)}
                              className={`w-full px-3 py-2 rounded-xl flex items-center justify-between transition text-xs font-bold border ${
                                isExpanded
                                  ? 'bg-blue-50 border-blue-300 text-blue-900 shadow-2xs'
                                  : 'bg-slate-50/90 hover:bg-blue-50/60 border-slate-200 hover:border-blue-200 text-slate-700'
                              }`}
                            >
                              <div className="flex items-center gap-2">
                                <Users className="w-4 h-4 text-blue-600" />
                                <span>Squad Players</span>
                                <span
                                  className={`px-2 py-0.5 rounded-full text-[10px] font-black ${
                                    teamPlayers.length > 0
                                      ? 'bg-blue-600 text-white'
                                      : 'bg-slate-200 text-slate-600'
                                  }`}
                                >
                                  {teamPlayers.length}
                                </span>
                              </div>
                              <div className="flex items-center gap-1 text-[11px] text-blue-700 font-bold">
                                <span>{isExpanded ? 'Hide' : 'View Players'}</span>
                                {isExpanded ? (
                                  <ChevronUp className="w-4 h-4 text-blue-600" />
                                ) : (
                                  <ChevronDown className="w-4 h-4 text-slate-400" />
                                )}
                              </div>
                            </button>
                          </div>

                          {/* Expandable Player Roster Dropdown */}
                          {isExpanded && (
                            <div className="mt-2.5 p-3 rounded-xl bg-blue-50/60 border border-blue-100 space-y-2 animate-fade-in">
                              {teamPlayers.length === 0 ? (
                                <div className="p-3 text-center text-xs text-slate-500 bg-white rounded-lg border border-dashed border-slate-200">
                                  No registered players found for this team.
                                </div>
                              ) : (
                                <div className="space-y-1.5">
                                  {teamPlayers.map((player, pIdx) => {
                                    const roleLower = (player.role || '').toLowerCase();
                                    const roleBadge = roleLower.includes('all')
                                      ? 'bg-purple-50 text-purple-700 border-purple-200'
                                      : roleLower.includes('bowl')
                                      ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                      : roleLower.includes('keeper') || roleLower.includes('wk')
                                      ? 'bg-amber-50 text-amber-800 border-amber-200'
                                      : 'bg-blue-50 text-blue-700 border-blue-200';

                                    return (
                                      <div
                                        key={player.id || pIdx}
                                        className="flex items-center justify-between gap-2 px-2.5 py-1.5 bg-white rounded-lg border border-slate-200 shadow-2xs hover:border-blue-300 transition text-xs"
                                      >
                                        <div className="flex items-center gap-2 min-w-0">
                                          <span className="w-5 h-5 rounded-md bg-blue-100/80 text-blue-900 font-mono font-bold text-[10px] flex items-center justify-center flex-shrink-0">
                                            {pIdx + 1}
                                          </span>
                                          <span className="font-extrabold text-blue-950 truncate">
                                            {player.name}
                                          </span>
                                          {player.is_captain && (
                                            <span className="text-[9px] font-black px-1.5 py-0.2 bg-amber-500 text-white rounded font-mono">
                                              C
                                            </span>
                                          )}
                                        </div>
                                        <span
                                          className={`text-[10px] font-bold px-2 py-0.5 rounded-md border flex-shrink-0 ${roleBadge}`}
                                        >
                                          {player.role || 'Player'}
                                        </span>
                                      </div>
                                    );
                                  })}
                              </div>
                              )}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
              </section>
            );
          })}
        </div>
      )}

      {deleteTargetTeam && (
        <div className="fixed inset-0 z-[70] flex items-center justify-center overflow-y-auto bg-slate-950/60 p-4">
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="delete-team-title"
            aria-describedby="delete-team-description"
            className="w-full max-w-lg rounded-2xl border border-red-200 bg-white p-5 shadow-2xl sm:p-6"
          >
            <div className="flex items-start gap-3">
              <div className="flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-xl bg-red-100 text-red-700">
                <AlertTriangle className="h-5 w-5" />
              </div>
              <div className="min-w-0">
                <h2 id="delete-team-title" className="text-lg font-extrabold text-slate-950">
                  Delete {deleteTargetTeam.name} permanently?
                </h2>
                <p id="delete-team-description" className="mt-1 text-sm leading-relaxed text-slate-600">
                  This permanently removes the team and its registered players.
                </p>
              </div>
            </div>

            <div className="mt-4 rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-900">
              <p className="font-bold">The following data will also be deleted:</p>
              <ul className="mt-2 list-inside list-disc space-y-1 text-xs leading-relaxed">
                <li>{playersByTeam[deleteTargetTeam.id]?.length || 0} registered squad players</li>
                <li>All matches involving this team, including results, scorecards, and ball-by-ball records</li>
                <li>The opponent teams&apos; results and points from those matches</li>
                <li>The team logo stored in Supabase Storage</li>
              </ul>
              <p className="mt-3 font-extrabold uppercase tracking-wide">
                This action cannot be undone.
              </p>
            </div>

            {deleteError && (
              <div role="alert" className="mt-4 rounded-xl border border-red-300 bg-white p-3 text-xs font-semibold text-red-700">
                {deleteError}
              </div>
            )}

            <div className="mt-5 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
              <button
                type="button"
                onClick={() => setDeleteTargetTeam(null)}
                disabled={deletingTeamId !== null}
                className="rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-bold text-slate-700 transition hover:bg-slate-50 disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleDeleteTeam}
                disabled={deletingTeamId !== null}
                className="inline-flex items-center justify-center gap-2 rounded-xl bg-red-600 px-4 py-2.5 text-sm font-bold text-white transition hover:bg-red-700 disabled:cursor-not-allowed disabled:opacity-60"
              >
                {deletingTeamId === deleteTargetTeam.id ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Trash2 className="h-4 w-4" />
                )}
                {deletingTeamId === deleteTargetTeam.id ? 'Deleting team and matches...' : 'Delete Team & Match Data'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
