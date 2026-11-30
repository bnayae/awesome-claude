// The Fleet pane inside Claude (spec 6.9): needs-you strip, compact ribbons, expand, order, badge line.
// Drawn with the elements every surface has (Box, Text, Button), so one tree serves the terminal,
// Claude Desktop, and the VS Code chat panel. It never opens by itself: /fleet opens it.
import { atom, read, update } from 'claude-code'
import type { EngineInterface, On, PluginOptions } from 'claude-code'

import type { FleetModUi } from '../types'
import { modView, ORDERS, type ModRibbon } from './lib/fleet-view.js'
import { DEFAULT_UI, STARTING, UNCHECKED } from './defaults'
import { installExtension, openEditorTab } from './vscode'

const snapshotAtom = atom({ plugin: 'fleet', key: 'snapshot' } as const, '')
const connectionAtom = atom({ plugin: 'fleet', key: 'connection' } as const, STARTING)
const uiAtom = atom({ plugin: 'fleet', key: 'ui' } as const, DEFAULT_UI, { shape: 'ui-1' })
const paneOpenedAtom = atom({ plugin: 'fleet', key: 'paneOpened' } as const, false)
const vscodeAtom = atom({ plugin: 'fleet', key: 'vscode' } as const, UNCHECKED)

const PANE = 'fleet'
const GLYPH: Readonly<Record<ModRibbon['state'], string>> = { running: '✻', near: '✻', 'needs-you': '?', quiet: '⏸', shipped: '✓', failed: '✕' }

function parse(text: string): unknown {
  try {
    const json: unknown = JSON.parse(text)
    return json
  } catch {
    return null
  }
}

function nextOrder(order: FleetModUi['order']): FleetModUi['order'] {
  const i = ORDERS.findIndex((o) => o.id === order)
  return ORDERS[(i + 1) % ORDERS.length]?.id ?? 'needs'
}

/** The plugin option `pane` turns the pane and its command off (spec 5.3). */
export function paneEnabled(options: PluginOptions): boolean {
  return options['pane'] !== false
}

/** Called from the module's one `session.start` hook. */
export async function startPane($: EngineInterface): Promise<void> {
  await $.command.register({ name: 'fleet', description: 'Show your Claude agents (Fleet)' })
}

export function registerPane(on: On, options: PluginOptions): void {
  if (!paneEnabled(options)) return

  on('command.run', { command: 'fleet' }, async ($) => {
    await update($, paneOpenedAtom, () => true)
    await $.ui.open({ id: PANE, title: 'Agents' })
    return { text: 'Fleet agents pane opened.' }
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const { Box, Text, Button } = $.ui.resolve(e)
    const connection = await read($, connectionAtom)
    const ui = await read($, uiAtom)
    const snapshot = await read($, snapshotAtom)
    const order = ORDERS.find((o) => o.id === ui.order)?.label ?? ''
    const vscode = await read($, vscodeAtom)

    const header = (
      <Box flexDirection="row" gap={1}>
        <Text bold>AGENTS</Text>
        <Button key="order" onPress={() => update($, uiAtom, (u) => ({ ...(u ?? DEFAULT_UI), order: nextOrder((u ?? DEFAULT_UI).order) }))}>
          {`⇅ ${order}`}
        </Button>
        {vscode.code && vscode.extension && (
          <Button key="open-tab" onPress={() => openEditorTab($)}>
            ⧉
          </Button>
        )}
        {vscode.code && !vscode.extension && (
          <Button key="get-extension" onPress={() => installExtension($)}>
            ◐ Open the agent view in its own window: get Fleet for VS Code
          </Button>
        )}
      </Box>
    )

    if (connection.status !== 'ok' || snapshot === '') {
      const why = connection.status === 'down' ? `Fleet service not connected: ${connection.reason ?? 'unknown reason'}` : 'Starting the Fleet service…'
      return (
        <Box flexDirection="column">
          {header}
          <Text dimColor>{why}</Text>
        </Box>
      )
    }

    const view = modView(parse(snapshot), ui, Date.now())
    if ('error' in view) {
      return (
        <Box flexDirection="column">
          {header}
          <Text dimColor>{`Fleet service not connected: ${view.error}`}</Text>
        </Box>
      )
    }

    return (
      <Box flexDirection="column">
        {header}
        {view.needsYou.map((r) => (
          <Text color="yellow">{`? ${r.agent.name} · ${r.agent.repo.name}: ${r.agent.question ?? 'Claude is waiting for you'}`}</Text>
        ))}
        {view.ribbons.length === 0 && <Text dimColor>No agents running.</Text>}
        {view.ribbons.map((r) => {
          const open = ui.expanded.includes(r.agent.id)
          const t = r.agent.tasks
          return (
            <Box flexDirection="column">
              <Button
                key={`rib:${r.agent.id}`}
                plain
                onPress={() => update($, uiAtom, (u) => {
                  const cur = u ?? DEFAULT_UI
                  const expanded = cur.expanded.includes(r.agent.id) ? cur.expanded.filter((id) => id !== r.agent.id) : [...cur.expanded, r.agent.id]
                  return { ...cur, expanded }
                })}
              >
                {`${GLYPH[r.state]} ${r.agent.name}  ${r.now}  ${r.elapsed}`}
              </Button>
              {open && (
                <Box flexDirection="column" marginX={2}>
                  <Text dimColor>{`Where     ${r.agent.repo.name} ${r.agent.place.kind === 'worktree' ? '⎇ worktree' : '⑂ branch'} ${r.agent.place.name}`}</Text>
                  <Text dimColor>{`Progress  ${t === undefined || t.total === 0 ? 'no task list' : `${String(t.done)} / ${String(t.total)} tasks`}`}</Text>
                  <Text dimColor>{`Health    ${String(r.agent.toolCalls)} tool calls · ${String(r.agent.errors)} errors`}</Text>
                  <Text dimColor>{`Steps     ${r.agent.recentSteps.slice(-3).join(' · ') || 'none reported'}`}</Text>
                </Box>
              )}
            </Box>
          )
        })}
        <Text dimColor>{view.badgeLine}</Text>
      </Box>
    )
  })
}
