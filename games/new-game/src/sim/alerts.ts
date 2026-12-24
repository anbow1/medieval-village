// The alerts feed (pure TS, no three.js).

import type { SideId, SimWorldState } from './types.ts';

export function pushAlert(
  state: SimWorldState,
  side: SideId,
  kind: SimWorldState['alerts'][number]['kind'],
  x: number,
  z: number,
  detail: string,
): void {
  // Throttle duplicate alerts of the same kind within 20 s
  const recent = state.alerts.find((a) => a.side === side && a.kind === kind && state.timeS - a.timeS < 20);
  if (recent) return;
  state.alerts.push({
    id: state.nextAlertId++,
    timeS: state.timeS,
    side,
    kind,
    x,
    z,
    detail,
  });
  if (state.alerts.length > 24) state.alerts.shift();
}
