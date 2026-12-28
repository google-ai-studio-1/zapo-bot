import { createStore } from 'zapo-js'
import { createSqliteStore } from '@zapo-js/store-sqlite'

export function createAuthStore(path) {
  return createStore({
    backends: {
      sqlite: createSqliteStore({
        path,
        driver: 'auto',
        pragmas: { journal_mode: 'WAL', synchronous: 'FULL' }
      })
    },
    providers: {
      auth: 'sqlite',
      signal: 'sqlite',
      preKey: 'sqlite',
      session: 'sqlite',
      identity: 'sqlite',
      senderKey: 'sqlite',
      appState: 'sqlite',
      privacyToken: 'sqlite',
      messages: 'none',
      threads: 'none',
      contacts: 'sqlite'
    },
    cacheProviders: {
      messageSecret: 'sqlite'
    }
  })
}
