'use client';

import React, { useEffect, useState } from 'react';
import { useParams } from 'next/navigation';
import Link from 'next/link';
import {
  ArrowLeft,
  CloudRain,
  Play,
  Ban,
  SlidersHorizontal,
  Trophy,
  ArrowRightLeft,
  CheckCircle2,
  PauseCircle,
  Coins,
} from 'lucide-react';
import { supabase } from '@/lib/supabaseClient';
import {
  encodeMatchRules,
  getMatchBallsPerOver,
  getMatchDlsState,
  getMatchMaxWickets,
  parseMatchRules,
} from '@/lib/matchRules';
import {
  calculateDlsParScore,
  calculateDlsRevisedTarget,
  DlsState,
} from '@/lib/dls';
import { Match, Team, Player, ScorecardSummary } from '@/types/cricket';
import TeamLogo from '@/components/TeamLogo';
import ScoringPad from '@/components/ScoringPad';

function oversToBalls(overs: number, ballsPerOver: number = 6): number {
  const wholeOvers = Math.floor(overs);
  const partialBalls = Math.round((overs - wholeOvers) * 10);
  return wholeOvers * ballsPerOver + partialBalls;
}

function ballsToOvers(balls: number, ballsPerOver: number = 6): number {
  const safeBalls = Math.max(0, balls);
  return Number((Math.floor(safeBalls / ballsPerOver) + (safeBalls % ballsPerOver) / 10).toFixed(1));
}

interface BowlingDelivery {
  id?: string;
  over_number: number;
  ball_number: number;
  bowler_id: string | null;
  batter_runs: number;
  extra_runs: number;
  extra_type: 'wide' | 'no_ball' | 'bye' | 'leg_bye' | 'penalty' | null;
  is_wicket: boolean;
  wicket_type?: string | null;
  created_at?: string;
}

function getBowlerRunsConceded(delivery: BowlingDelivery): number {
  return (
    delivery.batter_runs +
    (delivery.extra_type === 'wide' || delivery.extra_type === 'no_ball'
      ? delivery.extra_runs
      : 0)
  );
}

function isBowlerCreditedWicket(delivery: BowlingDelivery): boolean {
  return delivery.is_wicket && !/run[\s_-]?out/i.test(delivery.wicket_type || '');
}

