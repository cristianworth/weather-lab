import { describe, expect, it, vi } from 'vitest'
import { makeApiForecast, makeDstForecast } from '../test/fixtures'
import {
  dateKey,
  DEFAULT_LOCATION,
  getForecast,
  hoursForDay,
  isLocation,
  localTime,
  parseForecast,
  searchLocations,
  temperature,
  weatherDescription,
} from './weather'

describe('forecast contract', () => {
  it('keeps rain volume separate from precipitation probability and uses the city timezone', () => {
    const forecast = parseForecast(makeApiForecast())
    expect(forecast.hours).toHaveLength(168)
    expect(forecast.days).toHaveLength(7)
    expect(forecast.days[0]).toMatchObject({
      date: '2026-10-22',
      rain: 3,
      probability: 65,
    })
    expect(forecast.hours[15]).toMatchObject({ rain: 2, probability: 65 })
    expect(localTime(forecast.hours[0].time, forecast.timezone)).toBe('00:00')
  })

  it('preserves zero while retaining missing values instead of inventing dry weather', () => {
    const raw = makeApiForecast()
    ;(raw.hourly.rain as (number | null)[])[0] = null
    ;(raw.current as { temperature_2m: number | null }).temperature_2m = null
    const forecast = parseForecast(raw)
    expect(forecast.hours[0].rain).toBeNull()
    expect(forecast.hours[1].rain).toBe(0)
    expect(forecast.current.temperature).toBeNull()
    expect(temperature(null, 'celsius')).toBe('—')
  })

  it('rejects incomplete series and invalid timezones', () => {
    const raw = makeApiForecast()
    raw.hourly.rain.pop()
    expect(() => parseForecast(raw)).toThrow('incompleta')
    expect(() =>
      parseForecast({ ...makeApiForecast(), timezone: 'Invalid/Zone' }),
    ).toThrow('fuso horário')
  })

  it('groups a 23-hour daylight-saving day using the location timezone', () => {
    const start = Date.parse('2026-03-08T05:00:00Z') / 1000
    const forecast = parseForecast(makeApiForecast())
    forecast.timezone = 'America/New_York'
    forecast.hours = Array.from({ length: 48 }, (_, index) => ({
      time: start + index * 3600,
      temperature: 20,
      rain: 0,
      probability: 0,
      code: 0,
    }))
    expect(hoursForDay(forecast, '2026-03-08')).toHaveLength(23)
    expect(
      dateKey(Date.parse('2026-10-22T01:00:00Z') / 1000, 'America/Sao_Paulo'),
    ).toBe('2026-10-21')
  })

  it.each([
    ['2026-10-01', 7, 'Australia/Sydney', 39600, '2026-10-04', 23],
    ['2026-04-03', 6, 'Australia/Sydney', 39600, '2026-04-05', 25],
    ['2026-10-30', 6, 'America/New_York', -18000, '2026-11-01', 25],
  ])(
    'preserves civil dates and provider aggregates across DST %s',
    (start, count, zone, offset, transition, hours) => {
      const forecast = parseForecast(
        makeDstForecast(start, count, zone, offset),
      )
      const expected = Array.from({ length: count }, (_, i) =>
        new Date(Date.parse(`${start}T00:00:00Z`) + i * 86400000)
          .toISOString()
          .slice(0, 10),
      )
      expect(forecast.days.map((day) => day.date)).toEqual(expected)
      expect(hoursForDay(forecast, transition)).toHaveLength(hours)
      const index = expected.indexOf(transition)
      expect(forecast.days[index]).toMatchObject({
        min: 10 + index,
        max: 30 + index,
        rain: 3,
        aggregateWindowDiffers: true,
      })
    },
  )

  it('handles a missing offset safely and rejects inconsistent daily dates', () => {
    const raw = makeApiForecast()
    const { utc_offset_seconds: _offset, ...legacy } = raw
    expect(parseForecast(legacy).days[0].date).toBe('2026-10-22')
    raw.daily.time[1] = raw.daily.time[0]
    expect(() => parseForecast(raw)).toThrow('inconsistentes')
  })

  it('converts units without changing the stored Celsius values', () => {
    expect(temperature(0, 'fahrenheit', true)).toBe('32°F')
    expect(temperature(-10, 'celsius', true)).toBe('-10°C')
    expect(weatherDescription(99).kind).toBe('storm')
    expect(weatherDescription(999).label).toBe('Condição indisponível')
  })

  it('limits location text fields while accepting boundary lengths', () => {
    const limits = { name: 120, country: 100, region: 100, countryCode: 100 }
    for (const [field, limit] of Object.entries(limits)) {
      expect(
        isLocation({ ...DEFAULT_LOCATION, [field]: 'a'.repeat(limit) }),
      ).toBe(true)
      expect(
        isLocation({ ...DEFAULT_LOCATION, [field]: 'a'.repeat(limit + 1) }),
      ).toBe(false)
    }
    expect(isLocation({ ...DEFAULT_LOCATION, region: 123 })).toBe(false)
  })

  it('rejects corrupted or out-of-range persisted locations', () => {
    expect(isLocation({ ...DEFAULT_LOCATION, latitude: 120 })).toBe(false)
    expect(isLocation({ ...DEFAULT_LOCATION, longitude: NaN })).toBe(false)
    expect(isLocation(DEFAULT_LOCATION)).toBe(true)
  })
})

describe('weather requests', () => {
  it('handles an omitted results property as an empty search', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({ generationtime_ms: 1 }),
      }),
    )
    expect(await searchLocations('notfound')).toEqual([])
  })

  it('skips malformed search items and uses deterministic IDs for missing or non-finite IDs', async () => {
    const city = {
      name: 'City',
      latitude: 12.34567,
      longitude: -45.67891,
      country: 'Country',
    }
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({
          results: [
            null,
            city,
            [],
            42,
            { ...city, id: 123 },
            { ...city, id: Infinity },
            { ...city, latitude: null },
          ],
        }),
      }),
    )
    const results = await searchLocations('city')
    expect(results.map((item) => item.id)).toEqual([
      '12.3457,-45.6789',
      123,
      '12.3457,-45.6789',
    ])
    expect(results.every((item) => item.id !== '')).toBe(true)
  })

  it('trims and limits the search query before sending it', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue({ ok: true, json: async () => ({}) })
    vi.stubGlobal('fetch', fetchMock)
    await searchLocations(`  ${'a'.repeat(110)}  `)
    expect(new URL(fetchMock.mock.calls[0][0]).searchParams.get('name')).toBe(
      'a'.repeat(100),
    )
  })

  it('distinguishes rate limiting from an empty forecast', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({ ok: false, status: 429 }),
    )
    await expect(getForecast(DEFAULT_LOCATION)).rejects.toThrow(
      'muitas consultas',
    )
  })

  it('requests explicit units and Unix timestamps without an API key', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue({ ok: true, json: async () => makeApiForecast() })
    vi.stubGlobal('fetch', fetchMock)
    await getForecast(DEFAULT_LOCATION)
    const url = new URL(fetchMock.mock.calls[0][0])
    expect(url.searchParams.get('timeformat')).toBe('unixtime')
    expect(url.searchParams.get('temperature_unit')).toBe('celsius')
    expect(url.searchParams.get('forecast_days')).toBe('7')
    expect(url.searchParams.has('apikey')).toBe(false)
  })
})
