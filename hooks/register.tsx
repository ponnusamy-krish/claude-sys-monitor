import { atom, read, update } from 'claude-code'
import type { EngineInterface as Engine, Register } from 'claude-code'

import type { Proc, Snapshot } from '../types'

const PANE = 'sys-monitor'
const TITLE = 'System'
const PERIOD_MS = 2000

const snap = atom({ plugin: 'sys-monitor', key: 'snap' } as const, null, {
  shape: 'snap-1',
})

type CpuTimes = { idle: number; total: number }

function parseCpu(stat: string): CpuTimes[] {
  return stat
    .split('\n')
    .filter(line => /^cpu\d* /.test(line))
    .map(line => {
      const n = line.trim().split(/\s+/).slice(1).map(Number)
      const idle = (n[3] ?? 0) + (n[4] ?? 0)
      const total = n.slice(0, 8).reduce((a, b) => a + b, 0)
      return { idle, total }
    })
}

function busy(prev: CpuTimes | undefined, cur: CpuTimes | undefined): number {
  if (!prev || !cur) return 0
  const dt = cur.total - prev.total
  return dt > 0 ? Math.max(0, Math.min(100, (100 * (dt - (cur.idle - prev.idle))) / dt)) : 0
}

function meminfo(text: string): Record<string, number> {
  const out: Record<string, number> = {}
  for (const line of text.split('\n')) {
    const m = /^(\w+):\s+(\d+)/.exec(line)
    if (m?.[1] && m[2]) out[m[1]] = Number(m[2]) * 1024
  }
  return out
}

function netBytes(text: string): { rx: number; tx: number } {
  let rx = 0
  let tx = 0
  for (const line of text.split('\n').slice(2)) {
    const [name, rest] = line.split(':')
    if (!name || !rest || name.trim() === 'lo') continue
    const n = rest.trim().split(/\s+/).map(Number)
    rx += n[0] ?? 0
    tx += n[8] ?? 0
  }
  return { rx, tx }
}

function fmtBytes(b: number): string {
  const units = ['B', 'K', 'M', 'G', 'T']
  let i = 0
  while (b >= 1024 && i < units.length - 1) {
    b /= 1024
    i++
  }
  return `${b.toFixed(b >= 10 || i === 0 ? 0 : 1)}${units[i]}`
}

function fmtUptime(s: number): string {
  const d = Math.floor(s / 86400)
  const h = Math.floor((s % 86400) / 3600)
  const m = Math.floor((s % 3600) / 60)
  return d > 0 ? `${d}d ${h}h` : `${h}h ${m}m`
}

function levelColor(pct: number): string {
  return pct >= 90 ? 'error' : pct >= 70 ? 'warning' : 'success'
}

let prevCpu: CpuTimes[] = []
let prevNet: { rx: number; tx: number; at: number } | null = null

async function sample($: Engine): Promise<void> {
  const [stat, mem, load, up, net] = await Promise.all([
    $.fs.read('/proc/stat'),
    $.fs.read('/proc/meminfo'),
    $.fs.read('/proc/loadavg'),
    $.fs.read('/proc/uptime'),
    $.fs.read('/proc/net/dev'),
  ])
  const at = await $.clock.now()

  const cpus = parseCpu(stat)
  const cpu = busy(prevCpu[0], cpus[0])
  const cores = cpus.slice(1).map((c, i) => busy(prevCpu[i + 1], c))
  prevCpu = cpus

  const m = meminfo(mem)
  const memTotal = m.MemTotal ?? 0
  const memUsed = memTotal - (m.MemAvailable ?? 0)
  const swapTotal = m.SwapTotal ?? 0
  const swapUsed = swapTotal - (m.SwapFree ?? 0)

  const l = load.trim().split(/\s+/).map(Number)

  const nb = netBytes(net)
  let rxRate = 0
  let txRate = 0
  if (prevNet && at > prevNet.at) {
    const secs = (at - prevNet.at) / 1000
    rxRate = Math.max(0, (nb.rx - prevNet.rx) / secs)
    txRate = Math.max(0, (nb.tx - prevNet.tx) / secs)
  }
  prevNet = { ...nb, at }

  let diskUsed = 0
  let diskTotal = 0
  try {
    const df = await $.process.run(['df', '-B1', '--output=used,size', '/'])
    const row = df.stdout.trim().split('\n')[1]?.trim().split(/\s+/).map(Number)
    if (row) {
        diskUsed = row[0] ?? 0
        diskTotal = row[1] ?? 0
      }
  } catch {}

  let top: Proc[] = []
  try {
    const ps = await $.process.run([
      'ps', '-eo', 'comm=,%cpu=,%mem=', '--sort=-%cpu',
    ])
    top = ps.stdout
      .trim()
      .split('\n')
      .slice(0, 5)
      .map((line: string) => {
        const parts = line.trim().split(/\s+/)
        const memP = Number(parts.pop())
        const cpuP = Number(parts.pop())
        return { name: parts.join(' '), cpu: cpuP, mem: memP }
      })
  } catch {}

  let temp: number | null = null
  try {
    temp = Number((await $.fs.read('/sys/class/thermal/thermal_zone0/temp')).trim()) / 1000
  } catch {}

  const next: Snapshot = {
    at,
    cpu,
    cores,
    memUsed,
    memTotal,
    swapUsed,
    swapTotal,
    load: [l[0] ?? 0, l[1] ?? 0, l[2] ?? 0],
    uptime: Number(up.split(' ')[0]),
    diskUsed,
    diskTotal,
    rxRate,
    txRate,
    temp,
    top,
  }
  await update($, snap, () => next)
}

