import { Bot, Car, Copy, Flag, LogOut, RotateCcw, Square, Users, X } from 'lucide-react'
import { type RefObject, useEffect, useState } from 'react'
import { bodyFor } from '../game/car-bodies'
import { cityTrack } from '../game/city/city'
import type { RoadEngine } from '../game/engine'
import { type Difficulty, difficulties } from '../game/race-ai'
import type { Look } from '../game/rival'
import { vehicleNames } from '../game/vehicles'
import type { Settings } from '../game/world'
import { type RaceClient, raceLengths, useRace } from '../race'
import { landscapes } from './options'

const carName = (look: Look | null) =>
  look ? (bodyFor(look)?.name ?? vehicleNames[look.vehicle]) : 'Choosing a car'

const clock = (seconds: number) => {
  const minutes = Math.floor(seconds / 60)
  return `${minutes}:${(seconds - minutes * 60).toFixed(2).padStart(5, '0')}`
}

const skillNames: Record<Difficulty, string> = { easy: 'Easy', normal: 'Normal', hard: 'Hard' }

const ordinal = (n: number) => `${n}${['st', 'nd', 'rd'][n - 1] ?? 'th'}`

export function RaceMode({
  engine,
  ready,
  settings,
  apply,
  start,
  setHelp,
  chooseCar,
}: {
  engine: RefObject<RoadEngine | null>
  ready: boolean
  settings: Settings
  apply: (changes: Partial<Settings>) => void
  start: () => void
  setHelp: (open: boolean) => void
  chooseCar: () => void
}) {
  const race = useRace(() => engine.current, settings, apply, start)
  const [open, setOpen] = useState(false)
  useEffect(() => {
    if (ready) setOpen(true)
  }, [ready])
  useEffect(() => {
    if (race.phase !== 'countdown') return
    setOpen(false)
    setHelp(false)
  }, [race.phase, setHelp])
  return (
    <>
      <nav className="race-bar" aria-label="Race mode">
        <button type="button" disabled={!ready} onClick={() => setOpen(!open)}>
          <Flag size={15} /> Race lobby
        </button>
        {race.solo && race.phase !== 'lobby' && (
          <>
            <button type="button" onClick={() => race.restart()}>
              <RotateCcw size={15} /> Restart
            </button>
            <button
              type="button"
              onClick={() => {
                race.stop()
                setOpen(true)
              }}
            >
              <Square size={13} /> Stop race
            </button>
          </>
        )}
        <a href="/">Free drive</a>
        {race.start?.city && <small className="race-credit">© OpenStreetMap contributors</small>}
      </nav>
      <RacePanel
        race={race}
        open={open}
        setOpen={setOpen}
        settings={settings}
        chooseCar={chooseCar}
      />
    </>
  )
}

