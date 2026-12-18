import fs from 'node:fs';
import path from 'node:path';

interface LocalStateFile {
  os_crypt?: {
    encrypted_key?: string;
    [key: string]: unknown;
  };
  [key: string]: unknown;
}

interface SettingsFile {
  profiles?: Array<{
    apiKey?: string;
    [key: string]: unknown;
  }>;
  [key: string]: unknown;
}

function readJsonFile<T>(filePath: string): T | null {
  try {
    if (!fs.existsSync(filePath)) return null;
    const raw = fs.readFileSync(filePath, 'utf8');
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

function getEncryptedKeys(settings: SettingsFile | null): Set<string> {
  const keys = new Set<string>();
  if (!settings || !Array.isArray(settings.profiles)) return keys;
  for (const profile of settings.profiles) {
    if (typeof profile.apiKey === 'string' && profile.apiKey.startsWith('enc:')) {
      keys.add(profile.apiKey);
    }
  }
  return keys;
}

/**
 * Ensures Chromium's OSCrypt master key in `<userDataDir>/Local State` matches
 * legacy `%APPDATA%/anddy/Local State` so Electron `safeStorage.decryptString()`
 * can decrypt API keys migrated from the pre-rename `anddy` app folder.
 *
 * Must be called BEFORE `app.whenReady()` so Chromium initializes OSCrypt with
 * the migrated key.
 */
export function migrateLegacyLocalStateSync(userDataDir: string): boolean {
  try {
    const legacyUserDataDir = path.resolve(userDataDir, '..', 'anddy');
    if (path.resolve(legacyUserDataDir).toLowerCase() === path.resolve(userDataDir).toLowerCase()) {
      return false;
    }

    const legacyLocalStatePath = path.join(legacyUserDataDir, 'Local State');
    if (!fs.existsSync(legacyLocalStatePath)) {
      return false;
    }

    const legacyLocalState = readJsonFile<LocalStateFile>(legacyLocalStatePath);
    const legacyKey = legacyLocalState?.os_crypt?.encrypted_key;
    if (typeof legacyKey !== 'string' || !legacyKey.trim()) {
      return false;
    }

    const newLocalStatePath = path.join(userDataDir, 'Local State');
    const legacySettingsPath = path.join(legacyUserDataDir, 'anddy', 'settings.json');
    const newSettingsPath = path.join(userDataDir, 'andy', 'settings.json');

    // Case A: fresh migration — copy Local State directly before Chromium creates a new key.
    if (!fs.existsSync(newLocalStatePath)) {
      fs.mkdirSync(userDataDir, { recursive: true });
      fs.copyFileSync(legacyLocalStatePath, newLocalStatePath);
      return true;
    }

    // Case B: self-healing already-affected v0.5.1 installs where settings.json
    // was copied with legacy `enc:` ciphertexts while a mismatched Local State was created.
    const newLocalState = readJsonFile<LocalStateFile>(newLocalStatePath);
    if (!newLocalState) {
      return false;
    }

    const currentKey = newLocalState.os_crypt?.encrypted_key;
    if (currentKey === legacyKey) {
      return false;
    }

    const legacyEncKeys = getEncryptedKeys(readJsonFile<SettingsFile>(legacySettingsPath));
    if (legacyEncKeys.size === 0) {
      return false;
    }

    const newSettingsExists = fs.existsSync(newSettingsPath);
    let shouldHeal = !newSettingsExists;

    if (!shouldHeal) {
      const newEncKeys = getEncryptedKeys(readJsonFile<SettingsFile>(newSettingsPath));
      for (const encKey of newEncKeys) {
        if (legacyEncKeys.has(encKey)) {
          shouldHeal = true;
          break;
        }
      }
    }

    if (!shouldHeal) {
      return false;
    }

    const updated: LocalStateFile = {
      ...newLocalState,
      os_crypt: {
        ...(newLocalState.os_crypt ?? {}),
        encrypted_key: legacyKey,
      },
    };
    fs.writeFileSync(newLocalStatePath, JSON.stringify(updated), 'utf8');
    return true;
  } catch {
    return false;
  }
}
