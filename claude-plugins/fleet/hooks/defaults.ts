// Plain defaults shared by the poll loop and the pane. State refs stay in the file that uses them:
// the engine's scan reads refs only as consts of the file that calls the state library.
import type { FleetConnection, FleetModUi, FleetVsCode } from '../types'

export const DEFAULT_UI: FleetModUi = { order: 'needs', expanded: [] }
export const STARTING: FleetConnection = { status: 'starting' }
export const UNCHECKED: FleetVsCode = { checked: false, code: false, extension: false }
