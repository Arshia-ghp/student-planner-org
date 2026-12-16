import { describe, expect, it } from 'vitest'
import { getTaskDueAt } from '../../src/taskTime.js'

describe('shared task deadline resolution', () => {
  it('prefers a valid numeric dueAt timestamp', () => {
    const expected = new Date(2026, 11, 16, 17, 30).getTime()
    expect(getTaskDueAt({ dueAt: expected, due: '2026-12-16', dueTime: '09:00' })).toBe(expected)
  })

  it('accepts numeric-string and ISO dueAt values from older data', () => {
    const expected = new Date(2026, 11, 16, 17, 30).getTime()
    expect(getTaskDueAt({ dueAt: String(expected) })).toBe(expected)
    expect(getTaskDueAt({ dueAt: new Date(expected).toISOString() })).toBe(expected)
  })

  it('falls back to the calendar date and local time for older tasks', () => {
    const expected = new Date(2026, 11, 16, 8, 45).getTime()
    expect(getTaskDueAt({ due: '2026-12-16', dueTime: '08:45' })).toBe(expected)
  })

  it('uses the end of the selected day when no time was entered', () => {
    const expected = new Date(2026, 11, 16, 23, 59).getTime()
    expect(getTaskDueAt({ due: '2026-12-16' })).toBe(expected)
  })

  it('falls back to legacy due fields when dueAt is malformed', () => {
    const expected = new Date(2026, 11, 16, 8, 45).getTime()
    expect(getTaskDueAt({ dueAt: 0, due: '2026-12-16', dueTime: '08:45' })).toBe(expected)
    expect(getTaskDueAt({ dueAt: 'not-a-date', due: '2026-12-16', dueTime: '08:45' })).toBe(expected)
  })

  it('does not turn invalid numeric strings or invalid calendar dates into false deadlines', () => {
    expect(getTaskDueAt({ dueAt: '0' })).toBeUndefined()
    expect(getTaskDueAt({ due: '2026-02-30', dueTime: '12:00' })).toBeUndefined()
    expect(getTaskDueAt({ due: '2026-12-16', dueTime: '29:99' })).toBeUndefined()
  })
})