let timer: { cancel: () => void } | null = null

// Sample only while the pane is open, so a hidden pane costs nothing.
async function showPane($: Engine): Promise<void> {
  timer?.cancel()
  prevCpu = []
  prevNet = null
  void sample($)
  timer = $.clock.every(PERIOD_MS, () => {
    void sample($)
  })
  await $.ui.open({ id: PANE, title: TITLE })
}

function stopSampling(): void {
  timer?.cancel()
  timer = null
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    await $.command.register({
      name: 'sysmon',
      description: 'Show or hide the live system resource pane',
    })
    void showPane($)
    return next(e)
  })

  on('command.run', { command: 'sysmon' }, async $ => {
    const panes = await $.ui.panes()
    if (panes.some(p => p.id === PANE)) {
      await $.ui.close({ id: PANE })
      return { text: 'System pane hidden. Run /sysmon to show it again.' }
    }
    await showPane($)
    return { text: 'System pane shown.' }
  })

  // However the pane closes (this command, or its own close mark), stop sampling.
  on('ui.close', async ($, e, next) => {
    const done = await next(e)
    if (e.id === PANE) stopSampling()
    return done
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const { Box, Text } = $.ui.resolve(e)
    const s = await read($, snap)
    if (!s) return <Text dimColor>Sampling…</Text>

    const Bar = (props: { label: string; pct: number; detail: string }) => (
      <Box flexDirection="column">
        <Box flexDirection="row" justifyContent="space-between">
          <Text bold>{props.label}</Text>
          <Text>
            {props.pct.toFixed(0)}% <Text dimColor>{props.detail}</Text>
          </Text>
        </Box>
        <Box flexDirection="row" width="100%" height={1} backgroundColor="subtle">
          <Box
            width={`${Math.round(Math.max(0, Math.min(100, props.pct)))}%`}
            height={1}
            backgroundColor={levelColor(props.pct)}
          />
        </Box>
      </Box>
    )

    const memPct = s.memTotal ? (100 * s.memUsed) / s.memTotal : 0
    const swapPct = s.swapTotal ? (100 * s.swapUsed) / s.swapTotal : 0
    const diskPct = s.diskTotal ? (100 * s.diskUsed) / s.diskTotal : 0
    const coreCount = s.cores.length || 1

    return (
      <Box flexDirection="column" gap="sm">
        <Bar
          label="CPU"
          pct={s.cpu}
          detail={s.temp !== null ? `${s.temp.toFixed(0)}°C` : `${coreCount} threads`}
        />
        <Text dimColor>
          cores {s.cores.map(c => c.toFixed(0).padStart(3)).join(' ')}
        </Text>
        <Bar label="Memory" pct={memPct} detail={`${fmtBytes(s.memUsed)} / ${fmtBytes(s.memTotal)}`} />
        {s.swapTotal > 0 && (
          <Bar label="Swap" pct={swapPct} detail={`${fmtBytes(s.swapUsed)} / ${fmtBytes(s.swapTotal)}`} />
        )}
        <Bar label="Disk /" pct={diskPct} detail={`${fmtBytes(s.diskUsed)} / ${fmtBytes(s.diskTotal)}`} />
        <Box flexDirection="column">
          <Text>
            <Text bold>Load </Text>
            <Text color={s.load[0] > coreCount ? 'warning' : undefined}>
              {s.load.map(v => v.toFixed(2)).join('  ')}
            </Text>
          </Text>
          <Text>
            <Text bold>Net </Text>↓ {fmtBytes(s.rxRate)}/s ↑ {fmtBytes(s.txRate)}/s
          </Text>
          <Text>
            <Text bold>Uptime </Text>
            {fmtUptime(s.uptime)}
          </Text>
        </Box>
        <Box flexDirection="column">
          <Text bold>Top processes</Text>
          {s.top.map(p => (
            <Box flexDirection="row" justifyContent="space-between">
              <Text>{p.name}</Text>
              <Text dimColor>
                {p.cpu.toFixed(1)}% cpu {p.mem.toFixed(1)}% mem
              </Text>
            </Box>
          ))}
        </Box>
      </Box>
    )
  })
}
