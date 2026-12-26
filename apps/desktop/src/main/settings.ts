import { randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { isValidRoom } from '@pentecost/protocol'
import type { Settings } from '../shared/ipc.ts'

export function defaultSettings(): Settings {
  return {
    church: 'Our Church',
    title: 'Sunday Service',
    source: 'en',
    languages: ['ar', 'pl'],
    mode: 'local',
    relayUrl: '',
    localPort: 8787,
    room: newRoomId('church'),
    key: randomBytes(24).toString('hex'),
    // Until a key is added, the demo sermon still plays with its prepared translations.
    provider: 'google',
    model: '',
    ollamaUrl: 'http://127.0.0.1:11434',
    keep: [],
    audioDevice: '',
    boostChurchWords: true,
  }
}

/** e.g. "grace-chapel-k3p9": readable, and hard enough to guess. */
export function newRoomId(name: string): string {
  const slug =
    name
      .toLowerCase()
      .normalize('NFKD')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 30) || 'church'
  const alphabet = 'abcdefghjkmnpqrstuvwxyz23456789'
  const suffix = Array.from(randomBytes(4), (b) => alphabet[b % alphabet.length]).join('')
  return `${slug}-${suffix}`
}

export class SettingsStore {
  value: Settings

  constructor(private readonly file: string) {
    this.value = this.load()
  }

  update(patch: Partial<Settings>): Settings {
    const next = { ...this.value, ...patch }
    // The room and key identify this church; they never come from the window.
    next.room = this.value.room
    next.key = this.value.key
    next.languages = [...new Set(next.languages)]
    next.keep = [...new Set(next.keep.map((k) => k.trim()).filter(Boolean))]
    next.localPort = Number.isInteger(next.localPort) && next.localPort > 0 && next.localPort < 65536 ? next.localPort : 8787
    this.value = next
    this.save()
    return next
  }

  private load(): Settings {
    const defaults = defaultSettings()
    try {
      if (existsSync(this.file)) {
        const saved = JSON.parse(readFileSync(this.file, 'utf8')) as Partial<Settings>
        const merged = { ...defaults, ...saved }
        if (!isValidRoom(merged.room) || typeof merged.key !== 'string' || merged.key.length < 16) {
          merged.room = defaults.room
          merged.key = defaults.key
        }
        return merged
      }
    } catch (error) {
      console.warn('could not read settings, using defaults:', error)
    }
    this.value = defaults
    this.save()
    return defaults
  }

  private save(): void {
    mkdirSync(dirname(this.file), { recursive: true })
    writeFileSync(this.file, JSON.stringify(this.value, null, 2), { mode: 0o600 })
  }
}
