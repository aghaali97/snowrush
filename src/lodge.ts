import { clamp, cleanName, cleanColor } from '../shared/protocol'
import { palette, stats } from './constants'
export class Lodge {
  name = 'Rider'
  color = palette[0]
  credits = 0
  levels = stats.map(() => 1)
  radio = 0
  quality = 0
  constructor() {
    try {
      const v = JSON.parse(localStorage.getItem('frostline-v1') || '{}')
      this.name = cleanName(v.name)
      this.color = v.color ? cleanColor(v.color) : palette[0]
      this.credits = clamp(v.credits | 0, 0, 1e9)
      this.levels = stats.map((_, i) => clamp(v.levels?.[i] | 0, 1, 10))
      this.radio = clamp(v.radio | 0, 0, 3)
      this.quality = clamp(v.quality | 0, 0, 2)
    } catch {}
  }
  save() {
    try {
      localStorage.setItem('frostline-v1', JSON.stringify(this))
    } catch {}
  }
  cost(i: number) {
    return this.levels[i] * 80
  }
  buy(i: number) {
    if (this.levels[i] < 10 && this.credits >= this.cost(i)) {
      this.credits -= this.cost(i)
      this.levels[i]++
      this.save()
    }
  }
  award(score: number, flakes: number, seconds: number, length: number, done: boolean) {
    const merit = Math.max((score * 2000) / length, (length / Math.max(1, seconds) - 18) * 2600)
    const tier = done ? Number(merit >= 6000) + Number(merit >= 13500) + Number(merit >= 23500) : 0
    const credits = Math.floor(score / 170) + flakes * 12 + (done ? [80, 150, 250, 400][tier] : 0)
    this.credits += credits
    this.save()
    return { credits, medal: done ? ['Bronze', 'Silver', 'Gold', 'Platinum'][tier] : 'DNF' }
  }
}
