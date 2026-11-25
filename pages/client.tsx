import '@mantine/core/styles.css'
import '../util/i18n'
import { createRoot } from 'react-dom/client'
import { MantineProvider } from '@mantine/core'
import Home from './index'
import Incidents from './incidents'

const root = createRoot(document.getElementById('panel')!)
async function render() {
  try {
    const response = await fetch('/api/panel', { cache: 'no-store' })
    if (!response.ok) throw new Error()
    const props = (await response.json()) as React.ComponentProps<typeof Home>
    root.render(
      <MantineProvider defaultColorScheme="auto">
        {location.pathname === '/incidents' ? (
          <Incidents monitors={props.monitors} />
        ) : (
          <Home {...props} />
        )}
      </MantineProvider>
    )
  } catch {
    root.render(<p>Не удалось получить состояние монитора.</p>)
  }
}
void render()
setInterval(render, 60000)
