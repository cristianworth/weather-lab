import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import App from './App'
import * as weather from './lib/weather'
import { makeApiForecast, makeDstForecast } from './test/fixtures'

vi.mock('./lib/weather', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./lib/weather')>()
  return { ...actual, getForecast: vi.fn(), searchLocations: vi.fn() }
})

beforeEach(() => {
  vi.mocked(weather.getForecast).mockResolvedValue(
    weather.parseForecast(makeApiForecast()),
  )
  vi.mocked(weather.searchLocations).mockResolvedValue([])
})

describe('weather dashboard', () => {
  it('loads the dashboard, switches days, changes units and explores rain', async () => {
    const user = userEvent.setup()
    render(<App />)
    await screen.findByRole('region', { name: 'Condições atuais' })
    expect(
      screen.getByRole('heading', { name: /O tempo, de perto/ }),
    ).toBeVisible()
    const current = screen.getByRole('region', { name: 'Condições atuais' })
    expect(within(current).getByText('24°')).toBeVisible()
    await user.click(screen.getByRole('button', { name: '°F' }))
    expect(within(current).getByText('75°')).toBeVisible()
    await user.click(screen.getByRole('button', { name: /^Amanhã,/ }))
    expect(screen.getByRole('button', { name: /^Amanhã,/ })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
    await user.click(screen.getByRole('button', { name: 'Chuva' }))
    expect(
      screen.getByText('Chuva acumulada na hora anterior (mm)'),
    ).toBeVisible()
    await user.click(screen.getByText('Ver dados e entender as medidas'))
    const table = screen.getByRole('table')
    expect(within(table).getAllByRole('row')).toHaveLength(25)
  })

  it('selects every civil day through the Sydney fall transition', async () => {
    const forecast = weather.parseForecast(
      makeDstForecast('2026-04-03', 6, 'Australia/Sydney', 39600),
    )
    vi.mocked(weather.getForecast).mockResolvedValue(forecast)
    const user = userEvent.setup()
    render(<App />)
    const week = await screen.findByRole('region', {
      name: 'Previsão para sete dias',
    })
    const buttons = within(week).getAllByRole('button')
    expect(buttons).toHaveLength(6)
    for (const [index, button] of buttons.entries()) {
      await user.click(button)
      expect(button).toHaveAttribute('aria-pressed', 'true')
      expect(button).toHaveTextContent(
        `${String(index + 3).padStart(2, '0')}/04`,
      )
    }
    await user.click(buttons[2])
    expect(screen.getByText(/janela fixa de 24 horas/)).toBeVisible()
    expect(buttons[2]).toHaveTextContent('32°')
    await user.click(screen.getByText('Ver dados e entender as medidas'))
    expect(within(screen.getByRole('table')).getAllByRole('row')).toHaveLength(
      26,
    )
  })

  it('saves favorites, restores preferences after remount and removes a favorite', async () => {
    const user = userEvent.setup()
    const app = render(<App />)
    await screen.findByRole('region', { name: 'Condições atuais' })
    await user.click(screen.getByRole('button', { name: 'Salvar local' }))
    expect(
      JSON.parse(localStorage.getItem('weather-lab.favorites')!),
    ).toHaveLength(1)
    await user.click(screen.getByRole('button', { name: '°F' }))
    app.unmount()
    render(<App />)
    expect(screen.getByRole('button', { name: '°F' })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
    await user.click(screen.getByRole('button', { name: /Favoritos/ }))
    expect(screen.getByRole('heading', { name: 'São Paulo' })).toBeVisible()
    await user.click(
      screen.getByRole('button', { name: 'Remover São Paulo dos favoritos' }),
    )
    expect(screen.getByText('Nenhuma cidade salva ainda')).toBeVisible()
  })

  it('recovers after a service failure without displaying invented weather', async () => {
    vi.mocked(weather.getForecast).mockRejectedValueOnce(
      new Error('Conexão indisponível.'),
    )
    const user = userEvent.setup()
    render(<App />)
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Conexão indisponível.',
    )
    expect(
      screen.queryByRole('region', { name: 'Condições atuais' }),
    ).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Tentar novamente' }))
    expect(
      await screen.findByRole('region', { name: 'Condições atuais' }),
    ).toBeVisible()
  })

  it('supports keyboard city search and persists the selected location', async () => {
    const city: weather.Location = {
      id: 1,
      name: 'Curitiba',
      latitude: -25.42,
      longitude: -49.27,
      country: 'Brasil',
      countryCode: 'BR',
      region: 'Paraná',
    }
    vi.mocked(weather.searchLocations).mockResolvedValue([city])
    const user = userEvent.setup()
    render(<App />)
    await user.type(
      screen.getByRole('combobox', { name: 'Buscar cidade' }),
      'Curitiba',
    )
    await screen.findByRole('option')
    await user.keyboard('{ArrowDown}{Enter}')
    await screen.findByRole('heading', { name: 'Curitiba, BR' })
    expect(JSON.parse(localStorage.getItem('weather-lab.location')!).name).toBe(
      'Curitiba',
    )
    expect(screen.getByRole('combobox')).toHaveValue('')
  })

  it('survives invalid local data and a denied geolocation request while keeping search usable', async () => {
    localStorage.setItem('weather-lab.location', '{corrupt')
    const city: weather.Location = {
      id: 1,
      name: 'Curitiba',
      latitude: -25.42,
      longitude: -49.27,
      country: 'Brasil',
      countryCode: 'BR',
      region: 'Paraná',
    }
    vi.mocked(weather.searchLocations).mockResolvedValue([city])
    Object.defineProperty(navigator, 'geolocation', {
      configurable: true,
      value: {
        getCurrentPosition: vi.fn((_success, failure) => failure({ code: 1 })),
      },
    })
    const user = userEvent.setup()
    render(<App />)
    await screen.findByRole('region', { name: 'Condições atuais' })
    await user.click(
      screen.getByRole('button', { name: 'Usar minha localização' }),
    )
    expect(screen.getByRole('status')).toHaveTextContent(
      'A localização não foi permitida',
    )
    expect(screen.getByRole('heading', { name: 'São Paulo, BR' })).toBeVisible()

    await user.type(
      screen.getByRole('combobox', { name: 'Buscar cidade' }),
      'Curitiba',
    )
    await screen.findByRole('option')
    await user.keyboard('{ArrowDown}{Enter}')
    await screen.findByRole('heading', { name: 'Curitiba, BR' })
  })

  it('retries the same location search via keyboard after an error and preserves AbortController', async () => {
    const city: weather.Location = {
      id: 10,
      name: 'Florianópolis',
      latitude: -27.59,
      longitude: -48.54,
      country: 'Brasil',
      countryCode: 'BR',
      region: 'Santa Catarina',
    }
    vi.mocked(weather.searchLocations)
      .mockRejectedValueOnce(new Error('Falha temporária na busca.'))
      .mockResolvedValueOnce([city])
    const user = userEvent.setup()
    render(<App />)
    const combobox = screen.getByRole('combobox', { name: 'Buscar cidade' })
    await user.type(combobox, 'Florianópolis')

    const retryButton = await screen.findByRole('button', {
      name: 'Tentar novamente',
    })
    expect(screen.getByText('Falha temporária na busca.')).toBeVisible()
    expect(combobox).toHaveValue('Florianópolis')

    await user.tab()
    expect(screen.getByRole('button', { name: 'Limpar busca' })).toHaveFocus()
    await user.tab()
    expect(retryButton).toHaveFocus()

    await user.keyboard('{Enter}')
    expect(combobox).toHaveFocus()

    const option = await screen.findByRole('option')
    expect(option).toHaveTextContent('Florianópolis')
    expect(option).toHaveTextContent('Santa Catarina, Brasil')
    expect(vi.mocked(weather.searchLocations)).toHaveBeenCalledTimes(2)
    expect(vi.mocked(weather.searchLocations).mock.calls[0]?.[0]).toBe(
      'Florianópolis',
    )
    expect(vi.mocked(weather.searchLocations).mock.calls[1]?.[0]).toBe(
      'Florianópolis',
    )
    expect(
      vi.mocked(weather.searchLocations).mock.calls[0]?.[1],
    ).toBeInstanceOf(AbortSignal)
    expect(
      vi.mocked(weather.searchLocations).mock.calls[1]?.[1],
    ).toBeInstanceOf(AbortSignal)
    expect(vi.mocked(weather.searchLocations).mock.calls[1]?.[1]).not.toBe(
      vi.mocked(weather.searchLocations).mock.calls[0]?.[1],
    )

    await user.keyboard('{ArrowDown}{Enter}')
    await screen.findByRole('heading', { name: 'Florianópolis, BR' })
  })

  it('ignores aborted and out-of-order location search responses', async () => {
    let resolveFirst!: (value: weather.Location[]) => void
    let firstSignal!: AbortSignal
    const latestCity: weather.Location = {
      id: 11,
      name: 'Curitiba',
      latitude: -25.42,
      longitude: -49.27,
      country: 'Brasil',
      countryCode: 'BR',
      region: 'Paraná',
    }
    const staleCity: weather.Location = {
      id: 12,
      name: 'Cuiabá',
      latitude: -15.6,
      longitude: -56.1,
      country: 'Brasil',
      countryCode: 'BR',
      region: 'Mato Grosso',
    }
    vi.mocked(weather.searchLocations)
      .mockImplementationOnce((_query, signal) => {
        firstSignal = signal!
        return new Promise((resolve) => {
          resolveFirst = resolve
        })
      })
      .mockResolvedValueOnce([latestCity])

    const user = userEvent.setup()
    render(<App />)
    const combobox = screen.getByRole('combobox', { name: 'Buscar cidade' })
    await user.type(combobox, 'Cu')
    await waitFor(() =>
      expect(vi.mocked(weather.searchLocations)).toHaveBeenCalledTimes(1),
    )

    await user.type(combobox, 'ritiba')
    expect(firstSignal.aborted).toBe(true)

    const option = await screen.findByRole('option')
    expect(option).toHaveTextContent('Curitiba')

    await act(async () => {
      resolveFirst([staleCity])
      await Promise.resolve()
    })

    const options = screen.getAllByRole('option')
    expect(options).toHaveLength(1)
    expect(options[0]).toHaveTextContent('Curitiba')
    expect(screen.queryByText('Cuiabá')).not.toBeInTheDocument()
  })

  it('ignores a late geolocation success after manual city selection', async () => {
    let onSuccess!: PositionCallback
    Object.defineProperty(navigator, 'geolocation', {
      configurable: true,
      value: {
        getCurrentPosition: vi.fn((success) => {
          onSuccess = success
        }),
      },
    })
    const city: weather.Location = {
      id: 13,
      name: 'Curitiba',
      latitude: -25.42,
      longitude: -49.27,
      country: 'Brasil',
      countryCode: 'BR',
      region: 'Paraná',
    }
    vi.mocked(weather.searchLocations).mockResolvedValue([city])

    const user = userEvent.setup()
    render(<App />)
    await screen.findByRole('region', { name: 'Condições atuais' })
    await user.click(
      screen.getByRole('button', { name: 'Usar minha localização' }),
    )

    await user.type(
      screen.getByRole('combobox', { name: 'Buscar cidade' }),
      'Curitiba',
    )
    await screen.findByRole('option')
    await user.keyboard('{ArrowDown}{Enter}')
    await screen.findByRole('heading', { name: 'Curitiba, BR' })

    const forecastCallsBeforeLateGeo = vi.mocked(weather.getForecast).mock.calls
      .length
    onSuccess({
      coords: {
        latitude: -30.03,
        longitude: -51.23,
      },
    } as GeolocationPosition)

    await waitFor(() =>
      expect(
        screen.getByRole('heading', { name: 'Curitiba, BR' }),
      ).toBeVisible(),
    )
    expect(
      screen.queryByRole('heading', { name: /Minha localização/ }),
    ).not.toBeInTheDocument()
    expect(vi.mocked(weather.getForecast)).toHaveBeenCalledTimes(
      forecastCallsBeforeLateGeo,
    )
  })

  it('ignores a late geolocation error after manual city selection', async () => {
    let onError!: PositionErrorCallback
    Object.defineProperty(navigator, 'geolocation', {
      configurable: true,
      value: {
        getCurrentPosition: vi.fn((_success, failure) => {
          onError = failure!
        }),
      },
    })
    const city: weather.Location = {
      id: 14,
      name: 'Recife',
      latitude: -8.05,
      longitude: -34.88,
      country: 'Brasil',
      countryCode: 'BR',
      region: 'Pernambuco',
    }
    vi.mocked(weather.searchLocations).mockResolvedValue([city])

    const user = userEvent.setup()
    render(<App />)
    await screen.findByRole('region', { name: 'Condições atuais' })
    await user.click(
      screen.getByRole('button', { name: 'Usar minha localização' }),
    )

    await user.type(
      screen.getByRole('combobox', { name: 'Buscar cidade' }),
      'Recife',
    )
    await screen.findByRole('option')
    await user.keyboard('{ArrowDown}{Enter}')
    await screen.findByRole('heading', { name: 'Recife, BR' })

    onError({ code: 2 } as GeolocationPositionError)

    await waitFor(() =>
      expect(screen.getByRole('heading', { name: 'Recife, BR' })).toBeVisible(),
    )
    expect(screen.queryByRole('status')).not.toBeInTheDocument()
  })

  it('ignores a superseded city response even if it finishes after the next request', async () => {
    let finishOld!: (value: weather.Forecast) => void
    vi.mocked(weather.getForecast).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finishOld = resolve
        }),
    )
    const city: weather.Location = {
      id: 2,
      name: 'Recife',
      latitude: -8.05,
      longitude: -34.88,
      country: 'Brasil',
    }
    vi.mocked(weather.searchLocations).mockResolvedValue([city])
    const user = userEvent.setup()
    render(<App />)
    await user.type(screen.getByRole('combobox'), 'Recife')
    await screen.findByRole('option')
    await user.keyboard('{ArrowDown}{Enter}')
    await screen.findByRole('region', { name: 'Condições atuais' })
    const old = weather.parseForecast(makeApiForecast())
    old.current.temperature = -99
    finishOld(old)
    await waitFor(() =>
      expect(screen.getByRole('heading', { name: 'Recife' })).toBeVisible(),
    )
    expect(screen.queryByText('-99°')).not.toBeInTheDocument()
  })

  it('supports graph keyboard exploration and dismisses the about dialog with Escape', async () => {
    const user = userEvent.setup()
    render(<App />)
    await screen.findByRole('region', { name: 'Condições atuais' })
    const chart = screen.getByRole('img', {
      name: /Temperatura ao longo do dia/,
    })
    fireEvent.focus(chart)
    fireEvent.keyDown(chart, { key: 'ArrowRight' })
    expect(screen.getByRole('status')).toHaveTextContent('01:00')
    await user.click(
      screen.getByRole('button', { name: 'Sobre o Weather Lab' }),
    )
    expect(screen.getByRole('dialog')).toBeVisible()
    await user.keyboard('{Escape}')
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })
})
