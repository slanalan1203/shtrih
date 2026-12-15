import type { Command, Cursor } from './board';
import type { Face, ChatMessage, LessonStatus } from './types';
import type { Socket } from 'socket.io-client';

export type BoardArea = { x: number; y: number; width: number; height: number };
export type DeviceMode = 'call' | 'board';
export type Entry = string | { id: string; mode: 'auto' | 'board'; tab: string };
export type CursorSource = DeviceMode | 'own';
export type MediaState = { mic: boolean; camera: boolean; screen: boolean };
export type CallPeer = { id: string; offer: boolean; side?: string };
export type Attendance = { id: string; away: boolean };
export type SideCommand =
  | { action: 'invite'; userId: string }
  | { action: 'accept' | 'end' | 'isolated' | 'resume'; id: string };
export type SideState = {
  id: string;
  peerId: string;
  phase: 'invited' | 'inviting' | 'preparing' | 'active' | 'returning' | 'cancelled';
  reason?: string;
};
export type Signal = {
  call: string;
  description?: RTCSessionDescriptionInit;
  candidate?: RTCIceCandidateInit;
  media?: MediaState;
};
export type Result = { ok: boolean; error?: string; retryable?: boolean };
export type Snapshot = Result & {
  device?: DeviceMode;
  paired?: boolean;
  boardBatch?: boolean;
  visitors?: Face[];
  board?: Uint8Array | ArrayBuffer;
  messages?: ChatMessage[];
  status?: LessonStatus;
};
export type Ack = (result: Result) => void;
export interface ClientEvents {
  enter: (lessonId: Entry, ack: (result: Snapshot) => void) => void;
  ready: (retry?: string) => void;
  talk: (command: SideCommand, ack: Ack) => void;
  gather: (area: BoardArea, ack: Ack) => void;
  tabletArea: (area: BoardArea) => void;
  signal: (signal: Signal) => void;
  cursor: (cursor: Cursor | null) => void;
  board: (command: Command | Command[], ack: Ack) => void;
  chat: (message: { id: string; text: string }, ack: Ack) => void;
}
export interface ServerEvents {
  refresh: () => void;
  arrival: (person: Face) => void;
  revoked: () => void;
  replaced: () => void;
  paired: (active: boolean) => void;
  gather: (area: BoardArea) => void;
  tabletArea: (area: BoardArea) => void;
  status: (status: LessonStatus) => void;
  call: (id: string, config: RTCConfiguration, peer: CallPeer) => void;
  left: (id: string) => void;
  attendance: (members: Attendance[]) => void;
  side: (state: SideState) => void;
  signal: (signal: Signal) => void;
  cursor: (cursor: Cursor | null, source: CursorSource, pen?: string, author?: string) => void;
  update: (data: Uint8Array | ArrayBuffer) => void;
  message: (message: ChatMessage) => void;
}
export type LinkSocket = Socket<ServerEvents, ClientEvents>;
