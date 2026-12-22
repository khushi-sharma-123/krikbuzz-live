import type { ExtraType } from './scoreboard.js';

export type Outcome = {
  runsBat: number;
  extras: number;
  extraType: ExtraType | null;
  wicket: boolean;
  isLegal: boolean;
};

const out = (
  runsBat: number,
  extras = 0,
  extraType: ExtraType | null = null,
  wicket = false,
  isLegal = true,
): Outcome => ({ runsBat, extras, extraType, wicket, isLegal });

// Weighted outcome table: [weight, outcome]
const TABLE: Array<[number, Outcome]> = [
  [30, out(0)],
  [30, out(1)],
  [8, out(2)],
  [1, out(3)],
  [11, out(4)],
  [6, out(6)],
  [5, out(0, 1, 'wide', false, false)],
  [2, out(0, 1, 'noball', false, false)],
  [1, out(0, 1, 'bye')],
  [2, out(0, 1, 'legbye')],
  [5, out(0, 0, null, true)],
];

export function pickOutcome(rand: () => number): Outcome {
  const total = TABLE.reduce((s, [w]) => s + w, 0);
  let r = rand() * total;
  for (const [w, o] of TABLE) {
    r -= w;
    if (r < 0) return o;
  }
  return TABLE[0][1];
}

export const TEAM_PLAYERS: Record<string, { batters: string[]; bowlers: string[] }> = {
  India: {
    batters: ['A. Verma', 'K. Rao', 'S. Iyer', 'M. Nair', 'D. Patel', 'R. Singh', 'V. Menon', 'T. Joshi', 'P. Kulkarni', 'N. Reddy', 'S. Bhat'],
    bowlers: ['H. Pandey', 'J. Kumar', 'L. Thakur', 'B. Mishra', 'C. Desai'],
  },
  Australia: {
    batters: ['T. Walker', 'J. Mitchell', 'C. Brooks', 'L. Hayes', 'M. Fraser', 'B. Collins', 'O. Grant', 'R. Hughes', 'D. Bennett', 'S. Carter', 'E. Mason'],
    bowlers: ['W. Fisher', 'G. Palmer', 'N. Cooper', 'F. Ross', 'I. Wells'],
  },
};

export type Delivery = {
  game: number;
  innings: number;
  over: number;
  ballInOver: number;
  batter: string;
  bowler: string;
  runsBat: number;
  extras: number;
  extraType: ExtraType | null;
  wicket: boolean;
  isLegal: boolean;
};

export type EngineConfig = {
  game: number;
  maxOvers: number;
  teamA: string; // bats in innings 1
  teamB: string; // bats in innings 2
  rand?: () => number;
};

/**
 * Pure match logic, no database and no timers. Each next() call produces one
 * delivery and says whether the innings / game finished with it.
 */
export class MatchEngine {
  readonly game: number;
  private readonly maxOvers: number;
  private readonly teamA: string;
  private readonly teamB: string;
  private readonly rand: () => number;

  innings = 1;
  runs = 0;
  wickets = 0;
  legal = 0;
  target: number | null = null;
  private striker = 0;
  private nonStriker = 1;
  private nextBatter = 2;

  constructor(cfg: EngineConfig) {
    this.game = cfg.game;
    this.maxOvers = cfg.maxOvers;
    this.teamA = cfg.teamA;
    this.teamB = cfg.teamB;
    this.rand = cfg.rand ?? Math.random;
  }

  private battingTeam(): string {
    return this.innings === 1 ? this.teamA : this.teamB;
  }
  private bowlingTeam(): string {
    return this.innings === 1 ? this.teamB : this.teamA;
  }

  next(): { delivery: Delivery; inningsEnded: boolean; gameEnded: boolean } {
    const o = pickOutcome(this.rand);
    const batters = TEAM_PLAYERS[this.battingTeam()].batters;
    const bowlers = TEAM_PLAYERS[this.bowlingTeam()].bowlers;

    const over = Math.floor(this.legal / 6);
    const batter = batters[this.striker];
    const bowler = bowlers[over % bowlers.length];

    this.runs += o.runsBat + o.extras;
    if (o.wicket) this.wickets += 1;
    if (o.isLegal) this.legal += 1;

    // Legal balls completed in this over after this delivery (0 to 6).
    const ballInOver = o.isLegal ? ((this.legal - 1) % 6) + 1 : this.legal % 6;

    const delivery: Delivery = {
      game: this.game,
      innings: this.innings,
      over,
      ballInOver,
      batter,
      bowler,
      runsBat: o.runsBat,
      extras: o.extras,
      extraType: o.extraType,
      wicket: o.wicket,
      isLegal: o.isLegal,
    };

    // Strike rotation
    if (o.wicket) {
      this.striker = this.nextBatter;
      this.nextBatter += 1;
    } else {
      const ran = o.extraType === 'wide' ? 0 : o.runsBat + (o.extraType === 'bye' || o.extraType === 'legbye' ? o.extras : 0);
      if (ran % 2 === 1) [this.striker, this.nonStriker] = [this.nonStriker, this.striker];
    }
    if (o.isLegal && this.legal % 6 === 0) {
      [this.striker, this.nonStriker] = [this.nonStriker, this.striker];
    }

    const inningsEnded =
      this.legal >= this.maxOvers * 6 ||
      this.wickets >= 10 ||
      (this.target !== null && this.runs >= this.target);

    let gameEnded = false;
    if (inningsEnded) {
      if (this.innings === 1) {
        this.target = this.runs + 1;
        this.innings = 2;
        this.runs = 0;
        this.wickets = 0;
        this.legal = 0;
        this.striker = 0;
        this.nonStriker = 1;
        this.nextBatter = 2;
      } else {
        gameEnded = true;
      }
    }
    return { delivery, inningsEnded, gameEnded };
  }
}