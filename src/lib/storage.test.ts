import { act, renderHook } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { useStoredState } from './storage'

const isString = (value: unknown): value is string => typeof value === 'string'

describe('useStoredState', () => {
  it('reads a valid stored value from localStorage', () => {
    localStorage.setItem('unit', JSON.stringify('fahrenheit'))
    const { result } = renderHook(() =>
      useStoredState('unit', 'celsius', isString),
    )
    expect(result.current[0]).toBe('fahrenheit')
  })

  it('falls back when stored JSON is corrupted', () => {
    localStorage.setItem('unit', '{invalid-json')
    const { result } = renderHook(() =>
      useStoredState('unit', 'celsius', isString),
    )
    expect(result.current[0]).toBe('celsius')
  })

  it('falls back when stored value fails validation', () => {
    localStorage.setItem('unit', JSON.stringify(42))
    const { result } = renderHook(() =>
      useStoredState('unit', 'celsius', isString),
    )
    expect(result.current[0]).toBe('celsius')
  })

  it('handles localStorage getItem and setItem errors without throwing', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('SecurityError')
    })
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('QuotaExceededError')
    })

    const { result } = renderHook(() =>
      useStoredState('unit', 'celsius', isString),
    )
    expect(result.current[0]).toBe('celsius')

    act(() => {
      result.current[1]('fahrenheit')
    })
    expect(result.current[0]).toBe('fahrenheit')
  })

  it('updates state and persists changes to localStorage', () => {
    const { result } = renderHook(() =>
      useStoredState('unit', 'celsius', isString),
    )

    act(() => {
      result.current[1]('fahrenheit')
    })

    expect(result.current[0]).toBe('fahrenheit')
    expect(localStorage.getItem('unit')).toBe(JSON.stringify('fahrenheit'))
  })
})