function RacePanel({
  race,
  open,
  setOpen,
  settings,
  chooseCar,
}: {
  race: RaceClient
  open: boolean
  setOpen: (open: boolean) => void
  settings: Settings
  chooseCar: () => void
}) {
  const [name, setName] = useState(() =>
    typeof localStorage === 'undefined' ? '' : (localStorage.getItem('race-name') ?? ''),
  )
  const [code, setCode] = useState('')
  const [reveal, setReveal] = useState(false)
  useEffect(() => {
    setReveal(false)
    if (race.phase !== 'finished') return
    const timer = setTimeout(() => setReveal(true), 3000)
    return () => clearTimeout(timer)
  }, [race.phase])
  const remember = () => {
    try {
      localStorage.setItem('race-name', name)
    } catch {}
    return name.trim() || 'Driver'
  }
  const start = race.start
  const standings = race.standings()
  const place = standings.findIndex((racer) => racer.id === race.me) + 1
  const mine = race.racers.get(race.me)
  const toGo = start && mine ? Math.max(0, start.s0 + start.length - mine.s) : 0
  const units = settings.units === 'km' ? 1000 : 1609.34
  const showHud = race.phase !== 'lobby' && start
  const allDone = standings.length > 0 && standings.every((racer) => racer.time !== null)
  return (
    <>
      {showHud && (
        <div className="race-hud" role="status">
          <span className="race-place">
            {ordinal(place || 1)}
            <small>/{standings.length}</small>
          </span>
          <span className="race-clock">{clock(race.elapsed())}</span>
          <span className="race-left">
            {(toGo / units).toFixed(2)} {settings.units === 'km' ? 'km' : 'mi'} to go
          </span>
          <ol className="race-board">
            {standings.map((racer, index) => (
              <li key={racer.id} className={racer.id === race.me ? 'me' : ''}>
                <b>{index + 1}</b> {racer.name}
                <span>{racer.time !== null ? clock(racer.time) : ''}</span>
              </li>
            ))}
          </ol>
        </div>
      )}
      {race.phase === 'countdown' && (
        <div className="race-countdown" aria-live="assertive">
          {Math.max(1, Math.ceil((race.goAt - performance.now()) / 1000))}
        </div>
      )}
      {race.phase === 'finished' && reveal && (
        <section className="race-results" aria-label="Race results">
          <span className="eyebrow">{allDone ? 'RACE OVER' : 'YOU FINISHED'}</span>
          <h2>{ordinal(place || 1)} place</h2>
          <ol>
            {standings.map((racer, index) => (
              <li key={racer.id} className={racer.id === race.me ? 'me' : ''}>
                <b>{index + 1}</b>
                <span>{racer.name}</span>
                <small>{carName(racer.look)}</small>
                <em>{racer.time !== null ? clock(racer.time) : 'racing...'}</em>
              </li>
            ))}
          </ol>
          <div className="race-actions">
            {race.isHost ? (
              <button type="button" className="primary-button" onClick={() => race.launch()}>
                <Flag size={16} /> Race again
              </button>
            ) : (
              <p>Waiting for the host to start the next race.</p>
            )}
            <button type="button" className="text-button" onClick={() => setOpen(true)}>
              Lobby
            </button>
          </div>
        </section>
      )}
      {open && (
        <aside className="race-panel" aria-label="Online race">
          <header>
            <div>
              <span className="eyebrow">ONLINE RACE</span>
              <h2>Race a friend</h2>
            </div>
            <button
              type="button"
              className="race-close"
              aria-label="Close"
              onClick={() => setOpen(false)}
            >
              <X size={18} />
            </button>
          </header>
          {race.error && <p className="race-error">{race.error}</p>}
          {!race.inRoom ? (
            <div className="race-body">
              <label>
                Your name
                <input
                  value={name}
                  maxLength={16}
                  placeholder="Driver"
                  onChange={(event) => setName(event.target.value)}
                />
              </label>
              <button
                type="button"
                className="primary-button"
                disabled={race.status === 'connecting'}
                onClick={() => race.create(remember())}
              >
                <Flag size={16} /> Create a room
              </button>
              <button
                type="button"
                className="text-button"
                onClick={() => race.practice(remember())}
              >
                <Bot size={15} /> Race the AI (no friend needed)
              </button>
              <div className="race-or">or join a friend's room</div>
              <div className="race-join">
                <input
                  value={code}
                  maxLength={4}
                  placeholder="CODE"
                  onChange={(event) => setCode(event.target.value.toUpperCase())}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter' && code.length === 4) race.join(code, remember())
                  }}
                />
                <button
                  type="button"
                  className="primary-button"
                  disabled={code.length !== 4 || race.status === 'connecting'}
                  onClick={() => race.join(code, remember())}
                >
                  Join
                </button>
              </div>
            </div>
          ) : (
            <div className="race-body">
              {race.solo ? (
                <div className="race-code">
                  <span>Practice against the AI</span>
                </div>
              ) : (
                <div className="race-code">
                  <span>Room code</span>
                  <strong>{race.code}</strong>
                  <button
                    type="button"
                    aria-label="Copy room code"
                    onClick={() => void navigator.clipboard?.writeText(race.code)}
                  >
                    <Copy size={15} />
                  </button>
                </div>
              )}
              <h3>
                <Users size={15} /> Drivers {race.racers.size}/4
              </h3>
              {race.solo && (
                <div className="race-options">
                  {[1, 2, 3].map((count) => (
                    <button
                      key={count}
                      type="button"
                      className={race.racers.size - 1 === count ? 'selected' : ''}
                      onClick={() => race.practice(race.name, count)}
                    >
                      {count} AI
                    </button>
                  ))}
                </div>
              )}
              {race.solo && (
                <>
                  <h3>AI skill</h3>
                  <div className="race-options">
                    {difficulties.map((level) => (
                      <button
                        key={level}
                        type="button"
                        className={race.difficulty === level ? 'selected' : ''}
                        onClick={() => race.setDifficulty(level)}
                      >
                        {skillNames[level]}
                      </button>
                    ))}
                  </div>
                </>
              )}
              <ul className="race-drivers">
                {[...race.racers.values()].map((racer) => (
                  <li key={racer.id}>
                    <b>
                      {racer.name}
                      {racer.id === race.me && ' (you)'}
                      {racer.id === race.host && ' · host'}
                    </b>
                    <small>{carName(racer.look)}</small>
                  </li>
                ))}
              </ul>
              <button type="button" className="text-button" onClick={chooseCar}>
                <Car size={15} /> Choose your car
              </button>
              <h3>Track</h3>
              <div className="race-options">
                {landscapes.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    disabled={!race.isHost}
                    className={!race.city && race.landscape === item.id ? 'selected' : ''}
                    onClick={() => race.setTrack(race.length, item.id)}
                  >
                    {item.title}
                  </button>
                ))}
              </div>
              <h3>Real city</h3>
              <div className="race-options">
                <button
                  type="button"
                  disabled={!race.isHost}
                  className={race.city === 'cyberhub' ? 'selected' : ''}
                  onClick={() => race.setTrack(race.length, race.landscape, 'cyberhub')}
                >
                  Gurugram · Cyber Hub
                </button>
              </div>
              <h3>Distance</h3>
              <div className="race-options">
                {raceLengths.map((length) => (
                  <button
                    key={length}
                    type="button"
                    disabled={!race.isHost}
                    className={!race.city && race.length === length ? 'selected' : ''}
                    onClick={() => race.setTrack(length, race.landscape)}
                  >
                    {length / 1000} km
                  </button>
                ))}
              </div>
              {race.isHost ? (
                <button
                  type="button"
                  className="primary-button"
                  disabled={!!race.city && !cityTrack(race.city)}
                  onClick={() => {
                    race.launch()
                    setOpen(false)
                  }}
                >
                  <Flag size={16} /> {race.racers.size < 2 ? 'Start solo test' : 'Start the race'}
                </button>
              ) : (
                <p className="race-wait">The host starts the race. Pick your car meanwhile.</p>
              )}
              <button type="button" className="text-button" onClick={() => race.leave()}>
                <LogOut size={15} /> Leave room
              </button>
            </div>
          )}
        </aside>
      )}
    </>
  )
}
