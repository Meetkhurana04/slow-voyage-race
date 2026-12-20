import { createFileRoute } from '@tanstack/react-router'
import { Drive } from '../Drive'

export const Route = createFileRoute('/race')({ component: () => <Drive race /> })
