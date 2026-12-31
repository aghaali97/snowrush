export const mobile =
  matchMedia('(pointer:coarse)').matches ||
  navigator.maxTouchPoints > 0 ||
  /Android|iPhone|iPad|Mobile/i.test(navigator.userAgent)
export type Input = {
  steer: number
  vertical: number
  roll: number
  jump: boolean
  release: boolean
  boost: boolean
  press: number
  grab: boolean
  stall: boolean
  plant: boolean
  uber: number
}
export const neutral = (): Input => ({
  steer: 0,
  vertical: 0,
  roll: 0,
  jump: false,
  release: false,
  boost: false,
  press: 0,
  grab: false,
  stall: false,
  plant: false,
  uber: 0,
})
export class Controls {
  private keys = new Set<string>()
  private pending = neutral()
  private pointers = new Map<number, string>()
  private stick = { x: 0, y: 0 }
  private abort = new AbortController()
  constructor(action: (k: string) => void) {
    const signal = this.abort.signal
    window.addEventListener(
      'keydown',
      (e) => {
        if (e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement) return
        if (e.code.startsWith('Arrow') || e.code === 'Space') e.preventDefault()
        if (e.repeat) return
        this.keys.add(e.code)
        if (['Digit1', 'Digit2', 'Digit3', 'KeyU'].includes(e.code))
          this.pending.uber = e.code === 'KeyU' ? 4 : +e.code[5]
        if (e.code === 'KeyK' || e.code === 'KeyJ') this.pending.plant = true
        action(e.code)
      },
      { signal },
    )
    window.addEventListener(
      'keyup',
      (e) => {
        if (this.keys.delete(e.code) && e.code === 'Space') this.pending.release = true
      },
      { signal },
    )
    window.addEventListener('blur', () => this.clear(), { signal })
    if (!mobile) return
    document.body.classList.add('mobile')
    const panel = document.getElementById('touch')!,
      stick = panel.querySelector<HTMLElement>('#stick')!
    const steer = (e: PointerEvent) => {
      const rect = stick.getBoundingClientRect()
      const x = ((e.clientX - rect.left) / rect.width) * 2 - 1,
        y = ((e.clientY - rect.top) / rect.height) * 2 - 1
      const r = Math.max(1, Math.hypot(x, y))
      this.stick = { x: x / r, y: -y / r }
      stick.firstElementChild!.setAttribute(
        'style',
        'transform:translate(' + (x / r) * 88 + '%,' + (y / r) * 88 + '%)',
      )
    }
    for (const b of panel.querySelectorAll<HTMLElement>('[data-pad]')) {
      const key = b.dataset.pad!
      b.addEventListener(
        'pointerdown',
        (e) => {
          e.preventDefault()
          b.setPointerCapture(e.pointerId)
          this.pointers.set(e.pointerId, key)
          b.classList.add('held')
          if (key === 'stick') steer(e)
          if (key === 'uber') this.pending.uber = 4
          if (key === 'grab') this.pending.plant = true
          if (key === 'push') action('KeyF')
        },
        { signal },
      )
      b.addEventListener(
        'pointermove',
        (e) => {
          if (this.pointers.get(e.pointerId) === 'stick') steer(e)
        },
        { signal },
      )
      const up = (e: PointerEvent) => {
        if (!this.pointers.delete(e.pointerId)) return
        if (![...this.pointers.values()].includes(key)) {
          b.classList.remove('held')
          if (key === 'jump' && e.type === 'pointerup') this.pending.release = true
          if (key === 'stick') {
            this.stick = { x: 0, y: 0 }
            stick.firstElementChild!.removeAttribute('style')
          }
        }
      }
      for (const name of ['pointerup', 'pointercancel', 'lostpointercapture'] as const)
        b.addEventListener(name, up, { signal })
    }
  }
  read(): Input {
    const held = (...keys: string[]) =>
      keys.some((k) => this.keys.has(k) || [...this.pointers.values()].includes(k))
    const input = {
      ...this.pending,
      steer: this.stick.x || +held('KeyD', 'ArrowRight') - +held('KeyA', 'ArrowLeft'),
      vertical: this.stick.y || +held('KeyW', 'ArrowUp') - +held('KeyS', 'ArrowDown'),
      roll: +held('KeyE') - +held('KeyQ'),
      jump: held('Space', 'jump'),
      boost: held('ShiftLeft', 'ShiftRight', 'boost'),
      press: +held('KeyZ') - +held('KeyC') || (Math.abs(this.stick.y) > 0.74 ? Math.sign(this.stick.y) : 0),
      grab: held('KeyJ', 'grab'),
      stall: held('KeyK'),
    }
    this.pending = neutral()
    return input
  }
  clear() {
    this.keys.clear()
    this.pending = neutral()
    this.stick = { x: 0, y: 0 }
    this.pointers.clear()
    document.querySelectorAll('.held').forEach((e) => e.classList.remove('held'))
    document.querySelector('#stick i')?.removeAttribute('style')
  }
  dispose() {
    this.abort.abort()
  }
}
