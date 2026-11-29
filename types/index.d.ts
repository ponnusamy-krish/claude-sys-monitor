export type Proc = { name: string; cpu: number; mem: number }
export type Snapshot = {
  at: number
  cpu: number
  cores: number[]
  memUsed: number
  memTotal: number
  swapUsed: number
  swapTotal: number
  load: [number, number, number]
  uptime: number
  diskUsed: number
  diskTotal: number
  rxRate: number
  txRate: number
  temp: number | null
  top: Proc[]
}

declare module 'claude-code' {
  interface PluginState {
    'sys-monitor': { snap: Shaped<Snapshot | null> }
  }
}
