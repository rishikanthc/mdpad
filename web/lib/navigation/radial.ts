/** Fixed concentric geometry, following mdview's inner ring + outer child arc. */
export const INNER_RADIUS = 80;
export const OUTER_RADIUS = 160;
export const DEAD_RADIUS = 24;
export const CHILD_STEP = 26;
export const OUTER_ENTER = 120;
export const OUTER_EXIT = 110;
// Keep the right half fixed and give Tabs the horizontal left stroke.
const desktopAngles = [-90, -30, 30, 90, 135, 180, 225];
export const radialAngle = (index: number, count: number) =>
  count === desktopAngles.length ? desktopAngles[index] : -90 + index * 360 / count;
export const childAngle = (base: number, index: number, count: number) => base + (index - (count - 1) / 2) * CHILD_STEP;
export const angleDistance = (a: number, b: number) => Math.abs(((a - b + 1080 + 180) % 360) - 180);
export function radialLayout(x: number, y: number, width: number, height: number) {
  // Translate the whole layout at edges; never rotate or reorder any slot.
  const margin = 192;
  return { x: Math.max(margin, Math.min(width - margin, x)), y: Math.max(margin, Math.min(height - margin, y)) };
}
export type RadialAction = {
  id?: string;
  label: string;
  icon: string;
  disabled?: boolean;
  checked?: boolean;
  run?: (x: number, y: number) => void;
  actions?: RadialAction[];
};
export function radialDisabled(item: RadialAction): boolean {
  return item.disabled ?? (!!item.actions?.length && item.actions.every(radialDisabled));
}
export type RadialHit = { root: number; parent: number; child: number };
export const emptyHit = (): RadialHit => ({ root: -1, parent: -1, child: -1 });
export function radialHit(dx: number, dy: number, items: RadialAction[], previous: RadialHit): RadialHit {
  const radius = Math.hypot(dx, dy);
  if (radius < DEAD_RADIUS) return emptyHit();
  const angle = Math.atan2(dy, dx) * 180 / Math.PI;
  const nearest = (angles: number[]) => angles.reduce((best, a, i) => angleDistance(angle, a) < angleDistance(angle, angles[best]) ? i : best, 0);
  const roots = items.map((_, i) => radialAngle(i, items.length));
  if (previous.parent >= 0 && radius >= OUTER_EXIT) {
    const kids = items[previous.parent].actions!;
    const base = roots[previous.parent];
    const angles = kids.map((_, i) => childAngle(base, i, kids.length));
    const child = nearest(angles);
    if (angleDistance(angle, base) <= (kids.length / 2 + 1) * CHILD_STEP) {
      return { root: previous.parent, parent: previous.parent, child: angleDistance(angle, angles[child]) <= CHILD_STEP * .7 ? child : -1 };
    }
  }
  const root = nearest(roots);
  const item = items[root];
  if (!item.actions || radialDisabled(item)) return { root, parent: -1, child: -1 };
  const next = { root, parent: root, child: -1 };
  if (radius >= OUTER_ENTER) return radialHit(dx, dy, items, next);
  return next;
}
