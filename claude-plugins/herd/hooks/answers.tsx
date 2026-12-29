// The answers that Herd gave and the questions it left for the owner, in the Herd pane: gray cards below the needs-you strip,
// and the recent list of an open row.
// The same on every surface. Only the pane's own session has `Undo` and the close button.
import type { ElementTable, RenderElement, UiPressArgument } from 'claude-code'

import type { HerdAnswerForm } from '../types'
import { ANSWER_WORDS, drawableText, INK, isUndoText, levelLine, type AnswerBoard, type AnswerView, type BoardAnswer } from './lib/herd-view.js'

type Surface = UiPressArgument['surface']

export interface AnswersPane {
  readonly table: Pick<ElementTable<'terminal'>, 'Box' | 'Text' | 'Button' | 'Input'>
  readonly board: AnswerBoard
  /** The session this pane runs in. Null when there is no answer. */
  readonly ownSession: string | null
  readonly form: HerdAnswerForm
  readonly open: (answer: BoardAnswer) => Promise<void>
  readonly type: (text: string) => Promise<void>
  readonly keep: () => Promise<void>
  /** Sends the message, or copies it when no mod is there to send it. `text`: none takes what was typed last. */
  readonly send: (answer: BoardAnswer, surface: Surface, text?: string) => Promise<void>
  readonly close: (answer: BoardAnswer) => Promise<void>
}

/** Text of Claude or of a rule, safe to draw. */
const drawn = (text: string): string => text.split('\n').map(drawableText).join('\n')

/** Control characters (but tab, newline and return) and lone surrogates: the engine draws no field that holds one. */
const NO_FIELD_CHAR = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F\p{Cs}]/gu
export const fieldText = (text: string): string => text.replace(NO_FIELD_CHAR, '\uFFFD')
/** The message that an undo starts with. */
export const startText = ({ undoText = '' }: AnswerView): string => drawn(undoText)

const FIELD_ROWS = 5

function undoForm(p: AnswersPane, answer: BoardAnswer): RenderElement {
  const { Box, Text, Button, Input } = p.table
  const isCopy = answer.view.undo === 'copy'
  const word = isCopy ? ANSWER_WORDS.copy : ANSWER_WORDS.send
  const { text, note } = p.form
  const said = text.trimStart().startsWith('/') ? ANSWER_WORDS.noCommand : note === undefined ? undefined : ANSWER_WORDS[note]
  return (
    <Box key="answer-form" flexDirection="column">
      <Input
        key="answer-text"
        label={isCopy ? ANSWER_WORDS.copyLabel : ANSWER_WORDS.label}
        value={text}
        rows={FIELD_ROWS}
        submitLabel={word}
        onInput={(value) => p.type(value)}
        onSubmit={(value, e) => p.send(answer, e.surface, value)}
      />
      <Box flexDirection="row" gap={2} alignItems="center">
        <Button key="answer-send" variant="primary" {...(isUndoText(text) ? {} : { dimColor: true })} onPress={(e) => p.send(answer, e.surface)}>
          <Text>{word}</Text>
        </Button>
        <Button key="answer-keep" plain onPress={() => p.keep()}>
          <Text>{ANSWER_WORDS.keep}</Text>
        </Button>
      </Box>
      {said === undefined ? null : <Text dimColor>{said}</Text>}
    </Box>
  )
}

/** What Claude does with the answer and `Undo`, or the message to send. */
function undoPart(p: AnswersPane, answer: BoardAnswer): RenderElement | null {
  const { Box, Text, Button } = p.table
  const { key, sessionId, view } = answer
  const canUndo = view.undo !== undefined && sessionId === p.ownSession
  if (canUndo && p.form.key === key) return undoForm(p, answer)
  if (view.status === '' && !canUndo) return null
  return (
    <Box flexDirection="row" gap={2}>
      <Box flexGrow={1} flexShrink={1} minWidth={0}>
        <Text dimColor>{drawn(view.status)}</Text>
      </Box>
      {canUndo && (
        <Button key={`answer-undo:${key}`} plain onPress={() => p.open(answer)}>
          <Text>{ANSWER_WORDS.undo}</Text>
        </Button>
      )}
    </Box>
  )
}

const titleOf = ({ state }: AnswerView): string => {
  if (state === 'stopped') return ANSWER_WORDS.left
  return state === 'undoing' ? ANSWER_WORDS.undoing : ANSWER_WORDS.title
}
const rowText = ({ state, question, answer }: AnswerView): string => {
  if (state === 'stopped') return `${ANSWER_WORDS.left}: ${question}`
  return answer === '' ? question : `${question} → ${answer}`
}

/** Why Herd decided so, and the level of the rule. The level is changed in the rules pane. */
function reasonLines({ Text }: AnswersPane['table'], view: AnswerView): readonly RenderElement[] {
  return [view.reason, levelLine(view), view.levelNote].flatMap((line, i) => (line === undefined ? [] : [<Text key={`reason:${String(i)}`} dimColor>{drawn(line)}</Text>]))
}

export function answerCards(p: AnswersPane): readonly RenderElement[] {
  const { Box, Text, Button } = p.table
  return p.board.cards.map((answer) => {
    const { key, sessionId, name, view } = answer
    const isUndoing = view.state === 'undoing'
    return (
      <Box key={`answer:${key}`} flexDirection="column" borderStyle="round" borderColor={INK.line} paddingX={1} marginTop={1}>
        <Box flexDirection="row" gap={1}>
          <Text dimColor>●</Text>
          <Box flexGrow={1} flexShrink={1} minWidth={0}>
            <Text dimColor bold wrap="truncate-end">{`${titleOf(view)} · ${drawn(name)}`}</Text>
          </Box>
          {!isUndoing && sessionId === p.ownSession && (
            <Button key={`answer-close:${key}`} plain dimColor onPress={() => p.close(answer)}>
              <Text>{`✕ ${ANSWER_WORDS.close}`}</Text>
            </Button>
          )}
        </Box>
        <Text bold>{drawn(view.question)}</Text>
        {view.state === 'stopped' ? null : <Text>{drawn(view.answer)}</Text>}
        {reasonLines(p.table, view)}
        {undoPart(p, answer)}
      </Box>
    )
  })
}

/** The answers of a row that have no card. */
export function recentAnswers(p: AnswersPane, id: string): RenderElement | null {
  const { Box, Text } = p.table
  const items = p.board.recentOf(id)
  if (items.length === 0) return null
  return (
    <Box key={`recent:${id}`} flexDirection="column">
      <Text dimColor bold>{ANSWER_WORDS.recent}</Text>
      {items.map((answer) => (
        <Box key={`recent:${answer.key}`} flexDirection="column">
          <Text>{drawn(rowText(answer.view))}</Text>
          {answer.view.state === 'stopped' ? reasonLines(p.table, answer.view) : null}
          {undoPart(p, answer)}
        </Box>
      ))}
    </Box>
  )
}