export default function ScorerPage() {
  const params = useParams();
  const matchId = params.matchId as string;

  const [match, setMatch] = useState<Match | null>(null);
  const [teamA, setTeamA] = useState<Team | null>(null);
  const [teamB, setTeamB] = useState<Team | null>(null);
  const [teamAPlayers, setTeamAPlayers] = useState<Player[]>([]);
  const [teamBPlayers, setTeamBPlayers] = useState<Player[]>([]);
  const [scorecard, setScorecard] = useState<ScorecardSummary | null>(null);
  const [recentBalls, setRecentBalls] = useState<string[]>([]);
  const [currentInningsDeliveries, setCurrentInningsDeliveries] = useState<BowlingDelivery[]>([]);
  const [currentBowlerId, setCurrentBowlerId] = useState('');
  const [selectedBowlerId, setSelectedBowlerId] = useState('');
  const [firstInningsSummary, setFirstInningsSummary] = useState<{
    teamName: string;
    runs: number;
    wickets: number;
    overs: number;
  } | null>(null);

  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [pendingSyncCount, setPendingSyncCount] = useState(0);
  const [statusFeedback, setStatusFeedback] = useState<string | null>(null);

  const syncQueueRef = React.useRef<Promise<void>>(Promise.resolve());
  const unsupportedColsRef = React.useRef<Set<string>>(new Set());
  const [dismissedIds, setDismissedIds] = useState<string[]>([]);
  const undoStackRef = React.useRef<
    {
      scorecard: ScorecardSummary;
      recentBalls: string[];
      dismissedIds: string[];
      currentInningsDeliveries: BowlingDelivery[];
      currentBowlerId: string;
    }[]
  >([]);
  const [showBowlerModal, setShowBowlerModal] = useState(false);
  const liveStateRef = React.useRef<{
    match: Match | null;
    scorecard: ScorecardSummary | null;
    recentBalls: string[];
    dismissedIds: string[];
    currentInningsDeliveries: BowlingDelivery[];
    currentBowlerId: string;
  }>({
    match: null,
    scorecard: null,
    recentBalls: [],
    dismissedIds: [],
    currentInningsDeliveries: [],
    currentBowlerId: '',
  });

  React.useEffect(() => {
    liveStateRef.current = {
      ...liveStateRef.current,
      match,
      scorecard,
      recentBalls,
      dismissedIds,
      currentInningsDeliveries,
      currentBowlerId,
    };
  }, [match, scorecard, recentBalls, dismissedIds, currentInningsDeliveries, currentBowlerId]);

  // Modals
  const [showPauseModal, setShowPauseModal] = useState(false);
  const [pauseReason, setPauseReason] = useState('Rain Delay');
  const [applyDlsOnPause, setApplyDlsOnPause] = useState(true);
  const [showDlsModal, setShowDlsModal] = useState(false);
  const [dlsNewOvers, setDlsNewOvers] = useState(10);

  const [showSuspendModal, setShowSuspendModal] = useState(false);
  const [suspendReason, setSuspendReason] = useState('Match Suspended due to Rain');

  const [showSettingsModal, setShowSettingsModal] = useState(false);
  const [editOvers, setEditOvers] = useState(10);
  const [editBallsPerOver, setEditBallsPerOver] = useState(6);
  const [editMaxWickets, setEditMaxWickets] = useState(10);
  const [editTarget, setEditTarget] = useState<string>('');

  // Toss State
  const [tossWinnerId, setTossWinnerId] = useState<string>('');
  const [tossDecision, setTossDecision] = useState<'bat' | 'bowl' | ''>('');

  // Helpers to resolve teams based on toss
  const getTossWinnerTeam = () => {
    if (!tossWinnerId) return null;
    return tossWinnerId === teamA?.id ? teamA : teamB;
  };

  const getTossLoserTeam = () => {
    if (!tossWinnerId) return null;
    return tossWinnerId === teamA?.id ? teamB : teamA;
  };

  const getBattingFirstTeam = () => {
    if (!tossWinnerId || !tossDecision) return null;
    const winner = getTossWinnerTeam();
    const loser = getTossLoserTeam();
    return tossDecision === 'bat' ? winner : loser;
  };

  const getBowlingFirstTeam = () => {
    if (!tossWinnerId || !tossDecision) return null;
    const winner = getTossWinnerTeam();
    const loser = getTossLoserTeam();
    return tossDecision === 'bat' ? loser : winner;
  };

  // Safe helper to update matches table (gracefully handles optional columns & preserves rule metadata)
  const updateMatchRecord = async (updates: Record<string, unknown>) => {
    const nextBpo =
      typeof updates.balls_per_over === 'number'
        ? updates.balls_per_over
        : getMatchBallsPerOver(match);
    const nextWkts =
      typeof updates.max_wickets === 'number'
        ? updates.max_wickets
        : getMatchMaxWickets(match);
    const existingDls = getMatchDlsState(match);
    const incomingDls =
      typeof updates.status_note === 'string'
        ? parseMatchRules(updates.status_note).dls
        : undefined;

    const payload: Record<string, unknown> = { ...updates };

    if ('status_note' in payload || 'balls_per_over' in payload || 'max_wickets' in payload) {
      const baseNote =
        'status_note' in payload
          ? (payload.status_note as string | null)
          : match?.status_note;
      payload.status_note = encodeMatchRules(baseNote, {
        ballsPerOver: nextBpo,
        maxWickets: nextWkts,
        dls: incomingDls !== undefined ? incomingDls : existingDls,
      });
    }

    // Strip columns previously discovered to be absent so updates never pay retry latency
    unsupportedColsRef.current.forEach((col) => {
      delete payload[col];
    });

    let { error } = await supabase.from('matches').update(payload).eq('id', matchId);
    if (error && (error.message.includes('status_note') || error.message.includes('max_wickets') || error.message.includes('balls_per_over'))) {
      const cleaned = { ...payload };
      if (error.message.includes('status_note')) {
        unsupportedColsRef.current.add('status_note');
        delete cleaned.status_note;
      }
      if (error.message.includes('max_wickets')) {
        unsupportedColsRef.current.add('max_wickets');
        delete cleaned.max_wickets;
      }
      if (error.message.includes('balls_per_over')) {
        unsupportedColsRef.current.add('balls_per_over');
        delete cleaned.balls_per_over;
      }
      const retry = await supabase.from('matches').update(cleaned).eq('id', matchId);
      error = retry.error;
    }

    if (!error) {
      setMatch((prev) =>
        prev
          ? {
              ...prev,
              ...(updates as Partial<Match>),
              ...(payload.status_note !== undefined
                ? { status_note: payload.status_note as string | null }
                : {}),
            }
          : null
      );
    }
    return error;
  };

  useEffect(() => {
    async function loadMatchData() {
      setLoading(true);
      setCurrentBowlerId('');
      setSelectedBowlerId('');
      setCurrentInningsDeliveries([]);
      setShowBowlerModal(false);
      const { data: matchData } = await supabase
        .from('matches')
        .select('*')
        .eq('id', matchId)
        .single();

      if (matchData) {
        setMatch(matchData);
        setEditOvers(matchData.total_overs || 20);
        setEditBallsPerOver(getMatchBallsPerOver(matchData));
        setEditMaxWickets(getMatchMaxWickets(matchData));
        if (matchData.toss_won_by) {
          setTossWinnerId(matchData.toss_won_by);
        }
        if (matchData.elected_to) {
          setTossDecision(matchData.elected_to as 'bat' | 'bowl');
        }

        const [tA, tB, sc, inn1, pARes, pBRes, delsRes] = await Promise.all([
          supabase.from('teams').select('*').eq('id', matchData.team_a_id).single(),
          supabase.from('teams').select('*').eq('id', matchData.team_b_id).single(),
          supabase.from('scorecards').select('*').eq('match_id', matchId).maybeSingle(),
          supabase
            .from('innings')
            .select('*')
            .eq('match_id', matchId)
            .eq('innings_number', 1)
            .maybeSingle(),
          supabase.from('players').select('*').eq('team_id', matchData.team_a_id).order('created_at', { ascending: true }),
          supabase.from('players').select('*').eq('team_id', matchData.team_b_id).order('created_at', { ascending: true }),
          supabase.from('deliveries').select('*').eq('match_id', matchId).order('created_at', { ascending: true }),
        ]);

        const sortByBattingOrder = (list: Player[]) =>
          [...list].sort((a, b) => (a.jersey_number ?? 999) - (b.jersey_number ?? 999));

        const sortedA = pARes.data ? sortByBattingOrder(pARes.data) : [];
        const sortedB = pBRes.data ? sortByBattingOrder(pBRes.data) : [];

        if (tA.data) setTeamA(tA.data);
        if (tB.data) setTeamB(tB.data);
        setTeamAPlayers(sortedA);
        setTeamBPlayers(sortedB);

        if (inn1.data) {
          const innTeam =
            inn1.data.batting_team_id === tA.data?.id ? tA.data : tB.data;
          setFirstInningsSummary({
            teamName: innTeam?.name || 'Team 1',
            runs: inn1.data.total_runs,
            wickets: inn1.data.total_wickets,
            overs: Number(inn1.data.total_overs_bowled || 0),
          });
        }

        if (sc.data) {
          const matchBpo = getMatchBallsPerOver(matchData);
          const inn1Balls = inn1.data?.total_overs_bowled
            ? oversToBalls(Number(inn1.data.total_overs_bowled), matchBpo)
            : 0;
          const allDels: BowlingDelivery[] = delsRes.data || [];
          let currentInningsDels = allDels;
          if (sc.data.current_innings === 2) {
            const firstInningsEnd = inn1.data?.created_at
              ? new Date(inn1.data.created_at).getTime()
              : 0;
            if (firstInningsEnd > 0) {
              const secondInningsStart = allDels.findIndex(
                (delivery) =>
                  delivery.created_at &&
                  new Date(delivery.created_at).getTime() > firstInningsEnd
              );
              currentInningsDels =
                secondInningsStart >= 0 ? allDels.slice(secondInningsStart) : [];
            } else {
              currentInningsDels = allDels.slice(inn1Balls);
            }
          }
          setCurrentInningsDeliveries(currentInningsDels);

          const outList = currentInningsDels
            .filter((d: any) => d.is_wicket && d.dismissed_player_id)
            .map((d: any) => d.dismissed_player_id as string);
          setDismissedIds(outList);

          const activePlayers = sc.data.batting_team_id === matchData.team_a_id ? sortedA : sortedB;
          const unout = activePlayers.filter((p) => !outList.includes(p.id));
          const resolvedCard: ScorecardSummary = {
            ...sc.data,
            striker_id: sc.data.striker_id || unout[0]?.id,
            non_striker_id: sc.data.non_striker_id || unout[1]?.id,
          };

          const currentLegalBalls = oversToBalls(Number(sc.data.overs || 0), matchBpo);
          const activeOverIndex = Math.floor(currentLegalBalls / matchBpo);
          const currentOverDeliveries = currentInningsDels.filter(
            (delivery) => delivery.over_number === activeOverIndex
          );
          const lastOverBowler = [...currentOverDeliveries]
            .reverse()
            .find((delivery) => delivery.bowler_id)?.bowler_id;
          const activeBowlerId =
            lastOverBowler ||
            (currentOverDeliveries.length === 0 ? resolvedCard.bowler_id || '' : '');
          const inningsHasEnded =
            (sc.data.current_innings === 1 &&
              (currentLegalBalls >= (matchData.total_overs || 20) * matchBpo ||
                sc.data.wickets >= getMatchMaxWickets(matchData))) ||
            matchData.status === 'completed';
          const canSelectBowler =
            matchData.status !== 'upcoming' &&
            matchData.status !== 'suspended' &&
            matchData.status !== 'abandoned';
          setCurrentBowlerId(activeBowlerId);
          setSelectedBowlerId(activeBowlerId);
          setShowBowlerModal(!activeBowlerId && !inningsHasEnded && canSelectBowler);
          liveStateRef.current = {
            match: matchData,
            scorecard: resolvedCard,
            recentBalls: [],
            dismissedIds: outList,
            currentInningsDeliveries,
            currentBowlerId: activeBowlerId,
          };

          setScorecard(resolvedCard);
          if (sc.data.target_runs) {
            setEditTarget(String(sc.data.target_runs));
          }
          let loadedBalls = sc.data.recent_balls
            ? sc.data.recent_balls.split(',').filter(Boolean)
            : [];

          // Self-heal: If recent_balls was truncated by the old 12-ball cap, recover full delivery history
          const expectedBalls = oversToBalls(sc.data.overs, matchBpo);
          if (loadedBalls.length < expectedBalls && allDels.length > 0) {
            try {
              if (currentInningsDels.length > loadedBalls.length) {
                const reconstructed = currentInningsDels.map((del) => {
                  const totalRuns = (del.batter_runs || 0) + (del.extra_runs || 0);
                  if (del.is_wicket) return 'W';
                  if (del.extra_type === 'wide') return `${del.extra_runs || 1}wd`;
                  if (del.extra_type === 'no_ball') return `${del.extra_runs || 1}nb`;
                  if (del.extra_type === 'bye') return `${del.extra_runs || 1}b`;
                  if (del.extra_type === 'leg_bye') return `${del.extra_runs || 1}lb`;
                  return totalRuns.toString();
                });

                loadedBalls = reconstructed;
                await supabase
                  .from('scorecards')
                  .update({ recent_balls: reconstructed.join(',') })
                  .eq('match_id', matchId);
              }
            } catch (healErr) {
              console.warn('Delivery timeline heal notice:', healErr);
            }
          }

          setRecentBalls(loadedBalls);
          liveStateRef.current.recentBalls = loadedBalls;
        } else {
          setCurrentInningsDeliveries([]);
          setCurrentBowlerId('');
          setSelectedBowlerId('');
          setShowBowlerModal(false);
          const initialScore: ScorecardSummary = {
            match_id: matchId,
            current_innings: 1,
            batting_team_id: matchData.team_a_id,
            bowling_team_id: matchData.team_b_id,
            runs: 0,
            wickets: 0,
            overs: 0.0,
            target_runs: null,
            striker_runs: 0,
            striker_balls: 0,
            non_striker_runs: 0,
            non_striker_balls: 0,
            bowler_id: null,
            bowler_overs: 0.0,
            bowler_maidens: 0,
            bowler_runs: 0,
            bowler_wickets: 0,
            recent_balls: '',
          };
          setScorecard(initialScore);
          liveStateRef.current = {
            match: matchData,
            scorecard: initialScore,
            recentBalls: [],
            dismissedIds: [],
            currentInningsDeliveries: [],
            currentBowlerId: '',
          };
        }
      }
      setLoading(false);
    }

    if (matchId) {
      loadMatchData();
    }
  }, [matchId]);

  const ballsPerOver = getMatchBallsPerOver(match);
  const totalOvers = match?.total_overs || 20;
  const maxBalls = totalOvers * ballsPerOver;
  const maxWickets = getMatchMaxWickets(match);

  const battingTeam = scorecard?.batting_team_id === teamA?.id ? teamA : teamB;
  const bowlingTeam = scorecard?.batting_team_id === teamA?.id ? teamB : teamA;
  const currentBattingPlayers =
    scorecard?.batting_team_id === teamA?.id ? teamAPlayers : teamBPlayers;
  const currentBowlingPlayers =
    scorecard?.bowling_team_id === teamA?.id ? teamAPlayers : teamBPlayers;
  const usedBowlerIds = new Set(
    currentInningsDeliveries
      .map((delivery) => delivery.bowler_id)
      .filter((bowlerId): bowlerId is string => Boolean(bowlerId))
  );
  const availableBowlers = currentBowlingPlayers.filter(
    (player) => !usedBowlerIds.has(player.id)
  );

  const activeStriker =
    currentBattingPlayers.find((p) => p.id === scorecard?.striker_id) ||
    currentBattingPlayers.filter((p) => !dismissedIds.includes(p.id))[0] ||
    null;
  const activeNonStriker =
    currentBattingPlayers.find((p) => p.id === scorecard?.non_striker_id) ||
    currentBattingPlayers
      .filter((p) => !dismissedIds.includes(p.id) && p.id !== activeStriker?.id)[0] ||
    null;

  const currentBallsBowled = scorecard ? oversToBalls(scorecard.overs, ballsPerOver) : 0;
  const isInnings1Complete =
    scorecard?.current_innings === 1 &&
    (currentBallsBowled >= maxBalls || (scorecard?.wickets ?? 0) >= maxWickets);

  const isMatchPaused = match?.status === 'paused';
  const isMatchSuspended = match?.status === 'suspended' || match?.status === 'abandoned';
  const isMatchCompleted = match?.status === 'completed';

  const cleanStatusNote = parseMatchRules(match?.status_note).cleanNote;
  const dlsState = getMatchDlsState(match);

  const liveDlsPar =
    scorecard?.current_innings === 2 && firstInningsSummary
      ? calculateDlsParScore({
          team1Runs: firstInningsSummary.runs,
          currentOvers: scorecard.overs,
          currentWickets: scorecard.wickets,
          currentTotalOvers: totalOvers,
          originalOvers: dlsState?.originalOvers || totalOvers,
          ballsPerOver,
          maxWickets,
          inn1Resources: dlsState?.inn1Resources || 100,
          inn2Resources: dlsState?.inn2Resources || 100,
        })
      : null;

  // Determine why scoring pad should be locked (if any)
  let lockedReason: string | null = null;
  if (isMatchCompleted) {
    lockedReason = `Match Completed — ${match?.win_margin || 'Result finalized'}`;
  } else if (isMatchSuspended) {
    lockedReason = `Match Suspended — ${cleanStatusNote || 'Resume match to continue scoring'}`;
  } else if (isMatchPaused) {
    lockedReason = `Match Paused (${cleanStatusNote || 'Rain Delay'}) — Click "Resume Match" when play restarts`;
  } else if (isInnings1Complete) {
    lockedReason = `1st Innings Completed! Target is ${(scorecard?.runs ?? 0) + 1} runs. Click "Start 2nd Innings" below to switch teams.`;
  }

  // Swap striker & non-striker manually in 1 tap
  const handleSwapStrike = () => {
    const snap = liveStateRef.current;
    if (!snap.scorecard || !snap.match || isMatchCompleted) return;
    const sc = snap.scorecard;
    const swappedCard: ScorecardSummary = {
      ...sc,
      striker_id: sc.non_striker_id,
      striker_runs: sc.non_striker_runs,
      striker_balls: sc.non_striker_balls,
      non_striker_id: sc.striker_id,
      non_striker_runs: sc.striker_runs,
      non_striker_balls: sc.striker_balls,
    };
    liveStateRef.current = { ...snap, scorecard: swappedCard };
    setScorecard(swappedCard);
    syncQueueRef.current = syncQueueRef.current.then(async () => {
      await supabase.from('scorecards').upsert(swappedCard);
    });
  };

  const handleConfirmBowler = () => {
    if (!scorecard) return;
    const bowler = availableBowlers.find((player) => player.id === selectedBowlerId);
    if (!bowler) return;

    const updatedScorecard: ScorecardSummary = {
      ...scorecard,
      bowler_id: bowler.id,
      bowler_overs: 0,
      bowler_runs: 0,
      bowler_wickets: 0,
    };
    liveStateRef.current = {
      ...liveStateRef.current,
      scorecard: updatedScorecard,
      currentBowlerId: bowler.id,
    };
    setScorecard(updatedScorecard);
    setCurrentBowlerId(bowler.id);
    setShowBowlerModal(false);
    setStatusFeedback(`${bowler.name} selected to bowl this over.`);
    syncQueueRef.current = syncQueueRef.current.then(async () => {
      const { error } = await supabase.from('scorecards').upsert(updatedScorecard);
      if (error) {
        console.error('Error saving selected bowler:', error);
        setStatusFeedback(`Could not save bowler selection: ${error.message}`);
      }
    });
  };

  // Record a ball with 0ms instant UI update + ordered background Supabase sync queue
  const handleScoreBall = (payload: {
    batterRuns: number;
    extraRuns: number;
    extraType: 'wide' | 'no_ball' | 'bye' | 'leg_bye' | null;
    isWicket: boolean;
    wicketType?: string;
    dismissedEnd?: 'striker' | 'non_striker';
  }) => {
    const snap = liveStateRef.current;
    const activeCard = snap.scorecard;
    const activeMatch = snap.match;
    if (!activeCard || !activeMatch) return;
    const activeBowlerId = snap.currentBowlerId;

    const bpo = getMatchBallsPerOver(activeMatch);
    const totalOvs = activeMatch.total_overs || 20;
    const maxB = totalOvs * bpo;
    const maxW = getMatchMaxWickets(activeMatch);
    const currBalls = oversToBalls(activeCard.overs, bpo);
    const currentOverIndex = Math.floor(currBalls / bpo);
    const ballInOver = (currBalls % bpo) + 1;

    if (
      activeMatch.status === 'completed' ||
      activeMatch.status === 'suspended' ||
      activeMatch.status === 'abandoned' ||
      activeMatch.status === 'paused' ||
      (activeCard.current_innings === 1 && (currBalls >= maxB || activeCard.wickets >= maxW))
    ) {
      return;
    }

    if (!activeBowlerId) {
      setShowBowlerModal(true);
      setStatusFeedback('Select a bowler before recording the next delivery.');
      return;
    }

    setStatusFeedback(null);

    // Push snapshot for 0ms exact Undo
    undoStackRef.current.push({
      scorecard: activeCard,
      recentBalls: snap.recentBalls,
      dismissedIds: snap.dismissedIds,
      currentInningsDeliveries: snap.currentInningsDeliveries,
      currentBowlerId: activeBowlerId,
    });

    const runsAdded = payload.batterRuns + payload.extraRuns;
    const isLegalBall = payload.extraType !== 'wide' && payload.extraType !== 'no_ball';

    const newTotalBalls = isLegalBall ? currBalls + 1 : currBalls;
    const newOvers = ballsToOvers(newTotalBalls, bpo);
    const newRuns = activeCard.runs + runsAdded;
    const newWickets = activeCard.wickets + (payload.isWicket ? 1 : 0);
    const overEnded = isLegalBall && newTotalBalls % bpo === 0;
    const legalBallsInOver =
      snap.currentInningsDeliveries.filter(
        (delivery) =>
          delivery.over_number === currentOverIndex &&
          delivery.extra_type !== 'wide' &&
          delivery.extra_type !== 'no_ball'
      ).length + (isLegalBall ? 1 : 0);
    const bowlerRunsAdded = getBowlerRunsConceded({
      over_number: currentOverIndex,
      ball_number: ballInOver,
      bowler_id: activeBowlerId,
      batter_runs: payload.batterRuns,
      extra_runs: payload.extraRuns,
      extra_type: payload.extraType,
      is_wicket: payload.isWicket,
      wicket_type: payload.wicketType || null,
    });
    const isBowlerWicket = isBowlerCreditedWicket({
      over_number: currentOverIndex,
      ball_number: ballInOver,
      bowler_id: activeBowlerId,
      batter_runs: payload.batterRuns,
      extra_runs: payload.extraRuns,
      extra_type: payload.extraType,
      is_wicket: payload.isWicket,
      wicket_type: payload.wicketType || null,
    });
    const sameBowlerOver = activeCard.bowler_id === activeBowlerId;
    const nextBowlerRuns =
      (sameBowlerOver ? activeCard.bowler_runs || 0 : 0) + bowlerRunsAdded;
    const nextBowlerWickets =
      (sameBowlerOver ? activeCard.bowler_wickets || 0 : 0) +
      (isBowlerWicket ? 1 : 0);

    let ballTag = runsAdded.toString();
    if (payload.isWicket) ballTag = 'W';
    else if (payload.extraType === 'wide') ballTag = `${runsAdded}wd`;
    else if (payload.extraType === 'no_ball') ballTag = `${runsAdded}nb`;
    else if (payload.extraType === 'bye') ballTag = `${runsAdded}b`;
    else if (payload.extraType === 'leg_bye') ballTag = `${runsAdded}lb`;

    const updatedRecent = [...snap.recentBalls, ballTag];
    let newTarget = activeCard.target_runs ?? null;

    const reachedEndOfInnings = newTotalBalls >= maxB || newWickets >= maxW;
    if (activeCard.current_innings === 1 && reachedEndOfInnings) {
      newTarget = newRuns + 1;
      setEditTarget(String(newTarget));
    }

    // Resolve current 2 batters & next batter in batting order
    const batList = activeCard.batting_team_id === teamA?.id ? teamAPlayers : teamBPlayers;
    const unoutNow = batList.filter((p) => !snap.dismissedIds.includes(p.id));
    let nextStrikerId = activeCard.striker_id || unoutNow[0]?.id || '';
    let nextNonStrikerId =
      activeCard.non_striker_id ||
      unoutNow.find((p) => p.id !== nextStrikerId)?.id ||
      '';
    let nextStrikerRuns = activeCard.striker_runs + payload.batterRuns;
    let nextStrikerBalls = activeCard.striker_balls + (isLegalBall ? 1 : 0);
    let nextNonStrikerRuns = activeCard.non_striker_runs ?? 0;
    let nextNonStrikerBalls = activeCard.non_striker_balls ?? 0;

    const deliveryBatterId = nextStrikerId;
    const deliveryNonStrikerId = nextNonStrikerId;
    let dismissedPlayerId: string | null = null;
    let updatedDismissed = snap.dismissedIds;

    if (payload.isWicket) {
      const nonStrikerOut = payload.dismissedEnd === 'non_striker' && Boolean(nextNonStrikerId);
      dismissedPlayerId = (nonStrikerOut ? nextNonStrikerId : nextStrikerId) || null;
      if (dismissedPlayerId && !updatedDismissed.includes(dismissedPlayerId)) {
        updatedDismissed = [...updatedDismissed, dismissedPlayerId];
      }

      const survivorId = nonStrikerOut ? nextStrikerId : nextNonStrikerId;
      const incoming = batList.find(
        (p) => p.id !== survivorId && !updatedDismissed.includes(p.id)
      );

      if (nonStrikerOut) {
        nextNonStrikerId = incoming?.id || '';
        nextNonStrikerRuns = 0;
        nextNonStrikerBalls = 0;
      } else {
        nextStrikerId = incoming?.id || '';
        nextStrikerRuns = 0;
        nextStrikerBalls = 0;
      }

      if (overEnded) {
        [nextStrikerId, nextNonStrikerId] = [nextNonStrikerId, nextStrikerId];
        [nextStrikerRuns, nextNonStrikerRuns] = [nextNonStrikerRuns, nextStrikerRuns];
        [nextStrikerBalls, nextNonStrikerBalls] = [nextNonStrikerBalls, nextStrikerBalls];
      }
    } else {
      const crossingRuns =
        payload.extraType === 'bye' || payload.extraType === 'leg_bye'
          ? runsAdded
          : payload.batterRuns;
      const runsOdd = crossingRuns % 2 === 1;
      if (runsOdd !== overEnded) {
        [nextStrikerId, nextNonStrikerId] = [nextNonStrikerId, nextStrikerId];
        [nextStrikerRuns, nextNonStrikerRuns] = [nextNonStrikerRuns, nextStrikerRuns];
        [nextStrikerBalls, nextNonStrikerBalls] = [nextStrikerBalls, nextStrikerBalls];
      }
    }

    const updatedScorecard: ScorecardSummary = {
      ...activeCard,
      runs: newRuns,
      wickets: newWickets,
      overs: newOvers,
      target_runs: newTarget,
      striker_id: nextStrikerId,
      striker_runs: nextStrikerRuns,
      striker_balls: nextStrikerBalls,
      non_striker_id: nextNonStrikerId,
      non_striker_runs: nextNonStrikerRuns,
      non_striker_balls: nextNonStrikerBalls,
      recent_balls: updatedRecent.join(','),
      bowler_id: overEnded ? null : activeBowlerId,
      bowler_overs: overEnded ? 0 : ballsToOvers(legalBallsInOver, bpo),
      bowler_runs: overEnded ? 0 : nextBowlerRuns,
      bowler_wickets: overEnded ? 0 : nextBowlerWickets,
    };

    const scoredDelivery: BowlingDelivery = {
      id: `local-${Date.now()}-${ballInOver}`,
      over_number: currentOverIndex,
      ball_number: ballInOver,
      bowler_id: activeBowlerId,
      batter_runs: payload.batterRuns,
      extra_runs: payload.extraRuns,
      extra_type: payload.extraType,
      is_wicket: payload.isWicket,
      wicket_type: payload.wicketType || null,
    };
    const updatedInningsDeliveries = [...snap.currentInningsDeliveries, scoredDelivery];

    // Apply optimistic UI update immediately (0ms delay)
    liveStateRef.current = {
      match: activeMatch,
      scorecard: updatedScorecard,
      recentBalls: updatedRecent,
      dismissedIds: updatedDismissed,
      currentInningsDeliveries: updatedInningsDeliveries,
      currentBowlerId: overEnded ? '' : activeBowlerId,
    };
    setDismissedIds(updatedDismissed);
    setRecentBalls(updatedRecent);
    setCurrentInningsDeliveries(updatedInningsDeliveries);
    setScorecard(updatedScorecard);
    if (overEnded) {
      setCurrentBowlerId('');
      setSelectedBowlerId('');
      setShowBowlerModal(false);
    }

    // Check 2nd innings match completion synchronously to lock UI immediately
    let matchFinished = false;
    let winnerTeamId: string | null = null;
    let winMargin = '';

    if (activeCard.current_innings === 2 && activeCard.target_runs) {
      const target = activeCard.target_runs;
      if (newRuns >= target) {
        matchFinished = true;
        winnerTeamId = activeCard.batting_team_id;
        const wicketsRemaining = Math.max(1, maxW - newWickets);
        winMargin = `${battingTeam?.name || 'Batting Team'} won by ${wicketsRemaining} wicket${
          wicketsRemaining === 1 ? '' : 's'
        }`;
      } else if (reachedEndOfInnings) {
        matchFinished = true;
        if (newRuns === target - 1) {
          winnerTeamId = null;
          winMargin = 'Match Tied';
        } else {
          winnerTeamId = activeCard.bowling_team_id;
          const runDiff = target - 1 - newRuns;
          winMargin = `${bowlingTeam?.name || 'Bowling Team'} won by ${runDiff} run${
            runDiff === 1 ? '' : 's'
          }`;
        }
      }
    }

    if (activeCard.current_innings === 1 && reachedEndOfInnings) {
      setFirstInningsSummary({
        teamName: battingTeam?.name || 'Team 1',
        runs: newRuns,
        wickets: newWickets,
        overs: newOvers,
      });
      setStatusFeedback(
        `1st Innings ended (${newWickets >= maxW ? 'All Out' : 'Overs Completed'}). Target set to ${newTarget} runs!`
      );
    } else if (matchFinished) {
      liveStateRef.current = {
        ...liveStateRef.current,
        match: {
          ...activeMatch,
          status: 'completed',
          winner_team_id: winnerTeamId || undefined,
          win_margin: winMargin,
        },
      };
      setMatch((prev) =>
        prev
          ? {
              ...prev,
              status: 'completed',
              winner_team_id: winnerTeamId || undefined,
              win_margin: winMargin,
            }
          : null
      );
      setStatusFeedback(`Match Finished! ${winMargin}`);
    }

    if (overEnded && !reachedEndOfInnings && !matchFinished) {
      setSelectedBowlerId('');
      setShowBowlerModal(true);
    } else if (reachedEndOfInnings || matchFinished) {
      setShowBowlerModal(false);
    }

    setPendingSyncCount((c) => c + 1);
    syncQueueRef.current = syncQueueRef.current
      .then(async () => {
        try {
          await Promise.all([
            supabase.from('deliveries').insert([
              {
                match_id: matchId,
                over_number: currentOverIndex,
                ball_number: ballInOver,
                bowler_id: activeBowlerId,
                batter_id: deliveryBatterId || null,
                non_striker_id: deliveryNonStrikerId || null,
                batter_runs: payload.batterRuns,
                extra_runs: payload.extraRuns,
                extra_type: payload.extraType,
                is_wicket: payload.isWicket,
                wicket_type: payload.wicketType || null,
                dismissed_player_id: dismissedPlayerId,
              },
            ]),
            supabase.from('scorecards').upsert(updatedScorecard),
          ]);

          if (activeCard.current_innings === 1 && reachedEndOfInnings) {
            await supabase.from('innings').delete().eq('match_id', matchId).eq('innings_number', 1);
            await Promise.all([
              supabase.from('innings').insert([
                {
                  match_id: matchId,
                  innings_number: 1,
                  batting_team_id: activeCard.batting_team_id,
                  bowling_team_id: activeCard.bowling_team_id,
                  total_runs: newRuns,
                  total_wickets: newWickets,
                  total_overs_bowled: newOvers,
                  is_completed: true,
                },
              ]),
              updateMatchRecord({
                status: 'live',
                status_note: `Innings Break — Target ${newTarget} runs`,
              }),
            ]);
          } else if (matchFinished) {
            await supabase.from('innings').delete().eq('match_id', matchId).eq('innings_number', 2);
            await Promise.all([
              supabase.from('innings').insert([
                {
                  match_id: matchId,
                  innings_number: 2,
                  batting_team_id: activeCard.batting_team_id,
                  bowling_team_id: activeCard.bowling_team_id,
                  total_runs: newRuns,
                  total_wickets: newWickets,
                  total_overs_bowled: newOvers,
                  is_completed: true,
                },
              ]),
              updateMatchRecord({
                status: 'completed',
                winner_team_id: winnerTeamId,
                win_margin: winMargin,
                status_note: null,
              }),
            ]);

            if (winnerTeamId && activeMatch) {
              try {
                const { data: futureMatches } = await supabase
                  .from('matches')
                  .select('*')
                  .eq('status', 'upcoming');

                if (futureMatches) {
                  const mNum = activeMatch.match_number;
                  const matchRef = `(match ${mNum})`.toLowerCase();
                  const qfRef = `quarter-final ${mNum}`.toLowerCase();
                  const sfRef = `semi-final ${mNum}`.toLowerCase();

                  for (const fm of futureMatches) {
                    if (fm.team_a_id && fm.team_b_id) continue;
                    const note = (fm.status_note || '').toLowerCase();

                    const updates: any = {};
                    if (!fm.team_a_id) {
                      const slotA = (note.split('[')[1]?.split(']')[0]?.split(' vs ')[0] || '').toLowerCase();
                      if (slotA.includes(matchRef) || slotA.includes(qfRef) || slotA.includes(sfRef)) {
                        updates.team_a_id = winnerTeamId;
                      }
                    }
                    if (!fm.team_b_id) {
                      const slotB = (note.split('[')[1]?.split(']')[0]?.split(' vs ')[1] || '').toLowerCase();
                      if (slotB.includes(matchRef) || slotB.includes(qfRef) || slotB.includes(sfRef)) {
                        updates.team_b_id = winnerTeamId;
                      }
                    }

                    if (Object.keys(updates).length > 0) {
                      await supabase.from('matches').update(updates).eq('id', fm.id);
                    }
                  }
                }
              } catch (advErr) {
                console.warn('Scorer playoff auto-advance notice:', advErr);
              }
            }
          } else if (activeMatch.status !== 'live') {
            await updateMatchRecord({ status: 'live', status_note: null });
          }
        } catch (err) {
          console.error('Error saving score:', err);
        } finally {
          setPendingSyncCount((c) => Math.max(0, c - 1));
        }
      });
  };

  // Switch from 1st Innings to 2nd Innings
  const handleStartSecondInnings = async () => {
    if (!scorecard || !match) return;
    setSubmitting(true);
    try {
      await syncQueueRef.current;
      let target = scorecard.target_runs || scorecard.runs + 1;

      if (dlsState?.enabled) {
        const dlsCalc = calculateDlsRevisedTarget({
          team1Runs: scorecard.runs,
          currentInnings: 1,
          currentOvers: scorecard.overs,
          currentWickets: scorecard.wickets,
          previousTotalOvers: totalOvers,
          newTotalOvers: totalOvers,
          originalOvers: dlsState.originalOvers || totalOvers,
          ballsPerOver,
          maxWickets,
          inn1Resources: dlsState.inn1Resources,
          inn2Resources: dlsState.inn2Resources,
        });
        target = dlsCalc.revisedTarget;
      }

      // Ensure 1st innings summary is saved
      setFirstInningsSummary({
        teamName: battingTeam?.name || 'Team 1',
        runs: scorecard.runs,
        wickets: scorecard.wickets,
        overs: scorecard.overs,
      });

      await supabase.from('innings').delete().eq('match_id', matchId).eq('innings_number', 1);
      await supabase.from('innings').insert([
        {
          match_id: matchId,
          innings_number: 1,
          batting_team_id: scorecard.batting_team_id,
          bowling_team_id: scorecard.bowling_team_id,
          total_runs: scorecard.runs,
          total_wickets: scorecard.wickets,
          total_overs_bowled: scorecard.overs,
          is_completed: true,
        },
      ]);

      // Swap teams & reset for 2nd Innings with 2nd batting team's #1 & #2 openers
      const inn2Players =
        scorecard.bowling_team_id === teamA?.id ? teamAPlayers : teamBPlayers;

      const secondInningsCard: ScorecardSummary = {
        ...scorecard,
        current_innings: 2,
        batting_team_id: scorecard.bowling_team_id,
        bowling_team_id: scorecard.batting_team_id,
        runs: 0,
        wickets: 0,
        overs: 0.0,
        target_runs: target,
        striker_id: inn2Players[0]?.id,
        striker_runs: 0,
        striker_balls: 0,
        non_striker_id: inn2Players[1]?.id,
        non_striker_runs: 0,
        non_striker_balls: 0,
        bowler_id: null,
        bowler_overs: 0.0,
        bowler_maidens: 0,
        bowler_runs: 0,
        bowler_wickets: 0,
        recent_balls: '',
      };

      undoStackRef.current = [];
      setDismissedIds([]);
      setCurrentInningsDeliveries([]);
      setCurrentBowlerId('');
      setSelectedBowlerId('');
      liveStateRef.current = {
        ...liveStateRef.current,
        scorecard: secondInningsCard,
        recentBalls: [],
        dismissedIds: [],
        currentInningsDeliveries: [],
        currentBowlerId: '',
      };
      setScorecard(secondInningsCard);
      setRecentBalls([]);
      setShowBowlerModal(true);
      setEditTarget(String(target));

      await supabase.from('scorecards').upsert(secondInningsCard);
      await updateMatchRecord({
        current_innings: 2,
        status: 'live',
        status_note: null,
      });
      setStatusFeedback(
        `2nd Innings started! ${bowlingTeam?.name || 'Team 2'} needs ${target} runs in ${totalOvers} overs.`
      );
    } catch (err) {
      console.error('Error starting 2nd innings:', err);
    } finally {
      setSubmitting(false);
    }
  };

  // Undo last ball with 0ms instant UI update + queued background sync
  const handleUndo = () => {
    const snap = liveStateRef.current;
    if (!snap.recentBalls.length || !snap.scorecard || !snap.match) return;
    setStatusFeedback(null);

    const activeCard = snap.scorecard;
    const activeMatch = snap.match;
    const bpo = getMatchBallsPerOver(activeMatch);
    const popped = undoStackRef.current.pop();

    let newRecent: string[];
    let updatedDismissed: string[];
    let updatedScorecard: ScorecardSummary;

    if (popped) {
      newRecent = popped.recentBalls;
      updatedDismissed = popped.dismissedIds;
      updatedScorecard = popped.scorecard;
    } else {
      const lastTag = snap.recentBalls[snap.recentBalls.length - 1];
      newRecent = snap.recentBalls.slice(0, -1);
      const isWicketTag = lastTag === 'W';
      const wasLegal = !lastTag.includes('wd') && !lastTag.includes('nb');
      const totalSub = isWicketTag ? 0 : parseInt(lastTag, 10) || 0;
      const subWicket = isWicketTag ? 1 : 0;

      const prevBalls = oversToBalls(activeCard.overs, bpo);
      const restoredBalls = wasLegal ? Math.max(0, prevBalls - 1) : prevBalls;
      const restoredOvers = ballsToOvers(restoredBalls, bpo);

      updatedDismissed = isWicketTag ? snap.dismissedIds.slice(0, -1) : snap.dismissedIds;
      updatedScorecard = {
        ...activeCard,
        runs: Math.max(0, activeCard.runs - totalSub),
        wickets: Math.max(0, activeCard.wickets - subWicket),
        overs: restoredOvers,
        target_runs: activeCard.current_innings === 1 ? null : activeCard.target_runs,
        recent_balls: newRecent.join(','),
      };
    }

    const updatedInningsDeliveries = popped
      ? popped.currentInningsDeliveries
      : snap.currentInningsDeliveries.slice(0, -1);
    const restoredBalls = oversToBalls(updatedScorecard.overs, bpo);
    const restoredOverIndex = Math.floor(restoredBalls / bpo);
    const restoredBowlerId = popped
      ? popped.currentBowlerId
      : activeCard.bowler_id ||
        [...updatedInningsDeliveries]
          .reverse()
          .find((delivery) => delivery.over_number === restoredOverIndex)?.bowler_id ||
        '';
    const restoredOverDeliveries = updatedInningsDeliveries.filter(
      (delivery) =>
        delivery.over_number === restoredOverIndex &&
        delivery.bowler_id === restoredBowlerId
    );
    updatedScorecard = {
      ...updatedScorecard,
      bowler_id: restoredBowlerId || null,
      bowler_overs: ballsToOvers(
        restoredOverDeliveries.filter(
          (delivery) => delivery.extra_type !== 'wide' && delivery.extra_type !== 'no_ball'
        ).length,
        bpo
      ),
      bowler_runs: restoredOverDeliveries.reduce(
        (sum, delivery) => sum + getBowlerRunsConceded(delivery),
        0
      ),
      bowler_wickets: restoredOverDeliveries.filter(isBowlerCreditedWicket).length,
    };

    const wasCompleted = activeMatch.status === 'completed';
    const inningsHasEnded =
      (updatedScorecard.current_innings === 1 &&
        (restoredBalls >= (activeMatch.total_overs || 20) * bpo ||
          updatedScorecard.wickets >= getMatchMaxWickets(activeMatch))) ||
      (updatedScorecard.current_innings === 2 && wasCompleted && restoredBalls >= (activeMatch.total_overs || 20) * bpo);
    const shouldSelectBowler =
      !restoredBowlerId &&
      !inningsHasEnded &&
      activeMatch.status !== 'suspended' &&
      activeMatch.status !== 'abandoned';

    liveStateRef.current = {
      match: wasCompleted
        ? { ...activeMatch, status: 'live', winner_team_id: undefined, win_margin: undefined }
        : activeMatch,
      scorecard: updatedScorecard,
      recentBalls: newRecent,
      dismissedIds: updatedDismissed,
      currentInningsDeliveries: updatedInningsDeliveries,
      currentBowlerId: restoredBowlerId,
    };

    setDismissedIds(updatedDismissed);
    setRecentBalls(newRecent);
    setCurrentInningsDeliveries(updatedInningsDeliveries);
    setCurrentBowlerId(restoredBowlerId);
    setSelectedBowlerId(restoredBowlerId);
    setShowBowlerModal(shouldSelectBowler);
    setScorecard(updatedScorecard);
    if (wasCompleted) {
      setMatch((prev) =>
        prev
          ? { ...prev, status: 'live', winner_team_id: undefined, win_margin: undefined }
          : null
      );
    }

    setPendingSyncCount((c) => c + 1);
    syncQueueRef.current = syncQueueRef.current
      .then(async () => {
        try {
          const { data: lastDelivery } = await supabase
            .from('deliveries')
            .select('id')
            .eq('match_id', matchId)
            .order('created_at', { ascending: false })
            .limit(1)
            .maybeSingle();

          await Promise.all([
            lastDelivery ? supabase.from('deliveries').delete().eq('id', lastDelivery.id) : Promise.resolve(),
            supabase.from('scorecards').upsert(updatedScorecard),
            wasCompleted
              ? updateMatchRecord({
                  status: 'live',
                  winner_team_id: null,
                  win_margin: null,
                  status_note: null,
                })
              : Promise.resolve(),
          ]);
        } catch (err) {
          console.error('Error undoing ball:', err);
        } finally {
          setPendingSyncCount((c) => Math.max(0, c - 1));
        }
      });
  };

  // Confirm Toss & Start Match
  const handleConfirmTossAndStart = async () => {
    if (!tossWinnerId || !tossDecision) {
      alert('Please select who won the toss and whether they elected to Bat or Bowl.');
      return;
    }
    const firstBatting = getBattingFirstTeam();
    const firstBowling = getBowlingFirstTeam();
    if (!firstBatting || !firstBowling) return;

    setSubmitting(true);
    try {
      await updateMatchRecord({
        status: 'live',
        toss_won_by: tossWinnerId,
        elected_to: tossDecision,
        current_innings: 1,
        status_note: null,
      });

      const firstBatPlayers = firstBatting.id === teamA?.id ? teamAPlayers : teamBPlayers;
      const initialScore: ScorecardSummary = {
        match_id: matchId,
        current_innings: 1,
        batting_team_id: firstBatting.id,
        bowling_team_id: firstBowling.id,
        runs: 0,
        wickets: 0,
        overs: 0.0,
        target_runs: null,
        striker_id: firstBatPlayers[0]?.id,
        striker_runs: 0,
        striker_balls: 0,
        non_striker_id: firstBatPlayers[1]?.id,
        non_striker_runs: 0,
        non_striker_balls: 0,
        bowler_id: null,
        bowler_overs: 0.0,
        bowler_maidens: 0,
        bowler_runs: 0,
        bowler_wickets: 0,
        recent_balls: '',
      };

      undoStackRef.current = [];
      setDismissedIds([]);
      setCurrentInningsDeliveries([]);
      setCurrentBowlerId('');
      setSelectedBowlerId('');
      liveStateRef.current = {
        ...liveStateRef.current,
        scorecard: initialScore,
        recentBalls: [],
        dismissedIds: [],
        currentInningsDeliveries: [],
        currentBowlerId: '',
      };
      await supabase.from('scorecards').upsert(initialScore);

      setScorecard(initialScore);
      setShowBowlerModal(true);

      setStatusFeedback(
        `Match is now LIVE! ${getTossWinnerTeam()?.name} won toss and elected to ${tossDecision}.`
      );
    } catch (err) {
      console.error('Error starting match with toss:', err);
      alert('Failed to start match. Please try again.');
    } finally {
      setSubmitting(false);
    }
  };

  // Pause match (Rain Delay / Break) - auto-activates DLS Par System when Rain Delay is chosen
  const handleConfirmPause = async () => {
    setSubmitting(true);
    const reason = pauseReason.trim() || 'Rain Delay';
    const currentDls = getMatchDlsState(match);
    const nextDls: DlsState | null = applyDlsOnPause
      ? currentDls?.enabled
        ? currentDls
        : {
            enabled: true,
            originalOvers: totalOvers,
            inn1Resources: 100,
            inn2Resources: 100,
          }
      : currentDls;

    const encodedNote = encodeMatchRules(reason, {
      ballsPerOver,
      maxWickets,
      dls: nextDls,
    });

    await updateMatchRecord({ status: 'paused', status_note: encodedNote });
    setShowPauseModal(false);
    setStatusFeedback(
      applyDlsOnPause
        ? `Match paused (${reason}) — DLS Par System activated!`
        : `Match paused: ${reason}`
    );
    setSubmitting(false);
  };

  // Resume match (preserving DLS state if active)
  const handleResumeMatch = async () => {
    setSubmitting(true);
    await updateMatchRecord({ status: 'live', status_note: null });
    setStatusFeedback('Match resumed! Scoring unlocked.');
    setSubmitting(false);
  };

  // Apply DLS Reduced Overs & Revised Target, then resume play
  const handleApplyDlsAndResume = async () => {
    if (!match) return;
    setSubmitting(true);
    const minOversAllowed = Math.max(1, Math.ceil(currentBallsBowled / ballsPerOver) || 1);
    const safeNewOvers = Math.max(minOversAllowed, Math.min(50, dlsNewOvers));
    const currentInningsNum: 1 | 2 = scorecard?.current_innings === 2 ? 2 : 1;
    const origOvers = dlsState?.originalOvers || totalOvers;
    const team1Score =
      currentInningsNum === 2 && firstInningsSummary
        ? firstInningsSummary.runs
        : scorecard?.runs ?? 0;

    const calc = calculateDlsRevisedTarget({
      team1Runs: team1Score,
      currentInnings: currentInningsNum,
      currentOvers: scorecard?.overs ?? 0,
      currentWickets: scorecard?.wickets ?? 0,
      previousTotalOvers: totalOvers,
      newTotalOvers: safeNewOvers,
      originalOvers: origOvers,
      ballsPerOver,
      maxWickets,
      inn1Resources: dlsState?.inn1Resources || 100,
      inn2Resources: dlsState?.inn2Resources || 100,
    });

    const nextDls: DlsState = {
      enabled: true,
      originalOvers: origOvers,
      inn1Resources: calc.newInn1Resources,
      inn2Resources: calc.newInn2Resources,
    };

    const nextNote = encodeMatchRules(null, {
      ballsPerOver,
      maxWickets,
      dls: nextDls,
    });

    await updateMatchRecord({
      status: 'live',
      total_overs: safeNewOvers,
      status_note: nextNote,
    });

    if (scorecard && currentInningsNum === 2) {
      const updatedCard: ScorecardSummary = {
        ...scorecard,
        target_runs: calc.revisedTarget,
      };
      setScorecard(updatedCard);
      setEditTarget(String(calc.revisedTarget));
      await supabase.from('scorecards').upsert(updatedCard);
    }

    setEditOvers(safeNewOvers);
    setShowDlsModal(false);
    setStatusFeedback(
      currentInningsNum === 2
        ? `DLS Applied: Match reduced to ${safeNewOvers} overs • Revised Target: ${calc.revisedTarget} runs!`
        : `DLS Applied: 1st Innings reduced to ${safeNewOvers} overs.`
    );
    setSubmitting(false);
  };

  // Finalize match result immediately via DLS Par Score if rain stops play permanently
  const handleFinalizeDlsResult = async () => {
    if (!match || !scorecard || scorecard.current_innings !== 2 || !liveDlsPar) return;
    setSubmitting(true);
    try {
      const currentRuns = scorecard.runs ?? 0;
      const par = liveDlsPar.parScore;
      let winnerTeamId: string | null = null;
      let winMargin = '';

      if (currentRuns > par) {
        const diff = currentRuns - par;
        winnerTeamId = scorecard.batting_team_id;
        winMargin = `${battingTeam?.name || 'Batting Team'} won by ${diff} run${
          diff === 1 ? '' : 's'
        } (DLS method)`;
      } else if (currentRuns < par) {
        const diff = par - currentRuns;
        winnerTeamId = scorecard.bowling_team_id;
        winMargin = `${bowlingTeam?.name || 'Bowling Team'} won by ${diff} run${
          diff === 1 ? '' : 's'
        } (DLS method)`;
      } else {
        winnerTeamId = null;
        winMargin = 'Match Tied (DLS method)';
      }

      await supabase.from('innings').delete().eq('match_id', matchId).eq('innings_number', 2);
      await supabase.from('innings').insert([
        {
          match_id: matchId,
          innings_number: 2,
          batting_team_id: scorecard.batting_team_id,
          bowling_team_id: scorecard.bowling_team_id,
          total_runs: scorecard.runs,
          total_wickets: scorecard.wickets,
          total_overs_bowled: scorecard.overs,
          is_completed: true,
        },
      ]);

      await updateMatchRecord({
        status: 'completed',
        winner_team_id: winnerTeamId,
        win_margin: winMargin,
        status_note: null,
      });
      setStatusFeedback(`Match Finalized via DLS! ${winMargin}`);
    } catch (err) {
      console.error('Error finalizing DLS result:', err);
    } finally {
      setSubmitting(false);
    }
  };

  // Suspend / Abandon match
  const handleConfirmSuspend = async () => {
    setSubmitting(true);
    const reason = suspendReason.trim() || 'Match Suspended due to Rain';
    await updateMatchRecord({
      status: 'suspended',
      status_note: reason,
      win_margin: reason,
    });
    setShowSuspendModal(false);
    setStatusFeedback(`Match suspended: ${reason}`);
    setSubmitting(false);
  };

  // Save updated overs / balls per over / max wickets / DLS target
  const handleSaveSettings = async () => {
    if (!match) return;
    setSubmitting(true);
    const safeOvers = Math.max(1, editOvers);
    const safeBpo = [4, 5, 6, 8].includes(editBallsPerOver) ? editBallsPerOver : 6;
    const safeWickets = Math.max(1, editMaxWickets);
    const nextStatusNote = encodeMatchRules(match.status_note, {
      ballsPerOver: safeBpo,
      maxWickets: safeWickets,
    });

    await updateMatchRecord({
      total_overs: safeOvers,
      balls_per_over: safeBpo,
      max_wickets: safeWickets,
      status_note: nextStatusNote,
    });

    setMatch((prev) =>
      prev
        ? {
            ...prev,
            total_overs: safeOvers,
            balls_per_over: safeBpo,
            max_wickets: safeWickets,
            status_note: nextStatusNote,
          }
        : null
    );

    if (scorecard) {
      let updatedCard: ScorecardSummary = { ...scorecard };
      let shouldUpsertScorecard = false;

      // Recalculate overs cleanly if balls_per_over changed mid-innings
      if (recentBalls.length > 0 && safeBpo !== ballsPerOver) {
        const legalCount = recentBalls.filter((tag) => !tag.includes('wd') && !tag.includes('nb')).length;
        updatedCard.overs = ballsToOvers(legalCount, safeBpo);
        shouldUpsertScorecard = true;
      }

      if (scorecard.current_innings === 2 && editTarget.trim()) {
        const parsedTarget = parseInt(editTarget, 10);
        if (!isNaN(parsedTarget) && parsedTarget > 0) {
          updatedCard.target_runs = parsedTarget;
          shouldUpsertScorecard = true;
        }
      }

      if (shouldUpsertScorecard) {
        setScorecard(updatedCard);
        await supabase.from('scorecards').upsert(updatedCard);
      }
    }

    setShowSettingsModal(false);
    setStatusFeedback(
      `Updated rules: ${safeOvers} Overs (${safeBpo}b/ov), Max ${safeWickets} Wickets.`
    );
    setSubmitting(false);
  };

  const timelineScrollRef = React.useRef<HTMLDivElement>(null);

  React.useEffect(() => {
    if (timelineScrollRef.current) {
      timelineScrollRef.current.scrollTo({
        left: timelineScrollRef.current.scrollWidth,
        behavior: 'smooth',
      });
    }
  }, [recentBalls.length]);

  // Helper to determine if a ball tag counts as legal (6 legal balls complete an over)
  const isLegalBallTag = (tag: string) => !tag.includes('wd') && !tag.includes('nb');

  // Group recent balls into chronological overs based on cricket rules (legal balls per over)
  const scorerOverGroups = React.useMemo(() => {
    if (!recentBalls || recentBalls.length === 0) return [];

    const groups: { overNumber: number; balls: string[] }[] = [];
    let currentOverNumber = 1;
    let currentOverBalls: string[] = [];
    let legalBallsInOver = 0;

    for (const tag of recentBalls) {
      currentOverBalls.push(tag);
      if (isLegalBallTag(tag)) {
        legalBallsInOver++;
      }
      if (legalBallsInOver === ballsPerOver) {
        groups.push({
          overNumber: currentOverNumber,
          balls: currentOverBalls,
        });
        currentOverNumber++;
        currentOverBalls = [];
        legalBallsInOver = 0;
      }
    }

    if (currentOverBalls.length > 0) {
      groups.push({
        overNumber: currentOverNumber,
        balls: currentOverBalls,
      });
    }

    return groups;
  }, [recentBalls, ballsPerOver]);

  const bowlingCardFigures = React.useMemo(() => {
    const figures = new Map<string, { runs: number; wickets: number; legalBalls: number }>();
    for (const delivery of currentInningsDeliveries) {
      if (!delivery.bowler_id) continue;
      const current = figures.get(delivery.bowler_id) || {
        runs: 0,
        wickets: 0,
        legalBalls: 0,
      };
      figures.set(delivery.bowler_id, {
        runs: current.runs + getBowlerRunsConceded(delivery),
        wickets: current.wickets + (isBowlerCreditedWicket(delivery) ? 1 : 0),
        legalBalls:
          current.legalBalls +
          (delivery.extra_type === 'wide' || delivery.extra_type === 'no_ball' ? 0 : 1),
      });
    }
    if (currentBowlerId && !figures.has(currentBowlerId)) {
      figures.set(currentBowlerId, { runs: 0, wickets: 0, legalBalls: 0 });
    }
    return Array.from(figures, ([bowlerId, stats]) => ({
      bowlerId,
      ...stats,
      name: currentBowlingPlayers.find((player) => player.id === bowlerId)?.name || 'Bowler',
    }));
  }, [currentBowlerId, currentBowlingPlayers, currentInningsDeliveries]);

  if (loading) {
    return <div className="text-center py-20 text-slate-500">Loading scoring console...</div>;
  }

  const runsNeeded =
    scorecard?.current_innings === 2 && scorecard.target_runs
      ? Math.max(0, scorecard.target_runs - scorecard.runs)
      : null;
  const ballsRemaining = Math.max(0, maxBalls - currentBallsBowled);
  const reqRunRate =
    runsNeeded !== null && ballsRemaining > 0
      ? ((runsNeeded / ballsRemaining) * ballsPerOver).toFixed(2)
      : '0.00';

  return (
    <div className="max-w-4xl mx-auto space-y-6">
      {/* Top Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Link
          href="/matches"
          className="inline-flex items-center gap-2 text-sm font-semibold text-blue-700 hover:text-blue-900"
        >
          <ArrowLeft className="w-4 h-4" />
          Back to Matches
        </Link>

        <div className="flex items-center gap-2">
          {pendingSyncCount > 0 && (
            <span className="text-[11px] px-2.5 py-0.5 rounded-full font-bold bg-amber-50 border border-amber-200 text-amber-700 animate-pulse">
              Syncing...
            </span>
          )}
          <span className="text-xs px-3 py-1 rounded-full font-bold bg-white border border-blue-200 text-blue-900">
            {match?.match_number ? `Match #${match.match_number} • ` : ''}{totalOvers} Overs ({ballsPerOver}b/ov) • Max {maxWickets} Wickets
          </span>
          <span
            className={`text-xs px-3 py-1 rounded-full font-bold uppercase tracking-wider ${
              isMatchCompleted
                ? 'bg-blue-950 text-white'
                : isMatchSuspended
                ? 'bg-slate-700 text-white'
                : isMatchPaused
                ? 'bg-blue-100 text-blue-800 border border-blue-300'
                : 'bg-blue-600 text-white animate-pulse'
            }`}
          >
            {match?.status || 'LIVE'}
          </span>
        </div>
      </div>

      {/* Feedback Toast */}
      {statusFeedback && (
        <div className="p-3.5 rounded-xl bg-blue-50 border border-blue-200 text-blue-900 text-sm font-semibold flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 text-blue-600 flex-shrink-0" />
          {statusFeedback}
        </div>
      )}

      {/* MANDATORY Toss Screen before starting match */}
      {match?.status === 'upcoming' ? (
        <div className="bg-white border-2 border-blue-200 rounded-3xl p-6 sm:p-10 shadow-lg space-y-6">
          <div className="text-center space-y-2 border-b border-blue-100 pb-5">
            <span className="text-xs font-black text-blue-700 bg-blue-50 border border-blue-200 px-3.5 py-1.5 rounded-full uppercase tracking-wider inline-flex items-center gap-1.5 shadow-sm">
              <Coins className="w-3.5 h-3.5 text-blue-600" />
              Pre-Match Toss Setup
            </span>
            <h2 className="text-2xl sm:text-3xl font-black text-blue-950">
              Match #{match.match_number ?? 1} • Who Won the Toss?
            </h2>
            <p className="text-xs sm:text-sm text-slate-500 max-w-lg mx-auto">
              Match cannot be started until the coin toss winner and their batting or bowling decision are selected.
            </p>
          </div>

          <div className="space-y-6 max-w-xl mx-auto">
            {/* Step 1: Select Toss Winner */}
            <div>
              <label className="block text-xs font-extrabold uppercase tracking-wider text-blue-950 mb-2.5">
                Step 1: Who won the toss? *
              </label>
              <div className="grid grid-cols-2 gap-3.5">
                {/* Team A Button */}
                <button
                  type="button"
                  onClick={() => setTossWinnerId(teamA?.id || '')}
                  className={`p-4 rounded-2xl border-2 transition flex flex-col items-center gap-2.5 text-center ${
                    tossWinnerId === teamA?.id
                      ? 'border-blue-600 bg-blue-50 ring-2 ring-blue-300 shadow-md'
                      : 'border-slate-200 bg-white hover:border-blue-300'
                  }`}
                >
                  <TeamLogo
                    name={teamA?.name || 'Team A'}
                    shortName={teamA?.short_name || 'A'}
                    logoUrl={teamA?.logo_url}
                    size={52}
                  />
                  <div>
                    <h4 className="font-extrabold text-blue-950 text-sm sm:text-base">{teamA?.name}</h4>
                    <span className="text-xs text-blue-600 font-mono font-semibold">
                      {teamA?.short_name}
                    </span>
                  </div>
                </button>

                {/* Team B Button */}
                <button
                  type="button"
                  onClick={() => setTossWinnerId(teamB?.id || '')}
                  className={`p-4 rounded-2xl border-2 transition flex flex-col items-center gap-2.5 text-center ${
                    tossWinnerId === teamB?.id
                      ? 'border-blue-600 bg-blue-50 ring-2 ring-blue-300 shadow-md'
                      : 'border-slate-200 bg-white hover:border-blue-300'
                  }`}
                >
                  <TeamLogo
                    name={teamB?.name || 'Team B'}
                    shortName={teamB?.short_name || 'B'}
                    logoUrl={teamB?.logo_url}
                    size={52}
                  />
                  <div>
                    <h4 className="font-extrabold text-blue-950 text-sm sm:text-base">{teamB?.name}</h4>
                    <span className="text-xs text-blue-600 font-mono font-semibold">
                      {teamB?.short_name}
                    </span>
                  </div>
                </button>
              </div>
            </div>

            {/* Step 2: Elected to Bat or Bowl */}
            <div>
              <label className="block text-xs font-extrabold uppercase tracking-wider text-blue-950 mb-2.5">
                Step 2: Elected to (Bat or Bowl)? *
              </label>
              <div className="grid grid-cols-2 gap-3.5">
                <button
                  type="button"
                  onClick={() => setTossDecision('bat')}
                  className={`py-3.5 px-4 rounded-xl border-2 transition flex items-center justify-center gap-2 font-black text-sm ${
                    tossDecision === 'bat'
                      ? 'border-blue-600 bg-blue-600 text-white shadow-md'
                      : 'border-slate-200 bg-white text-blue-950 hover:border-blue-300'
                  }`}
                >
                  🏏 Bat First
                </button>
                <button
                  type="button"
                  onClick={() => setTossDecision('bowl')}
                  className={`py-3.5 px-4 rounded-xl border-2 transition flex items-center justify-center gap-2 font-black text-sm ${
                    tossDecision === 'bowl'
                      ? 'border-blue-600 bg-blue-600 text-white shadow-md'
                      : 'border-slate-200 bg-white text-blue-950 hover:border-blue-300'
                  }`}
                >
                  ⚾ Bowl First
                </button>
              </div>
            </div>

            {/* Dynamic Summary Preview */}
            {tossWinnerId && tossDecision ? (
              <div className="p-4 rounded-2xl bg-blue-50 border border-blue-200 text-center space-y-1.5 shadow-sm">
                <p className="text-sm font-black text-blue-950">
                  🪙 {getTossWinnerTeam()?.name} won the toss and elected to {tossDecision} first.
                </p>
                <p className="text-xs text-blue-700 font-semibold">
                  1st Innings: <strong className="text-blue-950 font-bold">{getBattingFirstTeam()?.name}</strong> will bat • <strong className="text-blue-950 font-bold">{getBowlingFirstTeam()?.name}</strong> will bowl
                </p>
              </div>
            ) : (
              <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 text-center text-xs text-slate-500 font-medium">
                ⚠️ Select both the Toss Winner and Bat/Bowl decision above to enable match start.
              </div>
            )}

            {/* Action Button: Strictly Disabled until both chosen */}
            <div className="pt-2">
              <button
                type="button"
                disabled={!tossWinnerId || !tossDecision || submitting}
                onClick={handleConfirmTossAndStart}
                className="w-full py-4 px-6 bg-blue-600 hover:bg-blue-700 disabled:bg-slate-200 disabled:text-slate-400 disabled:cursor-not-allowed text-white font-black text-base rounded-2xl shadow-md transition flex items-center justify-center gap-2.5"
              >
                <Play className="w-5 h-5 fill-current" />
                {submitting
                  ? 'Starting Match...'
                  : !tossWinnerId || !tossDecision
                  ? 'Select Toss & Decision to Start Match'
                  : 'Confirm Toss & Start Match'}
              </button>
            </div>
          </div>
        </div>
      ) : (
        <>
          {/* Main Live Score Display */}
          <div className="bg-gradient-to-br from-blue-800 via-blue-700 to-blue-600 rounded-3xl p-6 sm:p-8 shadow-lg text-white space-y-5">
            <div className="flex flex-col sm:flex-row items-center justify-between gap-6 pb-5 border-b border-blue-500/40">
              <div className="flex items-center gap-4">
                <TeamLogo
                  name={battingTeam?.name || 'Batting Team'}
                  shortName={battingTeam?.short_name || 'BAT'}
                  logoUrl={battingTeam?.logo_url}
                  size={64}
                  className="border-white"
                />
                <div>
                  <span className="text-xs text-blue-100 font-semibold tracking-wide uppercase">
                    Batting • Innings {scorecard?.current_innings || 1}
                  </span>
                  <h2 className="text-2xl font-extrabold text-white">{battingTeam?.name}</h2>
                  <span className="text-xs text-blue-200">vs {bowlingTeam?.name}</span>
                  {match?.toss_won_by && match?.elected_to && (
                    <div className="inline-flex items-center gap-1.5 bg-blue-900/60 border border-blue-400/40 px-2.5 py-0.5 rounded-full text-[11px] text-blue-100 mt-1.5 font-medium">
                      <span>🪙</span>
                      <span>
                        {(match.toss_won_by === teamA?.id ? teamA?.name : teamB?.name)} won toss & elected to {match.elected_to}
                      </span>
                    </div>
                  )}
                </div>
              </div>

          <div className="text-center sm:text-right">
            <div className="text-5xl font-black text-white tracking-tight">
              {scorecard?.runs ?? 0}
              <span className="text-blue-200">/{scorecard?.wickets ?? 0}</span>
            </div>
            <div className="text-sm font-semibold text-blue-100 mt-1">
              Overs:{' '}
              <span className="text-white font-mono">
                {scorecard?.overs.toFixed(1) ?? '0.0'}
              </span>{' '}
              / {totalOvers}
            </div>
          </div>
        </div>

        {/* 2nd Innings Target Strip */}
        {scorecard?.current_innings === 2 && scorecard.target_runs && (
          <div className="bg-blue-900/50 border border-blue-400/30 rounded-2xl px-4 py-3 flex flex-wrap items-center justify-between gap-2 text-xs sm:text-sm">
            <div>
              <span className="text-blue-200">Target: </span>
              <strong className="text-white font-extrabold">{scorecard.target_runs}</strong>
              {firstInningsSummary && (
                <span className="text-blue-200 ml-2">
                  ({firstInningsSummary.teamName}: {firstInningsSummary.runs}/
                  {firstInningsSummary.wickets} in {firstInningsSummary.overs.toFixed(1)} ov)
                </span>
              )}
            </div>
            {!isMatchCompleted && runsNeeded !== null && (
              <div className="flex flex-wrap items-center gap-2 font-bold text-white">
                <span>
                  Need {runsNeeded} run{runsNeeded === 1 ? '' : 's'} in {ballsRemaining} ball
                  {ballsRemaining === 1 ? '' : 's'} • RRR: {reqRunRate}
                </span>
                {dlsState?.enabled && liveDlsPar && (
                  <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-emerald-500 text-white text-xs font-extrabold shadow-xs">
                    DLS Par: {liveDlsPar.parScore} (
                    {(scorecard?.runs ?? 0) - liveDlsPar.parScore > 0
                      ? `+${(scorecard?.runs ?? 0) - liveDlsPar.parScore} ahead`
                      : (scorecard?.runs ?? 0) - liveDlsPar.parScore < 0
                      ? `${(scorecard?.runs ?? 0) - liveDlsPar.parScore} behind`
                      : 'Level'}
                    )
                  </span>
                )}
              </div>
            )}
          </div>
        )}

        {/* Over Timeline Strip (Over by Over with Divider & Horizontal Scroll) */}
        <div className="pt-3 border-t border-blue-500/30 space-y-2">
          <div className="flex items-center justify-between gap-2 text-xs">
            <span className="text-blue-100 font-extrabold uppercase tracking-wider text-[11px] flex items-center gap-1.5">
              <span>Over Timeline</span>
              <span className="text-[10px] text-blue-300 font-normal lowercase">(swipe &rarr;)</span>
            </span>
            <span className="text-blue-200 text-xs font-semibold">
              <strong className="text-white font-mono">{scorecard?.overs.toFixed(1) ?? '0.0'}</strong> ovs bowled ({recentBalls.length} balls)
            </span>
          </div>

          {scorerOverGroups.length === 0 ? (
            <p className="text-xs text-blue-200 italic py-1">No balls bowled in this innings yet</p>
          ) : (
            <div ref={timelineScrollRef} className="w-full overflow-x-auto pb-2 pt-1 scroll-smooth">
              <div className="flex items-center gap-2.5 sm:gap-3 min-w-max">
                {scorerOverGroups.map((group, gIdx) => (
                  <React.Fragment key={group.overNumber}>
                    {/* Over Box */}
                    <div
                      className={`flex flex-col items-center gap-1 flex-shrink-0 px-2 py-1.5 rounded-xl transition ${
                        gIdx === scorerOverGroups.length - 1 && !isMatchCompleted
                          ? 'bg-blue-900/60 border border-blue-400/40 ring-1 ring-blue-300/30'
                          : 'bg-blue-900/20 border border-blue-500/20'
                      }`}
                    >
                      <div className="flex items-center gap-1.5">
                        <span className="text-[10px] text-blue-200 font-bold uppercase tracking-wider">
                          Ov {group.overNumber}
                        </span>
                        {gIdx === scorerOverGroups.length - 1 && !isMatchCompleted && (
                          <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" title="Active Over" />
                        )}
                      </div>
                      <div className="flex items-center gap-1.5">
                        {group.balls.map((b, idx) => (
                          <span
                            key={idx}
                            className={`w-7 h-7 rounded-full flex items-center justify-center text-xs font-bold font-mono shadow-sm flex-shrink-0 ${
                              b === 'W'
                                ? 'bg-red-600 text-white border border-red-300 shadow-red-500/50'
                                : b.includes('6')
                                ? 'bg-white text-blue-900 border-2 border-white'
                                : b.includes('4')
                                ? 'bg-blue-500 text-white border border-blue-300'
                                : b.includes('wd') || b.includes('nb') || b.includes('b') || b.includes('lb')
                                ? 'bg-amber-500 text-white border border-amber-300 text-[10px]'
                                : 'bg-blue-800/80 text-white border border-blue-400/50'
                            }`}
                          >
                            {b}
                          </span>
                        ))}
                      </div>
                    </div>

                    {/* Over Divider Line | between overs */}
                    {gIdx < scorerOverGroups.length - 1 && (
                      <div className="w-[1.5px] h-8 bg-blue-300/40 my-auto mx-1 flex-shrink-0" />
                    )}
                  </React.Fragment>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* 1st Innings Completed Banner -> Switch to 2nd Innings */}
      {isInnings1Complete && !isMatchCompleted && !isMatchSuspended && (
        <div className="bg-white border-2 border-blue-600 rounded-2xl p-6 shadow-md flex flex-col sm:flex-row items-center justify-between gap-4">
          <div>
            <span className="text-xs font-extrabold uppercase tracking-wider text-blue-600">
              1st Innings Auto-Completed
            </span>
            <h3 className="text-xl font-black text-blue-950 mt-0.5">
              Target for {bowlingTeam?.name}: {(scorecard?.runs ?? 0) + 1} Runs
            </h3>
            <p className="text-sm text-slate-600 mt-1">
              {battingTeam?.name} finished on {scorecard?.runs}/{scorecard?.wickets} in{' '}
              {scorecard?.overs.toFixed(1)} overs. Ready to switch teams for 2nd Innings!
            </p>
          </div>
          <button
            type="button"
            disabled={submitting}
            onClick={handleStartSecondInnings}
            className="inline-flex items-center gap-2 px-5 py-3 bg-blue-600 hover:bg-blue-700 text-white font-bold rounded-xl shadow-md transition whitespace-nowrap disabled:opacity-50"
          >
            <ArrowRightLeft className="w-4 h-4" />
            Start 2nd Innings
          </button>
        </div>
      )}

      {/* Match Result Banner (Auto-Decided Winner) */}
      {isMatchCompleted && (
        <div className="bg-gradient-to-r from-blue-900 to-blue-700 text-white rounded-2xl p-6 shadow-md flex flex-col sm:flex-row items-center justify-between gap-4">
          <div className="flex items-center gap-4">
            <div className="w-12 h-12 rounded-2xl bg-white text-blue-700 flex items-center justify-center flex-shrink-0">
              <Trophy className="w-6 h-6" />
            </div>
            <div>
              <span className="text-xs font-bold uppercase tracking-wider text-blue-200">
                Match Completed
              </span>
              <h3 className="text-xl font-black text-white">
                {match?.win_margin || 'Match Finished'}
              </h3>
            </div>
          </div>
          <Link
            href="/matches"
            className="px-4 py-2 bg-white hover:bg-blue-50 text-blue-700 font-bold text-sm rounded-xl transition"
          >
            Back to Fixtures
          </Link>
        </div>
      )}

      {/* Paused / Rain Delay / Suspended Banner with DLS Par Controls */}
      {(isMatchPaused || isMatchSuspended) && (
        <div className="bg-white border-2 border-blue-300 rounded-2xl p-5 shadow-sm space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="flex items-center gap-3">
              <div className="w-11 h-11 rounded-xl bg-blue-100 text-blue-700 flex items-center justify-center flex-shrink-0">
                {isMatchSuspended ? <Ban className="w-5 h-5" /> : <CloudRain className="w-5 h-5" />}
              </div>
              <div>
                <div className="flex items-center gap-2 flex-wrap">
                  <h4 className="font-extrabold text-blue-950">
                    {isMatchSuspended ? 'Match Suspended' : 'Match Paused'}
                  </h4>
                  {dlsState?.enabled && (
                    <span className="text-[11px] font-extrabold uppercase tracking-wider px-2 py-0.5 rounded-full bg-blue-600 text-white">
                      DLS Active
                    </span>
                  )}
                </div>
                <p className="text-sm text-slate-600">
                  {cleanStatusNote || (isMatchSuspended ? 'Play suspended' : 'Rain Delay')}
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {isMatchPaused && (
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => {
                    const minAllowed = Math.max(1, Math.ceil(currentBallsBowled / ballsPerOver) || 1);
                    setDlsNewOvers(Math.max(minAllowed, totalOvers - 1));
                    setShowDlsModal(true);
                  }}
                  className="inline-flex items-center gap-1.5 px-4 py-2.5 bg-indigo-50 hover:bg-indigo-100 text-indigo-800 border border-indigo-200 font-bold text-xs sm:text-sm rounded-xl transition"
                >
                  <SlidersHorizontal className="w-4 h-4" />
                  Reduce Overs (DLS)
                </button>
              )}

              <button
                type="button"
                disabled={submitting}
                onClick={handleResumeMatch}
                className="inline-flex items-center gap-2 px-5 py-2.5 bg-blue-600 hover:bg-blue-700 text-white font-bold text-xs sm:text-sm rounded-xl shadow-sm transition"
              >
                <Play className="w-4 h-4 fill-white" />
                Resume Match
              </button>
            </div>
          </div>

          {dlsState?.enabled && scorecard?.current_innings === 2 && liveDlsPar && (
            <div className="bg-blue-50/80 border border-blue-200 rounded-xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="space-y-1">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="text-xs font-extrabold uppercase tracking-wider text-blue-900">
                    DLS Par Score:
                  </span>
                  <span className="text-lg font-black text-blue-950 font-mono">
                    {liveDlsPar.parScore}
                  </span>
                  <span
                    className={`text-xs font-extrabold px-2 py-0.5 rounded-full ${
                      (scorecard.runs ?? 0) > liveDlsPar.parScore
                        ? 'bg-emerald-100 text-emerald-800'
                        : (scorecard.runs ?? 0) < liveDlsPar.parScore
                        ? 'bg-amber-100 text-amber-900'
                        : 'bg-slate-200 text-slate-800'
                    }`}
                  >
                    {(scorecard.runs ?? 0) > liveDlsPar.parScore
                      ? `${battingTeam?.name || 'Batting Team'} ahead by ${
                          (scorecard.runs ?? 0) - liveDlsPar.parScore
                        } run(s)`
                      : (scorecard.runs ?? 0) < liveDlsPar.parScore
                      ? `${bowlingTeam?.name || 'Bowling Team'} ahead by ${
                          liveDlsPar.parScore - (scorecard.runs ?? 0)
                        } run(s)`
                      : 'Scores Level (DLS Tie)'}
                  </span>
                </div>
                <p className="text-[11px] text-slate-600">
                  Score: <strong>{scorecard.runs}/{scorecard.wickets}</strong> ({scorecard.overs.toFixed(1)} ov) • Resources used: <strong>{liveDlsPar.resourcesUsed}%</strong>
                </p>
              </div>

              <button
                type="button"
                disabled={submitting}
                onClick={handleFinalizeDlsResult}
                className="inline-flex items-center gap-1.5 px-4 py-2 bg-blue-950 hover:bg-blue-900 text-white font-bold text-xs rounded-xl shadow-xs transition whitespace-nowrap"
              >
                <Trophy className="w-3.5 h-3.5" />
                Declare DLS Winner
              </button>
            </div>
          )}
        </div>
      )}

      {/* Match Control Bar: Pause (Rain Delay), Suspend, Adjust Overs/Wickets, Manual Switch */}
      {!isMatchCompleted && (
        <div className="bg-white border border-blue-100 rounded-2xl p-4 shadow-sm flex flex-wrap items-center justify-between gap-3">
          <span className="text-xs font-bold uppercase tracking-wider text-slate-500">
            Match Controls
          </span>
          <div className="flex flex-wrap items-center gap-2">
            {isMatchPaused || isMatchSuspended ? (
              <button
                type="button"
                disabled={submitting}
                onClick={handleResumeMatch}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold bg-blue-600 hover:bg-blue-700 text-white transition"
              >
                <Play className="w-3.5 h-3.5 fill-white" />
                Resume Play
              </button>
            ) : (
              <button
                type="button"
                disabled={submitting}
                onClick={() => {
                  setPauseReason('Rain Delay');
                  setApplyDlsOnPause(true);
                  setShowPauseModal(true);
                }}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold bg-blue-50 hover:bg-blue-100 text-blue-800 border border-blue-200 transition"
              >
                <CloudRain className="w-3.5 h-3.5 text-blue-600" />
                Rain Delay / Pause
              </button>
            )}

            {!isMatchSuspended && (
              <button
                type="button"
                disabled={submitting}
                onClick={() => setShowSuspendModal(true)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold bg-white hover:bg-blue-50 text-blue-950 border border-blue-200 transition"
              >
                <Ban className="w-3.5 h-3.5 text-blue-700" />
                Suspend Match
              </button>
            )}

            <button
              type="button"
              disabled={submitting}
              onClick={() => {
                setEditOvers(totalOvers);
                setEditBallsPerOver(ballsPerOver);
                setEditMaxWickets(maxWickets);
                setShowSettingsModal(true);
              }}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold bg-white hover:bg-blue-50 text-blue-700 border border-blue-200 transition"
            >
              <SlidersHorizontal className="w-3.5 h-3.5" />
              Overs / Wickets
            </button>

            {scorecard?.current_innings === 1 && !isInnings1Complete && !isMatchSuspended && (
              <button
                type="button"
                disabled={submitting}
                onClick={handleStartSecondInnings}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold bg-white hover:bg-blue-50 text-blue-700 border border-blue-200 transition"
              >
                <ArrowRightLeft className="w-3.5 h-3.5" />
                End 1st Innings
              </button>
            )}
          </div>
        </div>
      )}

      {/* Interactive Scoring Keypad */}
      <ScoringPad
        onScoreBall={handleScoreBall}
        onUndo={handleUndo}
        isSubmitting={submitting}
        lockedReason={lockedReason}
        canUndo={recentBalls.length > 0 && !isMatchPaused && !isMatchSuspended}
      />

      {scorecard && (
        <section className="grid grid-cols-1 sm:grid-cols-2 bg-white border border-blue-100 rounded-2xl overflow-hidden shadow-sm">
          <div className="grid grid-cols-2 gap-3 px-4 py-3 border-b sm:border-b-0 sm:border-r border-blue-100">
            <div className="min-w-0">
              <div className="text-[10px] font-extrabold uppercase tracking-wider text-slate-400">On Strike</div>
              <div className="mt-1 flex items-baseline justify-between gap-2">
                <span className="truncate text-sm font-bold text-slate-800">{activeStriker?.name || 'Batsman'}</span>
                <span className="whitespace-nowrap text-sm font-black font-mono text-blue-950">
                  {scorecard.striker_runs} <span className="text-xs font-semibold text-slate-400">({scorecard.striker_balls})</span>
                </span>
              </div>
            </div>
            <div className="min-w-0">
              <div className="text-[10px] font-extrabold uppercase tracking-wider text-slate-400">Non-Striker</div>
              <div className="mt-1 flex items-baseline justify-between gap-2">
                <span className="truncate text-sm font-bold text-slate-800">{activeNonStriker?.name || 'Batsman'}</span>
                <span className="whitespace-nowrap text-sm font-black font-mono text-blue-950">
                  {scorecard.non_striker_runs} <span className="text-xs font-semibold text-slate-400">({scorecard.non_striker_balls})</span>
                </span>
              </div>
            </div>
          </div>
          <div className="px-4 py-3">
            <div className="text-[10px] font-extrabold uppercase tracking-wider text-slate-400">Bowler</div>
            <div className="mt-1 flex items-center justify-between gap-3">
              <span className="truncate text-sm font-bold text-slate-800">
                {currentBowlingPlayers.find((player) => player.id === (scorecard.bowler_id || currentBowlerId))?.name || 'Bowler'}
              </span>
              <span className="whitespace-nowrap text-sm font-black font-mono text-blue-950">
                {scorecard.bowler_wickets}/{scorecard.bowler_runs}
                <span className="ml-1 text-xs font-semibold text-slate-400">({scorecard.bowler_overs.toFixed(1)} ov)</span>
              </span>
            </div>
          </div>
        </section>
      )}

        </>
      )}

      {showBowlerModal && scorecard && !isMatchCompleted && !isInnings1Complete && !isMatchSuspended && (
        <div className="fixed inset-0 z-[70] bg-blue-950/70 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white border border-blue-200 rounded-2xl max-w-md w-full p-6 space-y-4 shadow-2xl">
            <div>
              <h3 className="text-xl font-extrabold text-blue-950">Select This Over&apos;s Bowler</h3>
              <p className="text-sm text-slate-600 mt-1">
                Over {Math.floor(currentBallsBowled / ballsPerOver) + 1} · {bowlingTeam?.name || 'Bowling team'}
              </p>
            </div>
            <p className="text-xs text-blue-800 bg-blue-50 border border-blue-100 rounded-xl p-3">
              A player can bowl only one over per innings. Runs conceded and credited wickets will be recorded for this bowler.
            </p>
            {availableBowlers.length === 0 ? (
              <div className="space-y-3">
                <p className="text-sm text-red-700 bg-red-50 border border-red-200 rounded-xl p-3">
                  No unused bowlers remain. Add eligible players or reduce the remaining overs to continue.
                </p>
                <button
                  type="button"
                  onClick={() => {
                    setShowBowlerModal(false);
                    setEditOvers(totalOvers);
                    setEditBallsPerOver(ballsPerOver);
                    setEditMaxWickets(maxWickets);
                    setShowSettingsModal(true);
                  }}
                  className="w-full px-4 py-2.5 rounded-xl text-sm font-bold bg-blue-50 text-blue-800 border border-blue-200 hover:bg-blue-100"
                >
                  Adjust Match Limits
                </button>
              </div>
            ) : (
              <label className="block text-xs font-bold text-blue-950 space-y-1.5">
                <span>Bowler</span>
                <select
                  autoFocus
                  value={selectedBowlerId}
                  onChange={(event) => setSelectedBowlerId(event.target.value)}
                  className="w-full px-3 py-2.5 rounded-xl border border-blue-200 bg-white text-sm"
                >
                  <option value="">Select a player</option>
                  {availableBowlers.map((player) => (
                    <option key={player.id} value={player.id}>
                      {player.name}{player.jersey_number ? ` (#${player.jersey_number})` : ''}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <div className="flex justify-end pt-1">
              <button
                type="button"
                onClick={handleConfirmBowler}
                disabled={!availableBowlers.some((player) => player.id === selectedBowlerId)}
                className="px-5 py-2.5 rounded-xl text-sm font-bold bg-blue-700 text-white hover:bg-blue-800 disabled:opacity-40 disabled:cursor-not-allowed"
              >
                Confirm Bowler
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Pause / Rain Delay Modal */}
      {showPauseModal && (
        <div className="fixed inset-0 bg-blue-950/50 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <div className="bg-white border border-blue-200 rounded-2xl max-w-md w-full p-6 space-y-4 shadow-2xl">
            <h4 className="text-lg font-extrabold text-blue-950 flex items-center gap-2">
              <PauseCircle className="w-5 h-5 text-blue-600" />
              Pause Match (Rain / Delay)
            </h4>
            <p className="text-xs text-slate-600">
              Select a reason. Audience phones will immediately show this delay notice.
            </p>
            <div className="flex flex-wrap gap-2">
              {['Rain Delay', 'Bad Light', 'Wet Outfield', 'Drinks Break', 'Innings Break'].map(
                (preset) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => {
                      setPauseReason(preset);
                      const isWeather =
                        preset === 'Rain Delay' || preset === 'Wet Outfield' || preset === 'Bad Light';
                      setApplyDlsOnPause(isWeather);
                    }}
                    className={`px-3 py-1.5 rounded-lg text-xs font-bold border transition ${
                      pauseReason === preset
                        ? 'bg-blue-600 text-white border-blue-600'
                        : 'bg-blue-50 text-blue-800 border-blue-200 hover:bg-blue-100'
                    }`}
                  >
                    {preset}
                  </button>
                )
              )}
            </div>
            <input
              type="text"
              value={pauseReason}
              onChange={(e) => setPauseReason(e.target.value)}
              placeholder="Custom delay reason..."
              className="w-full bg-white border border-blue-200 rounded-xl px-3.5 py-2.5 text-sm text-blue-950 focus:outline-none focus:border-blue-600"
            />
            <label className="flex items-start gap-2.5 p-3 rounded-xl bg-blue-50/70 border border-blue-200 cursor-pointer">
              <input
                type="checkbox"
                checked={applyDlsOnPause}
                onChange={(e) => setApplyDlsOnPause(e.target.checked)}
                className="mt-0.5 rounded border-blue-300 text-blue-600"
              />
              <div className="text-xs space-y-1">
                <span className="font-extrabold text-blue-950 block">
                  Apply DLS Par System to Match
                </span>
                <span className="text-slate-600 block">
                  Automatically calculates live DLS Par Score and allows reduced-overs target revision.
                </span>
                {applyDlsOnPause && scorecard?.current_innings === 2 && liveDlsPar && (
                  <span className="inline-block font-bold text-blue-800 bg-white border border-blue-200 px-2 py-0.5 rounded-md mt-1">
                    Live DLS Par: {liveDlsPar.parScore} ({(scorecard.runs ?? 0) >= liveDlsPar.parScore ? `+${(scorecard.runs ?? 0) - liveDlsPar.parScore} ahead` : `${(scorecard.runs ?? 0) - liveDlsPar.parScore} behind`})
                  </span>
                )}
              </div>
            </label>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowPauseModal(false)}
                className="px-4 py-2 rounded-xl text-sm font-semibold bg-blue-50 text-blue-800 hover:bg-blue-100"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleConfirmPause}
                className="px-5 py-2 rounded-xl text-sm font-bold bg-blue-600 text-white hover:bg-blue-700"
              >
                Pause Match
              </button>
            </div>
          </div>
        </div>
      )}

      {/* DLS Reduced Overs Modal */}
      {showDlsModal && (() => {
        const minAllowed = Math.max(1, Math.ceil(currentBallsBowled / ballsPerOver) || 1);
        const safeNew = Math.max(minAllowed, Math.min(50, dlsNewOvers));
        const currInn: 1 | 2 = scorecard?.current_innings === 2 ? 2 : 1;
        const origOvers = dlsState?.originalOvers || totalOvers;
        const team1Score =
          currInn === 2 && firstInningsSummary
            ? firstInningsSummary.runs
            : scorecard?.runs ?? 0;

        const preview = calculateDlsRevisedTarget({
          team1Runs: team1Score,
          currentInnings: currInn,
          currentOvers: scorecard?.overs ?? 0,
          currentWickets: scorecard?.wickets ?? 0,
          previousTotalOvers: totalOvers,
          newTotalOvers: safeNew,
          originalOvers: origOvers,
          ballsPerOver,
          maxWickets,
          inn1Resources: dlsState?.inn1Resources || 100,
          inn2Resources: dlsState?.inn2Resources || 100,
        });

        return (
          <div className="fixed inset-0 bg-blue-950/50 backdrop-blur-sm z-50 flex items-center justify-center p-4">
            <div className="bg-white border border-blue-200 rounded-2xl max-w-md w-full p-6 space-y-4 shadow-2xl">
              <h4 className="text-lg font-extrabold text-blue-950 flex items-center gap-2">
                <CloudRain className="w-5 h-5 text-blue-600" />
                DLS Over Reduction &amp; Target
              </h4>
              <p className="text-xs text-slate-600">
                Set the revised total overs per innings after the rain interruption. DLS automatically recalculates the target.
              </p>

              <div>
                <label className="block text-xs font-semibold text-blue-950 mb-1">
                  New Total Overs (Current: {totalOvers} • Min: {minAllowed})
                </label>
                <input
                  type="number"
                  min={minAllowed}
                  max={50}
                  value={dlsNewOvers}
                  onChange={(e) => setDlsNewOvers(Math.max(minAllowed, parseInt(e.target.value) || minAllowed))}
                  className="w-full bg-white border border-blue-200 rounded-xl px-3.5 py-2.5 text-sm font-bold text-blue-950"
                />
              </div>

              <div className="bg-blue-50 border border-blue-200 rounded-xl p-3.5 space-y-1 text-xs">
                <div className="flex items-center justify-between font-bold text-blue-950">
                  <span>Resources Lost:</span>
                  <span className="font-mono">{preview.resourcesLost}%</span>
                </div>
                {currInn === 2 ? (
                  <>
                    <div className="flex items-center justify-between font-extrabold text-blue-700 text-sm pt-1 border-t border-blue-200/70">
                      <span>DLS Revised Target:</span>
                      <span className="font-mono">{preview.revisedTarget} Runs ({safeNew} Ov)</span>
                    </div>
                    <p className="text-[11px] text-slate-600">
                      {battingTeam?.name} will need {Math.max(0, preview.revisedTarget - (scorecard?.runs ?? 0))} more runs.
                    </p>
                  </>
                ) : (
                  <p className="text-[11px] text-blue-800 font-semibold pt-1">
                    1st Innings shortened to {safeNew} overs (1st innings resources: {preview.newInn1Resources}%).
                  </p>
                )}
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowDlsModal(false)}
                  className="px-4 py-2 rounded-xl text-sm font-semibold bg-blue-50 text-blue-800 hover:bg-blue-100"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={submitting}
                  onClick={handleApplyDlsAndResume}
                  className="px-5 py-2 rounded-xl text-sm font-bold bg-blue-600 text-white hover:bg-blue-700"
                >
                  Apply DLS &amp; Resume
                </button>
              </div>
            </div>
          </div>
        );
      })()}

      {/* Suspend / Abandon Modal */}
      {showSuspendModal && (
        <div className="fixed inset-0 bg-blue-950/50 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <div className="bg-white border border-blue-200 rounded-2xl max-w-md w-full p-6 space-y-4 shadow-2xl">
            <h4 className="text-lg font-extrabold text-blue-950 flex items-center gap-2">
              <Ban className="w-5 h-5 text-blue-800" />
              Suspend / Abandon Match
            </h4>
            <p className="text-xs text-slate-600">
              Use this if the match cannot continue (e.g. heavy rain). You can still resume later if needed.
            </p>
            <div className="flex flex-wrap gap-2">
              {[
                'Match Suspended due to Rain',
                'Match Abandoned — No Result',
                'Ground Unfit for Play',
              ].map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => setSuspendReason(preset)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-bold border transition ${
                    suspendReason === preset
                      ? 'bg-blue-950 text-white border-blue-950'
                      : 'bg-blue-50 text-blue-800 border-blue-200 hover:bg-blue-100'
                  }`}
                >
                  {preset}
                </button>
              ))}
            </div>
            <input
              type="text"
              value={suspendReason}
              onChange={(e) => setSuspendReason(e.target.value)}
              placeholder="Suspension reason..."
              className="w-full bg-white border border-blue-200 rounded-xl px-3.5 py-2.5 text-sm text-blue-950 focus:outline-none focus:border-blue-600"
            />
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowSuspendModal(false)}
                className="px-4 py-2 rounded-xl text-sm font-semibold bg-blue-50 text-blue-800 hover:bg-blue-100"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleConfirmSuspend}
                className="px-5 py-2 rounded-xl text-sm font-bold bg-blue-950 text-white hover:bg-blue-900"
              >
                Confirm Suspend
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Match Settings Modal (Overs / Wickets / Rain-Shortened Target) */}
      {showSettingsModal && (
        <div className="fixed inset-0 bg-blue-950/50 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <div className="bg-white border border-blue-200 rounded-2xl max-w-sm w-full p-6 space-y-4 shadow-2xl">
            <h4 className="text-lg font-extrabold text-blue-950 flex items-center gap-2">
              <SlidersHorizontal className="w-5 h-5 text-blue-600" />
              Adjust Match Limits
            </h4>
            <p className="text-xs text-slate-600">
              Adjust overs, max wickets, or rain-revised target (DLS) anytime.
            </p>
            <div className="space-y-3">
              <div>
                <label className="block text-xs font-semibold text-blue-950 mb-1">
                  Total Overs per Innings
                </label>
                <input
                  type="number"
                  min={1}
                  max={50}
                  value={editOvers}
                  onChange={(e) => setEditOvers(Math.max(1, parseInt(e.target.value) || 1))}
                  className="w-full bg-white border border-blue-200 rounded-xl px-3.5 py-2 text-sm font-bold text-blue-950"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-blue-950 mb-1">
                  Balls per Over
                </label>
                <select
                  value={editBallsPerOver}
                  onChange={(e) => setEditBallsPerOver(Number(e.target.value) || 6)}
                  className="w-full bg-white border border-blue-200 rounded-xl px-3.5 py-2 text-sm font-bold text-blue-950"
                >
                  <option value={4}>4 Balls / Over</option>
                  <option value={5}>5 Balls / Over</option>
                  <option value={6}>6 Balls / Over (Standard)</option>
                  <option value={8}>8 Balls / Over</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-blue-950 mb-1">
                  Max Wickets (All Out)
                </label>
                <input
                  type="number"
                  min={1}
                  max={15}
                  value={editMaxWickets}
                  onChange={(e) => setEditMaxWickets(Math.max(1, parseInt(e.target.value) || 1))}
                  className="w-full bg-white border border-blue-200 rounded-xl px-3.5 py-2 text-sm font-bold text-blue-950"
                />
              </div>
              {scorecard?.current_innings === 2 && (
                <div>
                  <label className="block text-xs font-semibold text-blue-950 mb-1">
                    Revised Target Runs (Optional)
                  </label>
                  <input
                    type="number"
                    min={1}
                    value={editTarget}
                    onChange={(e) => setEditTarget(e.target.value)}
                    className="w-full bg-white border border-blue-200 rounded-xl px-3.5 py-2 text-sm font-bold text-blue-950"
                  />
                </div>
              )}
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowSettingsModal(false)}
                className="px-4 py-2 rounded-xl text-sm font-semibold bg-blue-50 text-blue-800 hover:bg-blue-100"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleSaveSettings}
                className="px-5 py-2 rounded-xl text-sm font-bold bg-blue-600 text-white hover:bg-blue-700"
              >
                Save Rules
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
