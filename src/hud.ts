import { State, tracks, order, type Room, type Options, cleanName } from '../shared/protocol'
import { ELEVATION, peakAt, peaks, stats, palette, fmt, points } from './constants'
import type { Lodge } from './lodge'
import { ubers } from './tricks'
import { mobile } from './controls'
import { canPush } from '../shared/protocol'
import { surfaces } from './surfaces'
import { radios } from './audio'
import type { Hull } from './physics'
import type { Net } from './net'
export const el = (id: string) => document.getElementById(id)!
const icons: Record<string, string> = {
  play: '<path d="M6 3 21 12 6 21Z" fill="currentColor"/>',
  users:
    '<circle cx="9" cy="8" r="4"/><path d="M2 21v-2a7 6 0 0 1 14 0v2M16 4a4 4 0 0 1 0 8m2 2a6 6 0 0 1 4 6"/>',
  lodge: '<path d="M2 11 12 3 22 11M5 9v12h14V9m-9 12v-7h4v7M17 4h2v4"/>',
  arrow: '<path d="m8 5 7 7-7 7" stroke-width="3"/>',
  mountain:
    '<path fill="currentColor" stroke="none" d="M0 19 9.8 3 15 11 18 6 26 19h-4l-4-6-3 5-5-8-5.5 9ZM8 19l2-4 3 4Z"/>',
  pad: '<path d="M7 6h10c3 0 4 5 5 11 0 3-3 3-5 0l-2-2H9l-2 2c-2 3-5 3-5 0C3 11 4 6 7 6ZM6 11h4m-2-2v4m7-2h.1m2-2h.1"/>',
  full: '<path d="M3 9V3h6m6 0h6v6M3 15v6h6m6 0h6v-6"/>',
  sound: '<path d="M3 10h4l5-5v14l-5-5H3Zm13-2q4 4 0 8m3-11q6 7 0 14"/>',
  mute: '<path d="M3 10h4l5-5v14l-5-5H3Zm13-1 6 6m0-6-6 6"/>',
  pause: '<path d="M8 5v14m8-14v14" stroke-width="4"/>',
}
const icon = (s: string) =>
  '<svg viewBox="0 0 25 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round">' +
  icons[s] +
  '</svg>'
const btn = (doIt: string, label: string, primary = false, disabled = false) =>
  '<button data-do="' +
  doIt +
  '" class="' +
  (primary ? 'primary' : '') +
  '" ' +
  (disabled ? 'disabled' : '') +
  '>' +
  label +
  '</button>'
const item = (a: string, b: string) => '<div class="item"><b>' + a + '</b><span>' + b + '</span></div>'
const options = (arr: readonly string[], selected: string) =>
  arr.map((s) => '<option ' + (s === selected ? 'selected' : '') + '>' + s + '</option>').join('')
