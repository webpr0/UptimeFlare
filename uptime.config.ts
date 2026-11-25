import type { WorkerConfig } from './types/config'

import monitors from './sites.json'
export const workerConfig: WorkerConfig = {
  monitors,
  notification: { gracePeriod: 2, skipErrorChangeNotification: true },
}
