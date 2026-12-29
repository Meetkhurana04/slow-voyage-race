import { createFileRoute } from '@tanstack/react-router'
import { Flag } from 'lucide-react'
import { Drive } from '../Drive'

const raceEntry = {
  position: 'absolute',
  bottom: 24,
  left: '50%',
  transform: 'translateX(-50%)',
  zIndex: 5,
  display: 'flex',
  alignItems: 'center',
  gap: 8,
  padding: '10px 18px',
  borderRadius: 999,
  background: '#0d1411b8',
  backdropFilter: 'blur(12px)',
  color: '#fff',
  fontSize: 14,
  textDecoration: 'none',
} as const

export const Route = createFileRoute('/')({
  component: () => (
    <Drive
      extra={(drive) =>
        !drive.started && (
          <a href="/race" style={raceEntry}>
            <Flag size={15} /> Race a friend or the AI
          </a>
        )
      }
    />
  ),
})