const textCache = new Map<string, string>()
function html(id: string, s: string) {
  if (textCache.get(id) !== s) {
    el(id).innerHTML = s
    textCache.set(id, s)
  }
}
export type Results = { medal: string; credits: number; time: number; rank: number }
export class HUD {
  track = 0
  page = 'title'
  last = 'title'
  private toastTimer = 0
  private roomKey = ''
  private data = ''
  constructor(
    private lodge: Lodge,
    private net: Net,
    private action: (s: string) => void,
  ) {
    document
      .querySelectorAll<HTMLElement>('[data-icon]')
      .forEach((e) => (e.innerHTML = icon(e.dataset.icon!)))
    el('full').hidden = !document.documentElement.requestFullscreen || !document.fullscreenEnabled
    el('ui').addEventListener('click', (ev) => {
      const b = (ev.target as HTMLElement).closest('button')
      if (!b?.dataset.do) return
      b.blur()
      this.action(b.dataset.do)
    })
    el('overlay').addEventListener('input', (ev) => {
      const e = ev.target as HTMLInputElement
      if (e.id === 'nickname') {
        this.lodge.name = cleanName(e.value)
        this.lodge.save()
      }
      if (e.id === 'joincode') {
        e.value = e.value.toUpperCase().replace(/[^A-HJ-NP-Z2-9]/g, '')
        this.data = e.value
      }
    })
    el('overlay').addEventListener('change', (ev) => {
      const e = ev.target as HTMLSelectElement
      if (e.id === 'quality') {
        this.lodge.quality = e.selectedIndex
        this.lodge.save()
        this.action('quality')
      }
      if (e.dataset.opt && net.room) {
        const o = {
          ...net.room.options,
          [e.dataset.opt]: e.dataset.opt === 'track' ? e.selectedIndex : e.value,
        }
        net.send({ type: 'options', options: o })
      }
    })
    this.radio()
    this.status()
  }
  toast(message: string) {
    el('toast').textContent = message
    el('toast').hidden = false
    clearTimeout(this.toastTimer)
    this.toastTimer = window.setTimeout(() => (el('toast').hidden = true), 2400)
  }
  radio() {
    el('radio').innerHTML =
      '<span data-icon="sound">' +
      icon(this.lodge.radio === 3 ? 'mute' : 'sound') +
      '</span>' +
      radios[this.lodge.radio]
  }
  status() {
    const n = this.net,
      s = n.online ? 'Online · ' + n.rtt + ' ms' : n.soloOnly ? 'Solo available · Online server not hosted' : 'Offline · Solo available'
    el('status').textContent = s
    el('status').classList.toggle('off', !n.online)
    el('reconnect').hidden = n.online || !n.room
    if (this.page === 'multi') {
      const r = n.room,
        key = JSON.stringify([n.online, r?.host, r?.code, r?.options, r?.players.map((p) => [p.id, p.ready])])
      if (this.roomKey !== key) {
        this.roomKey = key
        this.lobby()
      }
      const label = document.getElementById('server')
      if (label) label.textContent = s
      r?.players.forEach((p) => {
        const ping = document.getElementById('ping' + p.id)
        if (ping) ping.textContent = p.ping + ' ms'
      })
    }
  }
  screen(page: string) {
    this.page = page
    const race = page === 'run'
    el('title').hidden = page !== 'title'
    el('quick').hidden = !race && page !== 'title'
    el('pause').hidden = !race
    el('race').hidden = !race
    el('overlay').hidden = page === 'title' || race
    document.body.classList.toggle('riding', race)
    el('names').hidden = !race
    if (page === 'title') el('track').textContent = tracks[this.track]
  }
  private show(kicker: string, title: string, body: string, drawer = false, wide = false, close = true) {
    el('overlay').className = drawer ? 'drawer' : ''
    el('overlay').innerHTML =
      '<section class="sheet ' +
      (wide ? 'wide' : '') +
      '"><div class="bar"><div><div class="kicker">' +
      kicker +
      '</div><h1>' +
      title +
      '</h1></div>' +
      (close ? '<button class="close" aria-label="Back" data-do="back">×</button>' : '') +
      '</div>' +
      body +
      '</section>'
  }
  private identity() {
    return (
      '<label for="nickname">Rider name</label><input id="nickname" maxlength="16" value="' +
      this.lodge.name +
      '" autocomplete="off"><label>Jacket &amp; board</label><div class="swatches">' +
      palette
        .map(
          (c) =>
            '<button aria-label="Accent ' +
            c +
            '" style="--color:' +
            c +
            '" data-do="color' +
            c +
            '" class="' +
            (c === this.lodge.color ? 'selected' : '') +
            '"></button>',
        )
        .join('') +
      '</div>'
    )
  }
  upgrades() {
    const l = this.lodge
    this.screen('lodge')
    const rows = stats
      .map(
        (s, i) =>
          '<div class="stat"><b>' +
          s +
          '</b><div class="meter"><i style="width:' +
          l.levels[i] * 10 +
          '%"></i></div><em>' +
          l.levels[i] +
          '</em>' +
          btn(
            'buy' + i,
            l.levels[i] === 10 ? 'MAX' : '+ ' + l.cost(i) + ' CR',
            true,
            l.credits < l.cost(i) || l.levels[i] === 10,
          ) +
          '</div>',
      )
      .join('')
    this.show(
      'Rider gear &nbsp; / &nbsp; ' + points(l.credits) + ' credits',
      'Lodge',
      this.identity() +
        '<hr>' +
        rows +
        '<hr><div class="label">Uber recovery</div>' +
        ubers.map(([s, d], i) => item(1 + Math.floor(i / 3) + ' · ' + s, d.toFixed(2) + ' s')).join('') +
        '<button class="wideBtn primary" data-do="back">Done</button>',
      true,
    )
  }
  multiplayer() {
    this.screen('multi')
    this.roomKey = ''
    this.status()
  }
  private lobby() {
    const n = this.net,
      r = n.room
    let body = ''
    if (!r) {
      body =
        this.identity() +
        '<hr><div class="actions">' +
        btn('create', 'Create room', true, !n.online) +
        btn('quick', 'Quick join', false, !n.online) +
        '</div><div class="row"><input id="joincode" placeholder="ROOM CODE" aria-label="Room code" maxlength="5" autocomplete="off" value="' +
        this.data +
        '">' +
        btn('join', 'Join', false, !n.online) +
        '</div><hr>' +
        btn('test', 'Start Solo Test')
    } else {
      const host = r.host === n.id,
        me = r.players.find((p) => p.id === n.id),
        ready = r.players.filter((p) => p.ready).length
      const menu = (label: string, key: keyof Options, arr: readonly string[]) =>
        '<label>' +
        label +
        '</label><select aria-label="' +
        label +
        '" data-opt="' +
        key +
        '" ' +
        (host ? '' : 'disabled') +
        '>' +
        options(arr, key === 'track' ? tracks[r.options.track] : String(r.options[key])) +
        '</select>'
      body =
        '<div class="row"><span class="label">Room code</span><button data-do="copy" title="Copy room code" class="code">' +
        r.code +
        ' ⧉</button></div><hr><div class="duo"><div><div class="label">Riders &nbsp; ' +
        r.players.length +
        ' / 8</div>' +
        r.players
          .map((p) =>
            item(
              '<span style="color:' +
                p.color +
                '">●</span> ' +
                p.name +
                (p.id === r.host ? ' ★' : '') +
                (p.id === n.id ? ' (You)' : ''),
              '<small id="ping' +
                p.id +
                '">' +
                p.ping +
                ' ms</small> ' +
                (p.ready ? '<b class="acid">✓</b>' : '—'),
            ),
          )
          .join('') +
        '</div><div>' +
        menu('Track', 'track', tracks) +
        menu('Mode', 'mode', ['Race', 'Freestyle Jam']) +
        menu('Stats', 'stats', ['Equalized', 'Custom Lodge']) +
        menu('Rider interaction', 'interaction', ['Ghost', 'Soft Bump']) +
        '</div></div>' +
        (r.options.interaction === 'Soft Bump'
          ? '<p>Ride alongside a friend and ' +
            (mobile ? 'tap Push' : 'press F') +
            ' to push. Recharge takes 3 seconds.</p>'
          : '') +
        '<div class="actions">' +
        btn('leave', 'Leave Room') +
        btn('ready', me?.ready ? '✓ Ready' : 'Ready up', !me?.ready) +
        (host ? btn('start', 'Start Match', true, ready < 2 || !n.online) : '') +
        '</div>' +
        (host
          ? '<div class="row">' + btn('test', 'Start Solo Test') + '</div>'
          : '<p>Waiting for host to start.</p>')
    }
    this.show('<span id="server"></span>', r ? 'Room lobby' : 'Multiplayer', body, false, !!r)
  }
  pause(mp: boolean) {
    this.screen('pause')
    this.show(
      mp ? 'Online · Run continues' : 'Solo · ' + tracks[this.track],
      mp ? 'Run menu' : 'Paused',
      '<div class="actions">' +
        btn('resume', 'Resume', true) +
        (mp ? btn('leave', 'Leave room') : btn('restart', 'Restart')) +
        '</div><div class="actions">' +
        btn('help', 'Controls') +
        (mp ? '' : btn('lodge', 'Lodge')) +
        btn('radio', radios[this.lodge.radio]) +
        '</div><label>Graphics quality</label><select id="quality" aria-label="Graphics quality">' +
        options(['Auto', 'Low', 'High'], ['Auto', 'Low', 'High'][this.lodge.quality]) +
        '</select>' +
        (mp ? '' : '<hr>' + btn('home', 'Main menu')),
      true,
    )
  }
  help() {
    this.screen('help')
    const rows = [
      ['A / D · ← / →', 'Carve or spin'],
      ['W / S · ↑ / ↓', 'Tuck, brake or flip'],
      ['Space', 'Hold to load, release to jump'],
      ['Shift', 'Boost'],
      ['Q / E', 'Roll in the air'],
      ['Z / C', 'Nose / tail press · save a stumble'],
      ['J + direction', 'Indy, Mute, Method or Nose grab'],
      ['F', 'Push a nearby friend · Soft Bump rooms'],
      ['K · J + K', 'Stall · handplant near lips'],
      ['U · 1 / 2 / 3', 'Highest charged Uber · choose tier'],
      ['P / Esc · R · M', 'Pause · solo restart · radio'],
    ]
    this.show(
      'Ride guide',
      'Controls',
      rows.map((r) => item(r[0], r[1])).join('') +
        '<p>On touch, steer with the pad. Push fully up or down to press. Tap Grab at a rail end for a handplant.</p><p>Follow the Express signs to the faster outside line. Release spins early to level out. Chain tricks with presses and rails. Land and ride clean for two seconds to bank your combo.</p>' +
        btn('back', 'Back', true),
    )
  }
  results(h: Hull, result: Results, r: Room | null) {
    this.screen('result')
    const b = h.tricks,
      host = r?.host === this.net.id
    const info = (k: string, v: string) => '<div><small>' + k + '</small><b>' + v + '</b></div>'
    const rows = r
      ? order(r)
          .map((p, i) =>
            item(
              i + 1 + ' · ' + p.name + (p.id === this.net.id ? ' (You)' : ''),
              points(p.score) + ' pts &nbsp; ' + (p.finishMs != null ? fmt(p.finishMs) : 'DNF'),
            ),
          )
          .join('')
      : ''
    this.show(
      result.medal + (result.medal === 'DNF' ? '' : ' medal') + ' &nbsp; · &nbsp; Rank ' + result.rank,
      r ? 'Podium' : 'Run complete',
      '<div class="bar result">' +
        info('Time', fmt(result.time)) +
        info('Score', points(b.score)) +
        info('Best combo', points(b.best)) +
        '</div><div class="bar result">' +
        info('Snowflakes', b.flakes + ' / 120') +
        info('Credits earned', '+' + result.credits) +
        '</div>' +
        rows +
        '<div class="actions">' +
        (r
          ? host
            ? btn('rematch', 'Rematch', true, r.players.length < 2) + btn('lobby', 'Return to lobby')
            : btn('leave', 'Return to lobby', true)
          : btn('retry', 'Retry', true) + btn('lodge', 'Lodge') + btn('home', 'Main menu')) +
        '</div>' +
        (r
          ? host
            ? '<div class="row">' + btn('leave', 'Leave room') + '</div>'
            : '<p>Waiting for host to rematch or return the room to the lobby.</p>'
          : ''),
      false,
      false,
      false,
    )
  }
  draw(h: Hull, elapsed: number, count: string, follow: string) {
    const b = h.tricks,
      s = surfaces[h.surf],
      p = peaks[peakAt(h.pz)],
      r = this.net.room
    html('count', count)
    const push = r?.options.interaction === 'Soft Bump' && h.state !== State.FINISHED
    const cooldown = Math.ceil((this.net.pushReady - this.net.now()) / 1000)
    const pushLabel = cooldown > 0 ? 'Push ' + cooldown + 's' : 'Push'
    el('push').hidden = !push
    html('push', pushLabel)
    el('push').classList.toggle('ready', canPush(h.state) && cooldown <= 0)
    el('airhelp').hidden = h.state !== State.AIR || !!b.uberId
    if (!el('airhelp').hidden)
      html(
        'airhelp',
        mobile
          ? 'Pad · spin / flip &nbsp; Grab' + (b.tier ? ' &nbsp; Uber' : '')
          : 'A/D spin · W/S flip · Q/E roll · J grab · K stall' + (b.tier ? ' · U Uber' : ''),
      )
    html(
      'peak',
      'P' +
        p.number +
        ' · ' +
        Math.round(ELEVATION + h.py).toLocaleString() +
        ' m<span>❄ ' +
        b.flakes +
        ' / 120</span>' +
        fmt(elapsed) +
        '<b class="banked">' +
        points(b.score) +
        ' pts</b>',
    )
    ;(el('progress').firstElementChild as HTMLElement).style.width = h.progress * 100 + '%'
    html(
      'speed',
      '<b>' +
        Math.round(h.speed * 3.6) +
        '</b> KM/H &nbsp; ' +
        Math.round(h.speed * 2.237) +
        ' MPH<small>' +
        s.name +
        ' · ' +
        s.tag +
        '</small>',
    )
    const color = ['#ff494d', '#fbe943', '#ff9028', '#42e0ff'][b.tier]
    html(
      'boost',
      '<span style="color:' +
        color +
        '">' +
        ['Boost', 'Uber I', 'Uber II', 'Super Uber'][b.tier] +
        '</span> &nbsp; ' +
        Math.floor(b.charge) +
        '%<div class="coil">' +
        Array.from(
          { length: 20 },
          (_, i) => '<i style="background:' + (i * 5 < b.charge ? color : '#ffffff30') + '"></i>',
        ).join('') +
        '</div>',
    )
    document.querySelector('[data-pad=uber]')!.classList.toggle('lit', b.tier > 0)
    html(
      'combo',
      count
        ? ''
        : (b.labelTime > 0 ? '<small>' + b.label + '</small><br>' : '') +
            (b.combo > 0 || b.mult > 1
              ? points(b.combo) +
                ' <span class="acid">×' +
                b.mult +
                '</span><div class="grace"><i style="width:' +
                Math.max(0, b.grace) * 50 +
                '%"></i></div>'
              : ''),
    )
    const left = r ? Math.ceil((r.deadline - this.net.now()) / 1000) : 0
    html(
      'standings',
      r
        ? '<div class="label">' +
            r.options.mode +
            ' · ' +
            this.net.rtt +
            ' ms' +
            (push && !mobile ? ' · F ' + pushLabel : '') +
            (left <= 45 ? ' · ' + Math.max(0, left) + 's' : '') +
            '</div>' +
            order(r)
              .map((p, i) =>
                item(
                  '<span ' +
                    (p.id === this.net.id ? 'class="acid"' : '') +
                    '>' +
                    (i + 1) +
                    ' &nbsp; ' +
                    p.name +
                    '</span>',
                  r.options.mode === 'Race'
                    ? p.finishMs
                      ? fmt(p.finishMs)
                      : Math.floor(p.progress * 100) + '%'
                    : points(p.score),
                ),
              )
              .join('')
        : '',
    )
    el('spectate').hidden = h.state !== State.FINISHED || !r
    if (!el('spectate').hidden)
      html(
        'spectate',
        btn('left', '‹') +
          ' Following ' +
          (r?.players.find((v) => v.id === follow)?.name || '…') +
          btn('right', '›'),
      )
  }
}
