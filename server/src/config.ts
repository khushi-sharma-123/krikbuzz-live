import 'dotenv/config';

// Overs per innings in the demo match (short so overs and predictions cycle quickly).
export const SIM_OVERS = Number(process.env.SIM_OVERS ?? 5);
// Milliseconds between balls. The spec needs at least one ball every 3 seconds.
export const SIM_BALL_MS = Number(process.env.SIM_BALL_MS ?? 2000);