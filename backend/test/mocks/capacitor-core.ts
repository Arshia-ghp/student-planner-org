import { vi } from 'vitest'

export let mockPlatform: 'web' | 'android' = 'web'
export let mockStoredValue: string | null = null

export const mockNativeStore = {
  getSession: vi.fn(async () => ({ value: mockStoredValue })),
  setSession: vi.fn(async (options: { value: string }) => {
    mockStoredValue = options.value
  }),
  clearSession: vi.fn(async () => {
    mockStoredValue = null
  })
}

export const Capacitor = {
  isNativePlatform: () => mockPlatform !== 'web',
  getPlatform: () => mockPlatform
}

export function registerPlugin<T>(_name: string): T {
  return mockNativeStore as T
}

export function setMockPlatform(platform: 'web' | 'android'): void {
  mockPlatform = platform
}

export function resetCapacitorMock(): void {
  mockPlatform = 'web'
  mockStoredValue = null
  mockNativeStore.getSession.mockReset()
  mockNativeStore.getSession.mockImplementation(async () => ({ value: mockStoredValue }))
  mockNativeStore.setSession.mockReset()
  mockNativeStore.setSession.mockImplementation(async options => {
    mockStoredValue = options.value
  })
  mockNativeStore.clearSession.mockReset()
  mockNativeStore.clearSession.mockImplementation(async () => {
    mockStoredValue = null
  })
}
