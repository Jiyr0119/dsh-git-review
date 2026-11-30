import { cleanup } from '@testing-library/react'
import { afterEach } from 'vitest'

// `globals` is off on purpose (explicit imports keep tests readable), which also means
// Testing Library cannot register its automatic cleanup. Do it here once.
afterEach(() => { cleanup() })
