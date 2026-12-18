'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  GitBranch,
  ArrowLeft,
  Calendar,
  Clock,
  MapPin,
  RefreshCw,
  CheckCircle2,
  AlertTriangle,
  Trophy,
  Plus,
  Trash2,
  ChevronUp,
  ChevronDown,
  Copy,
  LockKeyhole,
} from 'lucide-react';
import { supabase } from '@/lib/supabaseClient';
import { encodeMatchRules, getMatchBallsPerOver, getMatchMaxWickets, parseMatchRules } from '@/lib/matchRules';
import { Team } from '@/types/cricket';

export interface GeneratedFixture {
  matchNumber: number;
  stageName: string;
  stageType: 'group' | 'knockout' | 'semi' | 'final' | 'derby';
  groupName?: string;
  teamA?: Team | null;
  teamB?: Team | null;
  placeholderTeamA?: string;
  placeholderTeamB?: string;
  isDecidedLater?: boolean;
  matchDate: string;
  totalOvers: number;
  maxWickets: number;
  ballsPerOver?: number;
  venue: string;
  id?: string;
  status?: string;
}

export default function TournamentScheduleWizardPage() {
  const router = useRouter();
  const [teams, setTeams] = useState<Team[]>([]);
  const [loading, setLoading] = useState(true);
  const [generating, setGenerating] = useState(false);
  const [saveSuccess, setSaveSuccess] = useState(false);
  const [showDeleteUpcomingConfirm, setShowDeleteUpcomingConfirm] = useState(false);
  const [deletingUpcomingMatches, setDeletingUpcomingMatches] = useState(false);
  const [deleteUpcomingError, setDeleteUpcomingError] = useState<string | null>(null);
  const [deleteUpcomingNotice, setDeleteUpcomingNotice] = useState<string | null>(null);
  const [savingGlobalSettings, setSavingGlobalSettings] = useState(false);
  const [globalSettingsMessage, setGlobalSettingsMessage] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  // Form Spec Defaults
  const [totalOvers, setTotalOvers] = useState<number>(10);
  const [ballsPerOver, setBallsPerOver] = useState<number>(6);
  const [maxWickets, setMaxWickets] = useState<number>(10);
  const [venue, setVenue] = useState<string>('University Grounds, Kelaniya');
  const [startDate, setStartDate] = useState<string>(() => {
    const now = new Date();
    now.setMinutes(0, 0, 0);
    now.setHours(now.getHours() + 1);
    const tzOffset = now.getTimezoneOffset() * 60000;
    return new Date(now.getTime() - tzOffset).toISOString().slice(0, 16);
  });
  const [matchDurationMinutes, setMatchDurationMinutes] = useState<number>(90);

  const [savedFixtures, setSavedFixtures] = useState<GeneratedFixture[]>([]);
  const [customFixtures, setCustomFixtures] = useState<GeneratedFixture[]>([]);

  const lastSavedMatchNumber = savedFixtures.reduce(
    (max, fixture) => Math.max(max, fixture.matchNumber),
    0
  );
  const nextMatchNumber =
    Math.max(
      lastSavedMatchNumber,
      ...customFixtures.map((fixture) => fixture.matchNumber),
      0
    ) + 1;
  const displayedMatchCount = savedFixtures.length + customFixtures.length;
  const upcomingFixtureCount = savedFixtures.filter(
    (fixture) => fixture.status === 'upcoming'
  ).length;
  const getNextMatchDate = () => {
    const lastFixture = customFixtures[customFixtures.length - 1] ||
      savedFixtures[savedFixtures.length - 1];
    if (lastFixture) {
      return new Date(
        new Date(lastFixture.matchDate).getTime() + matchDurationMinutes * 60 * 1000
      ).toISOString();
    }
    return startDate ? new Date(startDate).toISOString() : new Date().toISOString();
  };

  // Date conversion helpers
  const toLocalDatetime = (isoStr: string) => {
    try {
      const d = new Date(isoStr);
      if (isNaN(d.getTime())) return '';
      const tzOffset = d.getTimezoneOffset() * 60000;
      return new Date(d.getTime() - tzOffset).toISOString().slice(0, 16);
    } catch {
      return '';
    }
  };

  const fromLocalDatetime = (localStr: string) => {
    try {
      const d = new Date(localStr);
      return isNaN(d.getTime()) ? new Date().toISOString() : d.toISOString();
    } catch {
      return new Date().toISOString();
    }
  };

  // Add a match manually
  const handleAddCustomMatch = () => {
    const newMatch: GeneratedFixture = {
      matchNumber: nextMatchNumber,
      stageName: `Match #${nextMatchNumber}`,
      stageType: 'knockout',
      teamA: teams[0] || null,
      teamB: teams[1] || teams[0] || null,
      placeholderTeamA: '',
      placeholderTeamB: '',
      isDecidedLater: false,
      matchDate: getNextMatchDate(),
      totalOvers,
      maxWickets,
      ballsPerOver,
      venue,
    };

    setCustomFixtures((prev) => [...prev, newMatch]);
  };

  // Add a Semi-Final match with TBD qualifiers
  const handleAddSemiFinal = () => {
    const semiCount = [...savedFixtures, ...customFixtures].filter((m) => m.stageType === 'semi').length;
    const semiNum = semiCount + 1;

    const newSemi: GeneratedFixture = {
      matchNumber: nextMatchNumber,
      stageName: `Semi-Final ${semiNum}`,
      stageType: 'semi',
      teamA: null,
      teamB: null,
      placeholderTeamA: `Winner QF ${semiNum * 2 - 1}`,
      placeholderTeamB: `Winner QF ${semiNum * 2}`,
      isDecidedLater: true,
      matchDate: getNextMatchDate(),
      totalOvers,
      maxWickets,
      ballsPerOver,
      venue,
    };

    setCustomFixtures((prev) => [...prev, newSemi]);
  };

  // Add the Grand Final match
  const handleAddFinal = () => {
    const newFinal: GeneratedFixture = {
      matchNumber: nextMatchNumber,
      stageName: '🏆 Grand Final',
      stageType: 'final',
      teamA: null,
      teamB: null,
      placeholderTeamA: 'Winner Semi-Final 1',
      placeholderTeamB: 'Winner Semi-Final 2',
      isDecidedLater: true,
      matchDate: getNextMatchDate(),
      totalOvers,
      maxWickets,
      ballsPerOver,
      venue,
    };

    setCustomFixtures((prev) => [...prev, newFinal]);
  };

  // Load saved matches for display; saved fixtures remain read-only.
  const handleLoadExistingMatches = async (teamsList: Team[] = teams) => {
    setLoading(true);
    setErrorMessage(null);
    try {
      const { data: dbMatches, error: matchErr } = await supabase
        .from('matches')
        .select('*')
        .order('match_number', { ascending: true });

      if (matchErr) throw matchErr;

      if (!dbMatches || dbMatches.length === 0) {
        setSavedFixtures([]);
        setCustomFixtures([]);
        setLoading(false);
        return;
      }

      const activeTeams = teamsList.length > 0 ? teamsList : teams;

      const loadedFixtures: GeneratedFixture[] = dbMatches.map((m: any, idx: number) => {
        const teamAObj = activeTeams.find((t) => t.id === m.team_a_id) || null;
        const teamBObj = activeTeams.find((t) => t.id === m.team_b_id) || null;

        const parsedRules = parseMatchRules(m.status_note);
        const rawNote = parsedRules.cleanNote || '';

        let stageName = rawNote || `Match #${m.match_number || idx + 1}`;
        let placeholderTeamA = '';
        let placeholderTeamB = '';
        let isDecidedLater = !m.team_a_id || !m.team_b_id;

        if (rawNote && rawNote.includes(' • [TBD: ')) {
          const parts = rawNote.split(' • [TBD: ');
          stageName = parts[0];
          const tbdPart = parts[1].replace(']', '');
          const tbdTeams = tbdPart.split(' vs ');
          placeholderTeamA = tbdTeams[0] || 'TBD';
          placeholderTeamB = tbdTeams[1] || 'TBD';
          isDecidedLater = true;
        }

        const lower = stageName.toLowerCase();
        const stageType: 'group' | 'knockout' | 'semi' | 'final' | 'derby' =
          lower.includes('final') && !lower.includes('semi') && !lower.includes('quarter')
            ? 'final'
            : lower.includes('semi')
            ? 'semi'
            : lower.includes('derby')
            ? 'derby'
            : lower.includes('group')
            ? 'group'
            : 'knockout';

        return {
          id: m.id,
          status: m.status,
          matchNumber: m.match_number || idx + 1,
          stageName,
          stageType,
          teamA: teamAObj,
          teamB: teamBObj,
          placeholderTeamA,
          placeholderTeamB,
          isDecidedLater,
          matchDate: m.match_date || new Date().toISOString(),
          totalOvers: m.total_overs || totalOvers,
          maxWickets: getMatchMaxWickets(m) || maxWickets,
          ballsPerOver: getMatchBallsPerOver(m) || ballsPerOver,
          venue: m.venue || venue,
        };
      });

      setSavedFixtures(loadedFixtures);
      setCustomFixtures([]);
      setTotalOvers(dbMatches[0].total_overs || 10);
      setBallsPerOver(getMatchBallsPerOver(dbMatches[0]));
      setMaxWickets(getMatchMaxWickets(dbMatches[0]));
      setVenue(dbMatches[0].venue || 'University Grounds, Kelaniya');
      const firstUpcomingMatch = dbMatches.find(
        (match: any) => match.status === 'upcoming' && match.match_date
      );
      if (firstUpcomingMatch?.match_date) {
        setStartDate(toLocalDatetime(firstUpcomingMatch.match_date));
      } else if (dbMatches[0].match_date) {
        setStartDate(toLocalDatetime(dbMatches[0].match_date));
      }
    } catch (err: any) {
      console.error(err);
      setErrorMessage(err.message || 'Failed to load existing matches.');
    } finally {
      setLoading(false);
    }
  };

  // Update specific field on custom match
  const handleUpdateCustomMatch = (index: number, updates: Partial<GeneratedFixture>) => {
    setCustomFixtures((prev) =>
      prev.map((m, i) => (i === index ? { ...m, ...updates } : m))
    );
  };

  // Delete match
  const handleDeleteCustomMatch = (index: number) => {
    setCustomFixtures((prev) => {
      const filtered = prev.filter((_, i) => i !== index);
      return filtered.map((m, i) => ({
        ...m,
        matchNumber: lastSavedMatchNumber + i + 1,
      }));
    });
  };

  const handleDeleteAllUpcomingMatches = async () => {
    setDeletingUpcomingMatches(true);
    setDeleteUpcomingError(null);
    setDeleteUpcomingNotice(null);

    try {
      const { data, error } = await supabase
        .from('matches')
        .delete()
        .eq('status', 'upcoming')
        .select('id');

      if (error) throw error;

      const deletedIds = new Set((data || []).map((match) => match.id));
      setSavedFixtures((previous) =>
        previous.filter((fixture) => !fixture.id || !deletedIds.has(fixture.id))
      );
      setShowDeleteUpcomingConfirm(false);
      setDeleteUpcomingNotice(
        `Deleted ${deletedIds.size} upcoming fixture${deletedIds.size === 1 ? '' : 's'} with all related innings, scorecards, and ball-by-ball data. Live, paused, and completed matches were kept.`
      );
    } catch (error) {
      console.error('Failed to delete upcoming matches:', error);
      setDeleteUpcomingError(
        error instanceof Error ? error.message : 'Failed to delete upcoming matches.'
      );
    } finally {
      setDeletingUpcomingMatches(false);
    }
  };

  // Move match up or down
  const handleMoveCustomMatch = (index: number, direction: 'up' | 'down') => {
    if (
      (direction === 'up' && index === 0) ||
      (direction === 'down' && index === customFixtures.length - 1)
    ) {
      return;
    }
    const targetIndex = direction === 'up' ? index - 1 : index + 1;
    setCustomFixtures((prev) => {
      const copy = [...prev];
      const temp = copy[index];
      copy[index] = copy[targetIndex];
      copy[targetIndex] = temp;
      return copy.map((m, i) => ({
        ...m,
        matchNumber: lastSavedMatchNumber + i + 1,
      }));
    });
  };

  // Duplicate a match
  const handleDuplicateCustomMatch = (index: number) => {
    setCustomFixtures((prev) => {
      const target = prev[index];
      const copy = [...prev];
      const nextDate = new Date(
        new Date(target.matchDate).getTime() + matchDurationMinutes * 60 * 1000
      ).toISOString();

      copy.splice(index + 1, 0, {
        ...target,
        matchNumber: lastSavedMatchNumber + copy.length + 1,
        matchDate: nextDate,
        stageName: `${target.stageName} (Copy)`,
      });
      return copy.map((m, i) => ({
        ...m,
        matchNumber: lastSavedMatchNumber + i + 1,
      }));
    });
  };

  // Auto-space dates sequentially
  const handleAutoSpaceDates = (intervalMins: number) => {
    if (customFixtures.length === 0) return;
    const base = new Date(customFixtures[0].matchDate);
    setCustomFixtures((prev) => {
      return prev.map((m, i) => ({
        ...m,
        matchDate: new Date(base.getTime() + i * intervalMins * 60 * 1000).toISOString(),
      }));
    });
  };

  // Load registered teams and initialize 1 match
  const fetchTeams = async () => {
    setLoading(true);
    setErrorMessage(null);

    try {
      const [teamsRes, settingsRes, playersRes, matchCountRes] = await Promise.all([
        supabase.from('teams').select('*').order('name'),
        supabase.from('registration_settings').select('required_player_count').eq('id', 'default').maybeSingle(),
        supabase.from('players').select('team_id'),
        supabase.from('matches').select('id', { count: 'exact', head: true }),
      ]);

      const currentTeams = teamsRes.data || [];
      if (teamsRes.error) {
        setErrorMessage(teamsRes.error.message);
      } else {
        setTeams(currentTeams);
      }
      if (matchCountRes.error) throw matchCountRes.error;

      // Auto-set max wickets from registration squad size
      let autoWickets = 10;
      if (settingsRes.data?.required_player_count) {
        autoWickets = settingsRes.data.required_player_count;
      } else if (playersRes.data && playersRes.data.length > 0 && currentTeams.length > 0) {
        const avg = Math.round(playersRes.data.length / currentTeams.length);
        if (avg > 0) autoWickets = avg;
      }
      setMaxWickets(autoWickets);

      if (matchCountRes.count && matchCountRes.count > 0) {
        await handleLoadExistingMatches(currentTeams);
        return;
      }

      setSavedFixtures([]);
      setCustomFixtures([
        {
          matchNumber: 1,
          stageName: 'Match #1',
          stageType: 'knockout',
          teamA: currentTeams[0] || null,
          teamB: currentTeams[1] || currentTeams[0] || null,
          placeholderTeamA: '',
          placeholderTeamB: '',
          isDecidedLater: false,
          matchDate: new Date().toISOString(),
          totalOvers: 10,
          maxWickets: autoWickets,
          ballsPerOver: 6,
          venue: 'University Grounds, Kelaniya',
        },
      ]);
    } catch (e: any) {
      console.warn('Error loading team stats:', e);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchTeams();
  }, []);

  const handleSaveSettingsToAllMatches = async () => {
    setGlobalSettingsMessage(null);
    if (totalOvers < 1 || totalOvers > 50 || maxWickets < 1 || maxWickets > 15) {
      setGlobalSettingsMessage({
        type: 'error',
        text: 'Overs must be 1–50 and max wickets must be 1–15.',
      });
      return;
    }
    const firstMatchTimestamp = new Date(startDate).getTime();
    if (!Number.isFinite(firstMatchTimestamp)) {
      setGlobalSettingsMessage({
        type: 'error',
        text: 'Enter a valid first match date and time before saving.',
      });
      return;
    }

    setSavingGlobalSettings(true);
    try {
      const { data: savedMatches, error: loadError } = await supabase
        .from('matches')
        .select('id, status_note, status, match_number')
        .order('match_number', { ascending: true });
      if (loadError) throw loadError;
      if (!savedMatches?.length) {
        setGlobalSettingsMessage({
          type: 'error',
          text: 'There are no saved matches to update.',
        });
        return;
      }

      const upcomingMatches = savedMatches
        .filter((match) => match.status === 'upcoming')
        .sort(
          (a, b) =>
            (a.match_number ?? Number.MAX_SAFE_INTEGER) -
            (b.match_number ?? Number.MAX_SAFE_INTEGER)
        );
      const kickoffTimesByMatchId = new Map<string, string>();
      upcomingMatches.forEach((match, index) => {
        kickoffTimesByMatchId.set(
          match.id,
          new Date(
            firstMatchTimestamp + index * matchDurationMinutes * 60 * 1000
          ).toISOString()
        );
      });

      const updateResults = await Promise.all(
        savedMatches.map(async (match) => {
          const updatePayload = {
            total_overs: totalOvers,
            max_wickets: maxWickets,
            balls_per_over: ballsPerOver,
            venue: venue.trim(),
            status_note: encodeMatchRules(match.status_note, {
              ballsPerOver,
              maxWickets,
            }),
            ...(kickoffTimesByMatchId.has(match.id)
              ? { match_date: kickoffTimesByMatchId.get(match.id) }
              : {}),
          };
          const fallbackPayload: Partial<typeof updatePayload> = { ...updatePayload };
          while (true) {
            const { error } = await supabase
              .from('matches')
              .update(fallbackPayload)
              .eq('id', match.id);
            if (!error) return null;

            const errorText = error.message.toLowerCase();
            let removedOptionalColumn = false;
            if (errorText.includes('balls_per_over')) {
              delete fallbackPayload.balls_per_over;
              removedOptionalColumn = true;
            }
            if (errorText.includes('max_wickets')) {
              delete fallbackPayload.max_wickets;
              removedOptionalColumn = true;
            }
            if (!removedOptionalColumn) return error;
          }
        })
      );
      const failedUpdates = updateResults.filter((error) => error !== null);
      if (failedUpdates.length > 0) {
        setGlobalSettingsMessage({
          type: 'error',
          text: `Settings were saved for ${savedMatches.length - failedUpdates.length} of ${savedMatches.length} matches. ${failedUpdates[0]?.message || 'Some updates failed.'}`,
        });
        return;
      }

      setCustomFixtures((fixtures) =>
        fixtures.map((fixture) => ({
          ...fixture,
          totalOvers,
          maxWickets,
          ballsPerOver,
          venue: venue.trim(),
        }))
      );
      setSavedFixtures((fixtures) =>
        fixtures.map((fixture) => ({
          ...fixture,
          totalOvers,
          maxWickets,
          ballsPerOver,
          venue: venue.trim(),
          matchDate: fixture.id
            ? kickoffTimesByMatchId.get(fixture.id) || fixture.matchDate
            : fixture.matchDate,
        }))
      );
      setGlobalSettingsMessage({
        type: 'success',
        text: `Settings saved for all ${savedMatches.length} matches. Kickoff times for ${upcomingMatches.length} upcoming matches were scheduled sequentially from the selected first-match time. Scores and statuses were left unchanged.`,
      });
    } catch (error) {
      console.error('Error saving settings to all matches:', error);
      setGlobalSettingsMessage({
        type: 'error',
        text: error instanceof Error ? error.message : 'Failed to save settings to matches.',
      });
    } finally {
      setSavingGlobalSettings(false);
    }
  };

  // Save to Database
  const handleSaveFixturesToDatabase = async () => {
    const activeFixtures = customFixtures;

    if (activeFixtures.length === 0) {
      setErrorMessage('Add a new match before saving. Existing saved fixtures are locked and will not be changed.');
      return;
    }
    if (
      activeFixtures.some(
        (fixture) =>
          fixture.teamA &&
          fixture.teamB &&
          fixture.teamA.id === fixture.teamB.id
      )
    ) {
      setErrorMessage('Team A and Team B must be different teams for every match.');
      return;
    }

    setGenerating(true);
    setErrorMessage(null);
    setSaveSuccess(false);

    try {
      const rowsToInsert = activeFixtures.map((f, idx) => {
        const baseNote = f.isDecidedLater
          ? `${f.stageName} • [TBD: ${f.placeholderTeamA || 'TBD'} vs ${f.placeholderTeamB || 'TBD'}]`
          : f.stageName;
        const fBpo = f.ballsPerOver || ballsPerOver;
        const fWkts = f.maxWickets || maxWickets;
        return {
          match_number: f.matchNumber || idx + 1,
          status_note: encodeMatchRules(baseNote, { ballsPerOver: fBpo, maxWickets: fWkts }),
          team_a_id: f.teamA ? f.teamA.id : null,
          team_b_id: f.teamB ? f.teamB.id : null,
          match_date: f.matchDate,
          total_overs: f.totalOvers || totalOvers,
          max_wickets: fWkts,
          balls_per_over: fBpo,
          venue: f.venue || venue,
          status: 'upcoming',
          current_innings: 1,
        };
      });

      try {
        const fixtureNotes = JSON.parse(
          localStorage.getItem('cricket_fiesta_fixture_notes') || '{}'
        ) as Record<number, string>;
        const fixtureBpo = JSON.parse(
          localStorage.getItem('cricket_fiesta_balls_per_over') || '{}'
        ) as Record<number, number>;
        activeFixtures.forEach((f, idx) => {
          const num = f.matchNumber || idx + 1;
          const note = f.isDecidedLater
            ? `${f.stageName} • [TBD: ${f.placeholderTeamA || 'TBD'} vs ${f.placeholderTeamB || 'TBD'}]`
            : f.stageName;
          fixtureNotes[num] = note;
          fixtureBpo[num] = f.ballsPerOver || ballsPerOver;
        });
        localStorage.setItem('cricket_fiesta_fixture_notes', JSON.stringify(fixtureNotes));
        localStorage.setItem('cricket_fiesta_balls_per_over', JSON.stringify(fixtureBpo));
      } catch (e) {
        console.warn('Could not cache fixture notes:', e);
      }

      let currentRows: any[] = [...rowsToInsert];
      let insertErr: any = null;

      for (let attempt = 0; attempt < 5; attempt++) {
        const res = await supabase.from('matches').insert(currentRows);
        insertErr = res.error;
        if (!insertErr) break;

        const errStr = (insertErr.message || '').toLowerCase();
        let strippedAny = false;

        if (errStr.includes('status_note')) {
          currentRows = currentRows.map(({ status_note, ...rest }: any) => rest);
          strippedAny = true;
        }
        if (errStr.includes('max_wickets')) {
          currentRows = currentRows.map(({ max_wickets, ...rest }: any) => rest);
          strippedAny = true;
        }
        if (errStr.includes('balls_per_over')) {
          currentRows = currentRows.map(({ balls_per_over, ...rest }: any) => rest);
          strippedAny = true;
        }

        if (!strippedAny) {
          break;
        }
      }

      if (insertErr) {
        throw new Error(insertErr.message);
      }

      setSaveSuccess(true);
      setTimeout(() => {
        router.push('/matches');
      }, 1500);
    } catch (err: any) {
      console.error(err);
      setErrorMessage(err?.message || 'Failed to save tournament fixtures.');
    } finally {
      setGenerating(false);
    }
  };

  return (
    <div className="space-y-5 max-w-5xl mx-auto pb-12">
      {/* Top Banner - Clean, Minimal Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <Link
            href="/matches"
            className="inline-flex items-center gap-1.5 text-xs font-bold text-blue-700 hover:text-blue-900 mb-1 transition"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Back to Matches</span>
          </Link>
          <h1 className="text-xl sm:text-2xl font-black text-blue-950 flex items-center gap-2">
            <GitBranch className="w-6 h-6 text-blue-600" />
            <span>Schedule Fixtures</span>
          </h1>
          <p className="mt-1 text-xs text-slate-500">
            Set each kickoff time to drive the User dashboard and registration countdowns.
          </p>
        </div>

        <div className="flex flex-wrap items-center justify-end gap-2">
          <button
            type="button"
            onClick={() => {
              setDeleteUpcomingError(null);
              setShowDeleteUpcomingConfirm(true);
            }}
            disabled={loading || deletingUpcomingMatches || upcomingFixtureCount === 0}
            className="inline-flex items-center gap-1.5 rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs font-bold text-red-700 shadow-xs transition hover:bg-red-100 disabled:cursor-not-allowed disabled:opacity-50"
            title={`Delete all upcoming fixtures (${upcomingFixtureCount}); live, paused, and completed matches are preserved`}
          >
            <Trash2 className="h-3.5 w-3.5" />
            <span>Delete Fixtures ({upcomingFixtureCount})</span>
          </button>
          <button
            onClick={() => {
              if (
                customFixtures.length > 0 &&
                !window.confirm('Refreshing will discard unsaved new matches. Continue?')
              ) {
                return;
              }
              fetchTeams();
            }}
            disabled={loading}
            className="p-2 text-blue-700 hover:bg-blue-50 bg-white border border-blue-200 rounded-xl shadow-xs transition"
            title="Refresh Teams"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      {errorMessage && (
        <div className="p-3.5 bg-red-50 border border-red-300 rounded-xl text-red-700 text-xs sm:text-sm flex items-start gap-2.5 shadow-xs">
          <AlertTriangle className="w-4 h-4 flex-shrink-0 text-red-600 mt-0.5" />
          <div>
            <h4 className="font-bold">Error</h4>
            <p className="text-xs mt-0.5">{errorMessage}</p>
          </div>
        </div>
      )}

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

      {saveSuccess && (
        <div className="p-3.5 bg-emerald-50 border border-emerald-300 rounded-xl text-emerald-900 flex items-center gap-2.5 shadow-xs">
          <CheckCircle2 className="w-5 h-5 text-emerald-600 flex-shrink-0" />
          <div>
            <h4 className="font-bold text-xs sm:text-sm">✓ New Matches Added Successfully!</h4>
            <p className="text-xs text-emerald-700 mt-0.5">New fixtures added. Redirecting to matches console...</p>
          </div>
        </div>
      )}

      {/* Tournament Settings Card - Clean & Compact */}
      <div className="bg-white border border-blue-100 rounded-2xl p-4 sm:p-5 shadow-xs space-y-3">
        <div className="flex items-center justify-between pb-2 border-b border-slate-100">
          <div className="flex items-center gap-2">
            <span className="text-xs font-black text-blue-950 uppercase tracking-wide">
              Match Settings
            </span>
            <span className="text-xs font-bold text-blue-700 bg-blue-50 border border-blue-200 px-2 py-0.5 rounded-full">
              {displayedMatchCount} {displayedMatchCount === 1 ? 'Match' : 'Matches'}
            </span>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => handleAutoSpaceDates(matchDurationMinutes)}
              disabled={customFixtures.length <= 1}
              className="px-2.5 py-1 bg-slate-50 hover:bg-slate-100 text-slate-700 border border-slate-200 font-bold text-xs rounded-lg transition flex items-center gap-1 disabled:opacity-40"
              title="Auto-space start times sequentially"
            >
              <Clock className="w-3.5 h-3.5 text-blue-600" />
              <span>Auto-Space ({matchDurationMinutes}m)</span>
            </button>
            {customFixtures.length > 1 && (
              <button
                type="button"
                onClick={() => {
                  if (window.confirm('Keep only one new match? Saved fixtures will not be changed.')) {
                    setCustomFixtures((prev) => prev.slice(0, 1));
                  }
                }}
                className="p-1 text-slate-400 hover:text-red-600 hover:bg-red-50 rounded-lg transition"
                title="Keep one new match"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </div>

        {/* Compact Settings Grid */}
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5 text-xs">
          <div>
            <label className="block text-[11px] font-bold text-slate-600 mb-1">
              Overs
            </label>
            <input
              type="number"
              min={1}
              max={50}
              value={totalOvers}
              onChange={(e) => {
                const val = Number(e.target.value) || 10;
                setGlobalSettingsMessage(null);
                setTotalOvers(val);
                setCustomFixtures((prev) => prev.map((m) => ({ ...m, totalOvers: val })));
              }}
              className="w-full px-2.5 py-1.5 rounded-xl border border-slate-200 font-bold text-blue-950 focus:outline-none focus:border-blue-500 bg-slate-50 focus:bg-white"
            />
          </div>

          <div>
            <label className="block text-[11px] font-bold text-slate-600 mb-1">
              Balls / Over
            </label>
            <select
              value={ballsPerOver}
              onChange={(e) => {
                const val = Number(e.target.value);
                setGlobalSettingsMessage(null);
                setBallsPerOver(val);
                setCustomFixtures((prev) => prev.map((m) => ({ ...m, ballsPerOver: val })));
              }}
              className="w-full px-2 py-1.5 rounded-xl border border-blue-300 font-extrabold text-blue-950 bg-blue-50 focus:bg-white focus:outline-none"
            >
              <option value="4">4 Balls</option>
              <option value="5">5 Balls</option>
              <option value="6">6 Balls</option>
              <option value="8">8 Balls</option>
            </select>
          </div>

          <div>
            <label className="block text-[11px] font-bold text-slate-600 mb-1">
              Max Wickets
            </label>
            <div className="px-2.5 py-1.5 rounded-xl bg-emerald-50 border border-emerald-300 text-emerald-900 font-extrabold text-[11px] flex items-center justify-between">
              <span>{maxWickets} Wkts</span>
              <span className="text-[9px] text-emerald-700 bg-emerald-100 px-1.5 py-0.2 rounded font-bold">
                Auto
              </span>
            </div>
          </div>

          <div>
            <label className="block text-[11px] font-bold text-slate-600 mb-1">
              Duration
            </label>
            <select
              value={matchDurationMinutes}
              onChange={(e) => setMatchDurationMinutes(Number(e.target.value))}
              className="w-full px-2 py-1.5 rounded-xl border border-slate-200 font-bold text-slate-800 bg-slate-50 focus:outline-none"
            >
              <option value={45}>45 Mins</option>
              <option value={60}>60 Mins</option>
              <option value={90}>90 Mins</option>
              <option value={120}>2 Hours</option>
            </select>
          </div>

          <div className="col-span-2 sm:col-span-1 lg:col-span-2">
            <label className="block text-[11px] font-bold text-slate-600 mb-1">
              Venue
            </label>
            <div className="relative">
              <MapPin className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={venue}
                onChange={(e) => {
                  setGlobalSettingsMessage(null);
                  setVenue(e.target.value);
                  setCustomFixtures((prev) => prev.map((m) => ({ ...m, venue: e.target.value })));
                }}
                className="w-full pl-8 pr-2.5 py-1.5 rounded-xl border border-slate-200 font-semibold text-slate-800 bg-slate-50 focus:bg-white focus:outline-none"
              />
            </div>
          </div>
        </div>

        <div className="pt-2 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs border-t border-slate-100">
          <div className="flex items-center gap-2">
            <Calendar className="w-3.5 h-3.5 text-slate-400" />
            <span className="text-slate-500 font-medium text-[11px]">First Match:</span>
            <input
              type="datetime-local"
              value={startDate}
              onChange={(e) => {
                setStartDate(e.target.value);
                if (customFixtures.length > 0) {
                  setCustomFixtures((prev) => {
                    const copy = [...prev];
                    copy[0] = { ...copy[0], matchDate: fromLocalDatetime(e.target.value) };
                    return copy;
                  });
                }
              }}
              className="px-2 py-1 rounded-lg border border-slate-200 text-xs font-bold text-blue-950 bg-white"
            />
          </div>

          <span className="text-[11px] font-medium text-emerald-700">
            Saved fixtures are locked; only new matches will be added.
          </span>
        </div>

        <div className="pt-3 border-t border-slate-100 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="space-y-1">
            <p className="text-[11px] text-slate-500">
              Saves match settings for all saved matches. Upcoming kickoff times are rescheduled from the First Match time using the selected duration; live, paused, and completed match times are preserved.
            </p>
            {globalSettingsMessage && (
              <p
                role={globalSettingsMessage.type === 'error' ? 'alert' : 'status'}
                className={`text-xs font-semibold ${
                  globalSettingsMessage.type === 'error' ? 'text-red-700' : 'text-emerald-700'
                }`}
              >
                {globalSettingsMessage.text}
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={handleSaveSettingsToAllMatches}
            disabled={savingGlobalSettings}
            className="px-4 py-2 bg-blue-700 hover:bg-blue-800 text-white font-bold text-xs rounded-xl transition flex items-center justify-center gap-1.5 disabled:opacity-50 disabled:cursor-not-allowed"
          >
            {savingGlobalSettings ? (
              <>
                <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                Saving Settings...
              </>
            ) : (
              <>
                <CheckCircle2 className="w-3.5 h-3.5" />
                Save Settings to All Matches
              </>
            )}
          </button>
        </div>
      </div>

      {/* List of Matches */}
      <div className="space-y-3.5">
        {savedFixtures.map((fix, idx) => {
          const teamAName = fix.teamA?.name || fix.placeholderTeamA || 'TBD';
          const teamBName = fix.teamB?.name || fix.placeholderTeamB || 'TBD';
          return (
            <div
              key={fix.id || `saved-fixture-${fix.matchNumber}-${idx}`}
              className="rounded-2xl border border-slate-200 bg-slate-50 p-4 shadow-xs"
            >
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div className="flex min-w-0 items-center gap-2.5">
                  <LockKeyhole className="h-4 w-4 flex-shrink-0 text-slate-400" />
                  <span className="rounded-lg bg-slate-200 px-2.5 py-1 font-mono text-xs font-black text-slate-700">
                    Match #{fix.matchNumber}
                  </span>
                  <span className="truncate text-sm font-bold text-slate-800">{fix.stageName}</span>
                  <span className="rounded-full border border-slate-300 bg-white px-2 py-0.5 text-[10px] font-bold uppercase text-slate-500">
                    {fix.status || 'saved'} · Locked
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-500">
                  <span>{new Date(fix.matchDate).toLocaleString()}</span>
                  <span>{fix.totalOvers} ov · {fix.ballsPerOver || 6} balls/ov · {fix.maxWickets} wkts</span>
                  <span>{fix.venue}</span>
                </div>
              </div>
              <div className="mt-3 flex items-center justify-center gap-4 rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm font-bold text-slate-700">
                <span className="min-w-0 truncate text-right">{teamAName}</span>
                <span className="flex-shrink-0 text-[10px] font-black uppercase tracking-wider text-slate-400">vs</span>
                <span className="min-w-0 truncate">{teamBName}</span>
              </div>
            </div>
          );
        })}

        {customFixtures.map((fix, idx) => {
          const isTeamATbd = !fix.teamA || !!fix.placeholderTeamA;
          const isTeamBTbd = !fix.teamB || !!fix.placeholderTeamB;

          return (
            <div
              key={idx}
              className="bg-white border border-blue-100 hover:border-blue-300 rounded-2xl p-3.5 sm:p-4 shadow-xs transition space-y-3"
            >
              {/* Top Row: Reordering, Match #, Stage Name, Presets, Actions */}
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 pb-2.5 border-b border-slate-100">
                <div className="flex items-center gap-2 flex-wrap">
                  {/* Order Buttons */}
                  <div className="flex items-center border border-slate-200 rounded-lg overflow-hidden bg-slate-50">
                    <button
                      type="button"
                      onClick={() => handleMoveCustomMatch(idx, 'up')}
                      disabled={idx === 0}
                      className="p-1 hover:bg-blue-50 text-slate-600 hover:text-blue-600 disabled:opacity-30 transition"
                      title="Move Up"
                    >
                      <ChevronUp className="w-3.5 h-3.5" />
                    </button>
                    <span className="w-px h-3.5 bg-slate-200" />
                    <button
                      type="button"
                      onClick={() => handleMoveCustomMatch(idx, 'down')}
                      disabled={idx === customFixtures.length - 1}
                      className="p-1 hover:bg-blue-50 text-slate-600 hover:text-blue-600 disabled:opacity-30 transition"
                      title="Move Down"
                    >
                      <ChevronDown className="w-3.5 h-3.5" />
                    </button>
                  </div>

                  <span className="font-mono font-black text-xs px-2.5 py-1 bg-blue-600 text-white rounded-lg">
                    Match #{fix.matchNumber}
                  </span>

                  {/* Stage Name input */}
                  <input
                    type="text"
                    value={fix.stageName}
                    onChange={(e) => handleUpdateCustomMatch(idx, { stageName: e.target.value })}
                    placeholder="Stage Name (e.g. Semi-Final 1)"
                    className="px-2.5 py-1 text-xs font-bold text-blue-950 bg-blue-50/50 border border-blue-200 rounded-lg focus:bg-white focus:border-blue-500 focus:outline-none w-40 sm:w-48"
                  />

                  {/* Quick Presets */}
                  <div className="hidden sm:flex items-center gap-1">
                    {['Group', 'Quarter-Final', 'Semi-Final', '🏆 Grand Final'].map(
                      (preset) => (
                        <button
                          key={preset}
                          type="button"
                          onClick={() => {
                            if (preset === 'Semi-Final') {
                              handleUpdateCustomMatch(idx, {
                                stageName: 'Semi-Final',
                                stageType: 'semi',
                                placeholderTeamA: 'Winner QF 1',
                                placeholderTeamB: 'Winner QF 2',
                                teamA: null,
                                teamB: null,
                                isDecidedLater: true,
                              });
                            } else if (preset === '🏆 Grand Final') {
                              handleUpdateCustomMatch(idx, {
                                stageName: '🏆 Grand Final',
                                stageType: 'final',
                                placeholderTeamA: 'Winner Semi-Final 1',
                                placeholderTeamB: 'Winner Semi-Final 2',
                                teamA: null,
                                teamB: null,
                                isDecidedLater: true,
                              });
                            } else {
                              handleUpdateCustomMatch(idx, { stageName: preset });
                            }
                          }}
                          className="text-[10px] font-bold px-2 py-0.5 bg-slate-100 hover:bg-blue-100 text-slate-600 hover:text-blue-700 rounded-md transition"
                        >
                          {preset}
                        </button>
                      )
                    )}
                  </div>
                </div>

                {/* Right Actions: Duplicate, Delete */}
                <div className="flex items-center gap-1 self-end sm:self-center">
                  <button
                    type="button"
                    onClick={() => handleDuplicateCustomMatch(idx)}
                    className="p-1.5 text-slate-500 hover:text-blue-600 hover:bg-blue-50 rounded-lg transition"
                    title="Duplicate Match"
                  >
                    <Copy className="w-3.5 h-3.5" />
                  </button>
                  {(customFixtures.length > 1 || savedFixtures.length > 0) && (
                    <button
                      type="button"
                      onClick={() => handleDeleteCustomMatch(idx)}
                      className="p-1.5 text-slate-400 hover:text-red-600 hover:bg-red-50 rounded-lg transition"
                      title="Delete Match"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>

              {/* Middle Section: Team A vs Team B Grid */}
              <div className="grid grid-cols-1 md:grid-cols-11 gap-3 items-center">
                {/* Team A Box (5 cols) */}
                <div className="md:col-span-5 p-3 bg-slate-50/90 rounded-xl border border-slate-200 space-y-2">
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="font-extrabold text-blue-900 uppercase tracking-wide">Team A</span>
                    <button
                      type="button"
                      onClick={() => {
                        if (isTeamATbd) {
                          handleUpdateCustomMatch(idx, {
                            placeholderTeamA: '',
                            teamA: teams[0] || null,
                            isDecidedLater: isTeamBTbd,
                          });
                        } else {
                          handleUpdateCustomMatch(idx, {
                            teamA: null,
                            placeholderTeamA: 'Winner Match 1',
                            isDecidedLater: true,
                          });
                        }
                      }}
                      className="text-[10px] font-bold text-indigo-600 hover:underline"
                    >
                      {isTeamATbd ? '⇄ Pick Team' : '⇄ Set as TBD'}
                    </button>
                  </div>

                  {isTeamATbd ? (
                    <div className="space-y-0.5">
                      <input
                        type="text"
                        value={fix.placeholderTeamA || ''}
                        onChange={(e) =>
                          handleUpdateCustomMatch(idx, {
                            placeholderTeamA: e.target.value,
                            isDecidedLater: true,
                          })
                        }
                        placeholder="e.g. Winner QF 1"
                        className="w-full px-2.5 py-1.5 rounded-lg border border-amber-300 bg-amber-50/40 text-xs font-bold text-amber-900 focus:outline-none"
                      />
                      <span className="text-[9px] text-amber-700 block font-medium">TBD Qualifier slot</span>
                    </div>
                  ) : (
                    <select
                      value={fix.teamA?.id || ''}
                      onChange={(e) => {
                        const t = teams.find((item) => item.id === e.target.value) || null;
                        handleUpdateCustomMatch(idx, { teamA: t, placeholderTeamA: '' });
                      }}
                      className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-bold text-slate-800 focus:outline-none"
                    >
                      <option value="">-- Choose Team A --</option>
                      {teams.map((t) => (
                        <option
                          key={t.id}
                          value={t.id}
                          disabled={!isTeamBTbd && t.id === fix.teamB?.id}
                        >
                          {t.name} ({t.short_name}) {t.academic_year ? `• ${t.academic_year}` : ''}
                        </option>
                      ))}
                    </select>
                  )}
                </div>

                {/* Animated VS Center (1 col) - ONLY VS WITH ANIMATION */}
                <div className="md:col-span-1 flex items-center justify-center py-2">
                  <div className="relative flex items-center justify-center">
                    <span className="absolute w-8 h-8 rounded-full bg-blue-500/25 animate-ping" />
                    <span className="relative z-10 w-9 h-9 rounded-full bg-gradient-to-tr from-blue-700 via-indigo-600 to-blue-500 text-white font-black text-xs flex items-center justify-center shadow-md shadow-blue-500/30 border border-white/60 tracking-wider">
                      VS
                    </span>
                  </div>
                </div>

                {/* Team B Box (5 cols) */}
                <div className="md:col-span-5 p-3 bg-slate-50/90 rounded-xl border border-slate-200 space-y-2">
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="font-extrabold text-blue-900 uppercase tracking-wide">Team B</span>
                    <button
                      type="button"
                      onClick={() => {
                        if (isTeamBTbd) {
                          handleUpdateCustomMatch(idx, {
                            placeholderTeamB: '',
                            teamB: teams[1] || teams[0] || null,
                            isDecidedLater: isTeamATbd,
                          });
                        } else {
                          handleUpdateCustomMatch(idx, {
                            teamB: null,
                            placeholderTeamB: 'Winner Match 2',
                            isDecidedLater: true,
                          });
                        }
                      }}
                      className="text-[10px] font-bold text-indigo-600 hover:underline"
                    >
                      {isTeamBTbd ? '⇄ Pick Team' : '⇄ Set as TBD'}
                    </button>
                  </div>

                  {isTeamBTbd ? (
                    <div className="space-y-0.5">
                      <input
                        type="text"
                        value={fix.placeholderTeamB || ''}
                        onChange={(e) =>
                          handleUpdateCustomMatch(idx, {
                            placeholderTeamB: e.target.value,
                            isDecidedLater: true,
                          })
                        }
                        placeholder="e.g. Winner QF 2"
                        className="w-full px-2.5 py-1.5 rounded-lg border border-amber-300 bg-amber-50/40 text-xs font-bold text-amber-900 focus:outline-none"
                      />
                      <span className="text-[9px] text-amber-700 block font-medium">TBD Qualifier slot</span>
                    </div>
                  ) : (
                    <select
                      value={fix.teamB?.id || ''}
                      onChange={(e) => {
                        const t = teams.find((item) => item.id === e.target.value) || null;
                        handleUpdateCustomMatch(idx, { teamB: t, placeholderTeamB: '' });
                      }}
                      className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-bold text-slate-800 focus:outline-none"
                    >
                      <option value="">-- Choose Team B --</option>
                      {teams.map((t) => (
                        <option
                          key={t.id}
                          value={t.id}
                          disabled={!isTeamATbd && t.id === fix.teamA?.id}
                        >
                          {t.name} ({t.short_name}) {t.academic_year ? `• ${t.academic_year}` : ''}
                        </option>
                      ))}
                    </select>
                  )}
                </div>
              </div>

              {/* Bottom Strip: Venue & Match Date/Time */}
              <div className="flex flex-col sm:flex-row items-center gap-3 pt-2 border-t border-slate-100 text-xs">
                <div className="flex items-center gap-1.5 flex-1 w-full sm:w-auto">
                  <MapPin className="w-3.5 h-3.5 text-slate-400 flex-shrink-0" />
                  <input
                    type="text"
                    value={fix.venue}
                    onChange={(e) => handleUpdateCustomMatch(idx, { venue: e.target.value })}
                    placeholder="Ground / Venue Name"
                    className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 text-xs text-slate-700 bg-white focus:outline-none"
                  />
                </div>
                <div className="flex items-center gap-1.5 w-full sm:w-auto">
                  <Calendar className="w-3.5 h-3.5 text-slate-400 flex-shrink-0" />
                  <input
                    type="datetime-local"
                    value={toLocalDatetime(fix.matchDate)}
                    onChange={(e) =>
                      handleUpdateCustomMatch(idx, { matchDate: fromLocalDatetime(e.target.value) })
                    }
                    aria-label={`Match ${fix.matchNumber} kickoff time`}
                    title="This kickoff time drives the User dashboard and registration countdowns."
                    className="px-2.5 py-1.5 text-xs font-semibold text-slate-700 bg-white border border-slate-200 rounded-lg text-center"
                  />
                </div>
              </div>
            </div>
          );
        })}

        {/* BOTTOM ACTION BAR - ONLY PLACE WHERE + MATCH, + SEMI-FINAL, + GRAND FINAL EXIST */}
        <div className="flex flex-col sm:flex-row items-center justify-between gap-3 p-4 bg-white border-2 border-dashed border-blue-200 rounded-2xl shadow-xs">
          <div className="flex items-center gap-2 flex-wrap">
            <button
              type="button"
              onClick={handleAddCustomMatch}
              className="px-3.5 py-2 bg-blue-50 hover:bg-blue-100 text-blue-700 font-bold text-xs rounded-xl border border-blue-200 transition flex items-center justify-center gap-1.5"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>+ Add Match</span>
            </button>
            <button
              type="button"
              onClick={handleAddSemiFinal}
              className="px-3.5 py-2 bg-indigo-50 hover:bg-indigo-100 text-indigo-800 font-bold text-xs rounded-xl border border-indigo-200 transition flex items-center justify-center gap-1.5"
            >
              <Trophy className="w-3.5 h-3.5 text-indigo-600" />
              <span>+ Semi-Final</span>
            </button>
            <button
              type="button"
              onClick={handleAddFinal}
              className="px-3.5 py-2 bg-amber-50 hover:bg-amber-100 text-amber-800 font-bold text-xs rounded-xl border border-amber-200 transition flex items-center justify-center gap-1.5"
            >
              <Trophy className="w-3.5 h-3.5 text-amber-600" />
              <span>+ Grand Final</span>
            </button>
          </div>

          <button
            type="button"
            onClick={handleSaveFixturesToDatabase}
            disabled={generating || customFixtures.length === 0}
            className="w-full sm:w-auto px-6 py-2.5 bg-gradient-to-r from-blue-700 via-blue-600 to-indigo-700 hover:from-blue-800 hover:to-indigo-800 text-white font-extrabold text-sm rounded-xl shadow-md transition flex items-center justify-center gap-2 disabled:opacity-50"
          >
            {generating ? (
              <>
                <RefreshCw className="w-4 h-4 animate-spin" />
                <span>Saving to Database...</span>
              </>
            ) : (
              <>
                <CheckCircle2 className="w-4 h-4 text-green-300" />
                <span>
                  Add {customFixtures.length} New Match{customFixtures.length === 1 ? '' : 'es'}
                </span>
              </>
            )}
          </button>
        </div>
      </div>

      {showDeleteUpcomingConfirm && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-blue-950/60 p-4 backdrop-blur-sm">
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="delete-upcoming-fixtures-title"
            className="w-full max-w-md space-y-4 rounded-2xl border border-red-200 bg-white p-6 shadow-2xl"
          >
            <div className="flex items-start gap-3">
              <div className="flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-xl bg-red-100 text-red-700">
                <Trash2 className="h-5 w-5" />
              </div>
              <div>
                <h2 id="delete-upcoming-fixtures-title" className="text-lg font-extrabold text-blue-950">
                  Delete fixtures?
                </h2>
                <p className="mt-1 text-sm text-slate-600">
                  This will remove all {upcomingFixtureCount} saved upcoming fixture{upcomingFixtureCount === 1 ? '' : 's'}.
                </p>
              </div>
            </div>

            <p className="rounded-xl border border-red-100 bg-red-50 p-3 text-xs text-red-700">
              This cannot be undone. Linked score data will also be removed. Live, paused, and completed
              matches, along with unsaved fixture drafts, will be kept.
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
                onClick={handleDeleteAllUpcomingMatches}
                disabled={deletingUpcomingMatches || upcomingFixtureCount === 0}
                className="rounded-xl bg-red-600 px-4 py-2 text-sm font-bold text-white transition hover:bg-red-700 disabled:opacity-50"
              >
                {deletingUpcomingMatches ? 'Deleting...' : 'Delete Fixtures'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
