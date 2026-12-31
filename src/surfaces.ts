import { Surface, Condition } from '../shared/protocol'
export type Spray = 'powder' | 'chips' | 'dust' | 'sparks'
type Base = [string, number, number, number, number, number, Spray, number, number]
const bases: Base[] = [
  ['Packed powder', 0xf4faff, 0.82, 1, 0.95, 1, 'powder', 1700, 0.17],
  ['Deep powder', 0xe1efff, 0.98, 0.77, 2.6, 1.25, 'powder', 840, 0.27],
  ['Hardpack', 0xdeeeff, 0.5, 1.12, 0.66, 0.94, 'chips', 2400, 0.2],
  ['Glacial ice', 0x83d7fc, 0.14, 0.46, 0.28, 0.77, 'chips', 5300, 0.23],
  ['Slush', 0xc4e2ee, 0.43, 0.71, 2.43, 1.32, 'powder', 1070, 0.28],
  ['Backcountry crust', 0xd3deef, 0.74, 0.87, 1.62, 1.1, 'dust', 2150, 0.23],
  ['Bare rock', 0x8796af, 0.86, 0.73, 3.6, 1.34, 'dust', 740, 0.33],
  ['Concrete', 0xa6b5c4, 0.68, 0.84, 1.4, 1.1, 'dust', 1900, 0.25],
  ['Metal rail', 0x507291, 0.2, 0.55, 0.1, 0.67, 'sparks', 4200, 0.3],
  ['Painted wood', 0xf9924c, 0.55, 0.82, 0.75, 0.89, 'sparks', 1280, 0.23],
]
// Surface-specific contrast around the authored mean roughness. Powder stays
// matte, whereas slush and hardpack have pronounced patches of polished snow.
const roughnessSpan = [0.34, 0.16, 0.52, 0.27, 0.58, 0.39, 0.23, 0.26, 0.18, 0.32]
export const surfaces = bases.flatMap(
  ([name, color, roughness, grip, friction, drag, spray, hz, volume], base) =>
    [Condition.Dry, Condition.Carved, Condition.Wet].map((condition) => ({
      id: base * 3 + condition,
      base: base as Surface,
      condition,
      name,
      tag: ['Fresh', 'Carved', 'Shaded'][condition],
      color,
      tint: [1, 0.962, 0.892][condition],
      rough: roughness * [1, 0.78, 0.62][condition],
      roughSpan: roughnessSpan[base] * [1, 1.07, 0.92][condition],
      grip: grip * [1, 1.12, 0.83][condition],
      friction: friction * [1, 0.82, 1.15][condition],
      drag: drag * [1, 0.955, 1.07][condition],
      spray,
      spread: [1.15, 0.77, 0.93][condition],
      hz: hz * [1, 1.27, 0.78][condition],
      volume: volume * [1, 0.87, 1.13][condition],
    })),
)
export type Snow = (typeof surfaces)[number]
