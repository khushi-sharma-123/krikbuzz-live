import { EventEmitter } from 'node:events';
import type { BallDTO } from './scoreboard.js';

// In-process event bus. The simulator publishes balls here; the WebSocket hub,
// commentary and prediction scoring subscribe. With Redis (G1) this is the
// one place that changes.
export const bus = new EventEmitter();
bus.setMaxListeners(0);

export function emitBall(ball: BallDTO): void {
  bus.emit('ball', ball);
}

export type ChatDTO = {
  type: 'chat';
  id: string;
  matchId: string;
  userId: string;
  name: string;
  text: string;
  ts: string;
};

export function emitChat(message: ChatDTO): void {
  bus.emit('chat', message);
}

export type CommentaryDTO = {
  type: 'commentary';
  matchId: string;
  seq: number;
  commentary: string;
};

export function emitCommentary(message: CommentaryDTO): void {
  bus.emit('commentary', message);
}
