export interface Tournament {
  id: string;
  name: string;
  year: number;
  overs_per_innings: number;
  status: 'upcoming' | 'ongoing' | 'completed';
  created_at?: string;
}

export interface Team {
  id: string;
  tournament_id?: string;
  name: string;
  short_name: string;
  academic_year?: string;
  logo_url: string | null;
  color_code: string;
  created_at?: string;
}

export interface Player {
  id: string;
  team_id: string;
  name: string;
  jersey_number?: number | null;
  role: 'Batsman' | 'Bowler' | 'All-Rounder' | 'Wicket-Keeper';
  batting_style?: string;
  bowling_style?: string;
  photo_url: string | null;
  is_captain?: boolean;
  is_wicket_keeper?: boolean;
  created_at?: string;
}

export interface Match {
  id: string;
  tournament_id?: string;
  match_number?: number;
  team_a_id: string;
  team_b_id: string;
  venue?: string;
  match_date?: string;
  total_overs: number;
  max_wickets?: number;
  balls_per_over?: number;
  status: 'upcoming' | 'live' | 'paused' | 'suspended' | 'completed' | 'abandoned';
  status_note?: string | null;
  toss_won_by?: string;
  elected_to?: 'bat' | 'bowl';
  current_innings: number;
  winner_team_id?: string;
  win_margin?: string;
  team_a?: Team;
  team_b?: Team;
}

export interface Delivery {
  id: string;
  match_id: string;
  innings_id: string;
  over_number: number;
  ball_number: number;
  batter_id: string;
  bowler_id: string | null;
  non_striker_id: string;
  batter_runs: number;
  extra_runs: number;
  extra_type: 'wide' | 'no_ball' | 'bye' | 'leg_bye' | 'penalty' | null;
  is_wicket: boolean;
  wicket_type?: string | null;
  dismissed_player_id?: string | null;
  fielder_id?: string | null;
  commentary?: string;
  created_at?: string;
}

export interface ScorecardSummary {
  match_id: string;
  current_innings: number;
  batting_team_id: string;
  bowling_team_id: string;
  runs: number;
  wickets: number;
  overs: number;
  target_runs?: number | null;
  striker_id?: string;
  striker_runs: number;
  striker_balls: number;
  non_striker_id?: string;
  non_striker_runs: number;
  non_striker_balls: number;
  bowler_id?: string | null;
  bowler_overs: number;
  bowler_maidens: number;
  bowler_runs: number;
  bowler_wickets: number;
  recent_balls: string;
  updated_at?: string;
}

export interface RegistrationSettings {
  id: string;
  is_open: boolean;
  required_player_count: number;
  close_message?: string;
  match_day?: string | null;
  updated_at?: string;
}

export interface Innings {
  id: string;
  match_id: string;
  innings_number: number;
  batting_team_id: string;
  bowling_team_id: string;
  total_runs: number;
  total_wickets: number;
  total_overs_bowled: number;
  is_completed: boolean;
  created_at?: string;
}
