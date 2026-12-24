/** One branch of the bolt, as thick as on the Overview, falling on the sign of its kind. */
import { type Point, body, thick } from '../bolt'
import { Icon, type IconName } from './controls'
import { Flow, stream } from './flow'

const WAY: Point[] = [[92, -30], [58, 18], [72, 30], [34, 82]]
export function Limb({ size, of, icon, text }: { size: number; of: number; icon: IconName; /** What runs in it. */ text: string }) {
  const d = body(WAY, thick(size, of))
  const data = stream(WAY, thick(size, of), text, 'lit')
  return (
    <span className="limb" aria-hidden="true">
      <svg className="sky" width="130" height="104" viewBox="0 0 130 104">
        {size > 0 && <><path className="halo" d={d} /><path className="shine" d={d} /><path className={data.wire ? 'lit' : 'lit glass'} d={d} /></>}
      </svg>
      {size > 0 && <Flow w={130} h={104} streams={[data]} />}
      <span className={`mark${size > 0 ? '' : ' out'}`}><Icon name={icon} size={20} /></span>
    </span>
  )
}
