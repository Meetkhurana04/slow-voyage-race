import { createFileRoute } from '@tanstack/react-router'
import { RaceMode } from '../components/RacePanel'
import { Drive } from '../Drive'
import raceStyles from '../race.css?url'

export const Route = createFileRoute('/race')({
  head: () => ({ links: [{ rel: 'stylesheet', href: raceStyles }] }),
  component: () => (
    <Drive
      remember={false}
      extra={(drive) => (
        <RaceMode
          engine={drive.engine}
          ready={drive.ready}
          settings={drive.settings}
          apply={drive.apply}
          start={() => drive.start()}
          setHelp={drive.setHelp}
          chooseCar={() => {
            drive.setTab('vehicle')
            drive.setPanel(true)
          }}
        />
      )}
    />
  ),
})
