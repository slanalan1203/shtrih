import type { Attendance } from '@/lib/wire';

type Event = { key: string; text: string };
const empty: Event[] = [];

// Camera endpoints, not sockets on the shared board. A brief reconnect or
// switching to a private conversation must not look like a departure.
export class Activity {
  private present?: Set<string>;
  private leaving = new Map<string, ReturnType<typeof setTimeout>>();
  private hiding = new Map<string, ReturnType<typeof setTimeout>>();
  private items = empty;
  private listeners = new Set<() => void>();
  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  };
  read = () => this.items;
  private update(items: Event[]) {
    this.items = items;
    this.listeners.forEach((f) => f());
  }
  show(text: string, key = 'board') {
    clearTimeout(this.hiding.get(key));
    this.update([...this.items.filter((item) => item.key !== key), { key, text }].slice(-4));
    this.hiding.set(
      key,
      setTimeout(() => {
        this.hiding.delete(key);
        this.update(this.items.filter((item) => item.key !== key));
      }, 3500),
    );
  }
  roster(members: Attendance[], me: string, name: (id: string) => string) {
    if (!members.some((p) => p.id === me)) return this.clear();
    const next = new Set(members.map((p) => p.id));
    if (this.present) {
      for (const id of next) {
        if (id === me || this.present.has(id)) continue;
        if (this.leaving.has(id)) {
          clearTimeout(this.leaving.get(id));
          this.leaving.delete(id);
        } else this.show('Вход в звонок · ' + name(id), id);
      }
      for (const id of this.present) {
        if (id === me || next.has(id)) continue;
        this.leaving.set(
          id,
          setTimeout(() => {
            this.leaving.delete(id);
            this.show('Выход из звонка · ' + name(id), id);
          }, 3000),
        );
      }
    }
    this.present = next;
  }
  clear() {
    this.present = undefined;
    for (const timers of [this.hiding, this.leaving]) {
      timers.forEach((t) => clearTimeout(t));
      timers.clear();
    }
    if (this.items.length) this.update(empty);
  }
}
