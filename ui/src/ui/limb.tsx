/** One branch of the bolt, as thick as on the Overview, falling on the sign of its kind. */
import { type Load, type Point, thick } from '../bolt'
import { Icon, type IconName } from './controls'
import { Flow } from './flow'

/** The light needs some room around it. */
const ROOM = 18
const WAY: Point[] = ([[92, -30], [58, 18], [72, 30], [34, 82]] as const).map(([x, y]) => [x + ROOM, y])
export function Limb({ size, of, icon, loads }: { size: number; of: number; icon: IconName; /** What runs in it. */ loads: readonly Load[] }) {
  return (
    <span className="limb" aria-hidden="true">
      {size > 0 && <Flow w={130 + 2 * ROOM} h={134} strands={[{ way: WAY, width: thick(size, of), loads, tone: 'lit' }]} />}
      <span className={`mark${size > 0 ? '' : ' out'}`}><Icon name={icon} size={20} /></span>
    </span>
  )
}
