// Plain defaults shared by the poll loop and the pane. State refs stay in the file that uses them:
// the engine's scan reads refs only as consts of the file that calls the state library.
import type { HerdConnection, HerdModUi, HerdVsCode } from '../types'

export const DEFAULT_UI: HerdModUi = { order: 'needs', expanded: [] }
export const STARTING: HerdConnection = { status: 'starting' }
export const UNCHECKED: HerdVsCode = { checked: false, code: false, extension: false }
