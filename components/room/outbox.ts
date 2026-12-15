import { command, type Command } from '@/lib/board';

// Preserve command order and stop before a dependent edit, e.g. undoing a stroke.
// Reserve space for the Socket.IO envelope below the 192 KiB transport limit.
export function writeBatch(queue: readonly Command[]): Command[] {
  if (queue.length < 2) return queue.slice();
  const keys = new Set<string>();
  const encoder = new TextEncoder();
  let bytes = 0;
  for (const op of queue) {
    if (keys.size >= 32 || keys.has(op.key)) break;
    bytes += encoder.encode(JSON.stringify(op)).length + 1;
    if (keys.size && bytes > 160 * 1024) break;
    keys.add(op.key);
  }
  return queue.slice(0, keys.size);
}

// Session storage is synchronous. Journal each drawing once, irrespective of how
// long the connection stalls. Only enumerate the tab's keys on initial load.
export class BoardJournal {
  private sequence = 0;
  private entries = new Map<string, string>();
  private legacy: Command[] = [];
  constructor(private key: string) {}

  restore(storage: Storage) {
    this.entries.clear();
    const old = JSON.parse(storage.getItem(this.key) ?? '[]');
    this.legacy = command.array().parse(old);
    const queue = this.legacy.slice();
    const prefix = this.key + '.';
    const slots: number[] = [];
    for (let i = 0; i < storage.length; i++) {
      const name = storage.key(i);
      if (!name?.startsWith(prefix)) continue;
      const slot = Number(name.slice(prefix.length));
      if (Number.isSafeInteger(slot) && slot > 0 && name === prefix + slot) slots.push(slot);
    }
    for (const slot of slots.sort((a, b) => a - b)) {
      const name = prefix + slot;
      const op = command.parse(JSON.parse(storage.getItem(name)!));
      this.sequence = slot;
      this.entries.set(op.id, name);
      queue.push(op);
    }
    return queue;
  }

  save(storage: Storage, queue: readonly Command[]) {
    const live = new Set(queue.map((op) => op.id));
    for (const [id, name] of this.entries) {
      if (live.has(id)) continue;
      storage.removeItem(name);
      this.entries.delete(id);
    }
    // A tab may be upgraded with edits pending in the old single-array format.
    const legacy = this.legacy.filter((op) => live.has(op.id));
    if (this.legacy.length !== legacy.length) {
      if (legacy.length) storage.setItem(this.key, JSON.stringify(legacy));
      else storage.removeItem(this.key);
      this.legacy = legacy;
    }
    for (let i = legacy.length; i < queue.length; i++) {
      const op = queue[i];
      if (this.entries.has(op.id)) continue;
      const name = this.key + '.' + ++this.sequence;
      storage.setItem(name, JSON.stringify(op));
      this.entries.set(op.id, name);
    }
  }
}
