# sys-monitor

A Claude Code mod that adds a **System** pane beside the chat showing live resource usage on Linux, refreshed every 2 seconds:

- CPU total (with temperature when available) and per-thread usage
- Memory, swap and root-disk usage as colored bars (green, amber at 70%, red at 90%)
- Load average, network down/up rate, uptime
- Top 5 processes by CPU

Data comes from `/proc`, `/sys/class/thermal`, `df` and `ps`, so it needs a Linux host. Sampling stops while the pane is hidden.

## Install

At the prompt of a Claude Code terminal session:

```
/plugin install sys-monitor --marketplace ponnusamy-krish/claude-sys-monitor
```

Answer `y` to add the marketplace, then pick a scope (user scope is first; press Enter).

From a shell:

```bash
claude plugin install sys-monitor --marketplace ponnusamy-krish/claude-sys-monitor
```

In the Claude desktop app, where `/plugin` does not run: click **+** next to the prompt box, then **Plugins**, **Add marketplace** with `ponnusamy-krish/claude-sys-monitor`, then **Add plugin**.

## Use

The pane opens when a session starts. Run `/sysmon` to hide it, and again to show it.

## License

MIT
