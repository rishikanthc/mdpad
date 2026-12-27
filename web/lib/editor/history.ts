// Undo/redo as a stack of text edits. Typing and deleting group into one
// step until a pause, a newline or a jump elsewhere.

export type Sel = [number, number];
export type Kind = 'type' | 'delete' | 'dictation' | 'other';

export interface Step {
  at: number;
  removed: string;
  inserted: string;
  before: Sel;
  after: Sel;
  kind: Kind;
  time: number;
}

const GROUP_MS = 800;

export class History {
  private done: Step[] = [];
  private undone: Step[] = [];
  private seal = false;

  clear() {
    this.done = [];
    this.undone = [];
  }

  /** The next edit starts a new step. */
  break() {
    this.seal = true;
  }

  record(s: Step) {
    this.undone = [];
    const p = this.done[this.done.length - 1];
    // Streaming hypotheses replace their own previous insertion as one undo step.
    // Typing, selection breaks and undo naturally end this group.
    if (p && !this.seal && s.kind === 'dictation' && p.kind === 'dictation' && s.at === p.at && s.removed === p.inserted) {
      p.inserted = s.inserted; p.after = s.after; p.time = s.time; return;
    }
    if (p && !this.seal && s.kind === p.kind && s.kind !== 'other' && s.time - p.time < GROUP_MS) {
      if (s.kind === 'type' && !s.removed && s.at === p.at + p.inserted.length && !s.inserted.includes('\n') && !(/\s$/.test(p.inserted) && !/\s/.test(s.inserted))) {
        p.inserted += s.inserted;
        p.after = s.after;
        p.time = s.time;
        return;
      }
      if (s.kind === 'delete' && !s.inserted && !p.inserted) {
        if (s.at + s.removed.length === p.at) {
          p.removed = s.removed + p.removed;
          p.at = s.at;
        } else if (s.at === p.at) {
          p.removed += s.removed;
        } else {
          this.push(s);
          return;
        }
        p.after = s.after;
        p.time = s.time;
        return;
      }
    }
    this.push(s);
  }

  private push(s: Step) {
    this.seal = false;
    this.done.push(s);
    if (this.done.length > 1000) this.done.shift();
  }

  undo(): Step | undefined {
    const s = this.done.pop();
    if (s) this.undone.push(s);
    this.seal = true;
    return s;
  }

  redo(): Step | undefined {
    const s = this.undone.pop();
    if (s) this.done.push(s);
    this.seal = true;
    return s;
  }
}
