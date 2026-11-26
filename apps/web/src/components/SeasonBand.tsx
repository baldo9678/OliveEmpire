import type { WorldStateDto } from '@olive/shared';
import { formatCountdown } from '../lib/format';

const DAY_NAMES = ['Lun', 'Mar', 'Mer', 'Gio', 'Ven', 'Sab', 'Dom'];
const PHASES = ['Riposo vegetativo', 'Ripresa vegetativa', 'Fioritura/allegagione', 'Crescita', 'Maturazione', 'Raccolta principale', 'Fine annata'];

/** Sette giorni server = sette fasi dell'annata (§3). Calcolata dall'istante server, non dal browser. */
export function SeasonBand({ world, serverNow }: { world: WorldStateDto; serverNow: number }) {
  const start = new Date(world.clock.seasonStartsAt).getTime();
  const end = new Date(world.clock.seasonEndsAt).getTime();
  const elapsed = Math.min(Math.max(serverNow - start, 0), end - start);
  const dayMs = 86_400_000;
  const day = Math.min(6, Math.floor(elapsed / dayMs));
  const inDay = (elapsed - day * dayMs) / dayMs;
  const remaining = end - serverNow;
  const label = `Annata ${world.clock.seasonNo}, ${PHASES[day]}, mancano ${formatCountdown(remaining)} alla chiusura`;

  return (
    <div className="season" aria-label={label} role="group">
      <div className="season-no" aria-hidden="true">
        {world.clock.seasonNo}
        <small>annata</small>
      </div>
      <div className="season-band" aria-hidden="true">
        <div className="season-days">
          {DAY_NAMES.map((d, i) => (
            <span key={d} className={i < day ? 'done' : ''} title={`${d}: ${PHASES[i]}`}>
              {i === day && <span className="fill" style={{ width: `${inDay * 100}%` }} />}
            </span>
          ))}
        </div>
        <div className="season-meta">
          <span>{PHASES[day]} ({DAY_NAMES[day]?.toLowerCase()})</span>
          <span className="num">chiude tra {formatCountdown(remaining)}</span>
        </div>
      </div>
    </div>
  );
}
