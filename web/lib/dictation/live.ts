/** A streaming insertion owns only the text it last wrote. Any intervening
 * edit or caret move seals that text, so recognition can never undo typing. */
type Selection = [number, number];
interface Surface {
  readonly value: string;
  readonly selection: Selection;
  apply(at: number, del: number, text: string, selection?: Selection, kind?: 'dictation'): void;
}
const words = (text: string) => text.match(/\s*\S+/gu) ?? [];
export class LiveInsertion {
  private expected: string;
  private caret: Selection;
  private range: Selection | undefined;
  private consumed = 0;
  private previous = '';
  private editor: Surface;
  constructor(editor: Surface) {
    this.editor = editor;
    this.expected = editor.value;
    this.caret = editor.selection;
    this.range = [...this.caret];
  }
  update(hypothesis: string) {
    const ed = this.editor;
    const sel = ed.selection;
    if (ed.value !== this.expected || sel.some((v, i) => v !== this.caret[i])) {
      // Freeze words already shown, including any user corrections/deletions.
      this.consumed = Math.max(this.consumed, words(this.previous).length);
      this.range = undefined;
    }
    this.previous = hypothesis;
    const remaining = words(hypothesis).slice(this.consumed).join('').trim();
    if (!this.range && !remaining) return;
    // A new selection made during recording is never replaced by speech.
    const [a, b] = this.range ?? [sel[1], sel[1]];
    const before = remaining && a > 0 && /[\p{L}\p{N}.,;:!?)]/u.test(ed.value[a - 1]) ? ' ' : '';
    const after = remaining && b < ed.value.length && /[\p{L}\p{N}]/u.test(ed.value[b]) ? ' ' : '';
    const insertion = before + remaining + after;
    if (ed.value.slice(a, b) !== insertion) ed.apply(a, b - a, insertion, undefined, 'dictation');
    this.range = [a, a + insertion.length];
    this.expected = ed.value;
    this.caret = ed.selection;
  }
}
