import { safeStorage } from 'electron'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import type { ProviderId } from '../shared/ipc.ts'

interface StoredSecret {
  /** base64 of the encrypted key, or of the plain key when the OS offers no encryption. */
  value: string
  encrypted: boolean
}

/**
 * API keys, encrypted with the operating system's keychain (Keychain on macOS, DPAPI on
 * Windows, the secret service on Linux). Keys never go to the window, only whether one is set.
 */
export class SecretStore {
  private data: Partial<Record<ProviderId, StoredSecret>> = {}

  constructor(private readonly file: string) {
    try {
      if (existsSync(file)) this.data = JSON.parse(readFileSync(file, 'utf8'))
    } catch (error) {
      console.warn('could not read stored keys:', error)
    }
  }

  get(provider: ProviderId): string | null {
    const s = this.data[provider]
    if (!s) return null
    try {
      const bytes = Buffer.from(s.value, 'base64')
      return s.encrypted ? safeStorage.decryptString(bytes) : bytes.toString('utf8')
    } catch {
      return null // e.g. the keychain entry changed; the church enters the key again
    }
  }

  has(provider: ProviderId): boolean {
    return this.get(provider) !== null
  }

  /** Whether keys are protected by the OS. When false, they are only as safe as this user's files. */
  get encrypted(): boolean {
    return safeStorage.isEncryptionAvailable()
  }

  set(provider: ProviderId, key: string): void {
    const encrypted = safeStorage.isEncryptionAvailable()
    const value = encrypted ? safeStorage.encryptString(key).toString('base64') : Buffer.from(key, 'utf8').toString('base64')
    this.data[provider] = { value, encrypted }
    this.save()
  }

  delete(provider: ProviderId): void {
    delete this.data[provider]
    this.save()
  }

  private save(): void {
    mkdirSync(dirname(this.file), { recursive: true })
    writeFileSync(this.file, JSON.stringify(this.data, null, 2), { mode: 0o600 })
  }
}
