import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { Panel, Rewrite, Status, Style } from '../types'
import { HAIKU_MARKER, STYLES, STYLE_NAMES, SUMMARY_SYSTEM, SYSTEM, changesOf, clip, isDetailed, isVague, nextStyle, split, transcriptText } from './logic'

const MODEL = 'haiku'
const KEEP = 5

const status = atom({ plugin: 'prompt-master', key: 'status' } as const, 'idle' as Status)
const history = atom({ plugin: 'prompt-master', key: 'history' } as const, [] as Rewrite[])
const style = atom({ plugin: 'prompt-master', key: 'style' } as const, 'detailed' as Style)
const hint = atom({ plugin: 'prompt-master', key: 'hint' } as const, '')
const panel = atom({ plugin: 'prompt-master', key: 'panel' } as const, { isOpen: false, lines: [] } as Panel)

const get = async <T,>($: EngineInterface, key: string, fallback: T): Promise<T> =>
  (((await $.store.get(key).catch(() => undefined)) as T | undefined) ?? fallback)

/** The first part of the project's CLAUDE.md, so the rewrite can name real conventions. */
const projectNotes = async ($: EngineInterface): Promise<string> => {
  if (!(await get($, 'project', true))) return ''
  const text = await $.fs.read('CLAUDE.md').catch(() => '')

  return typeof text === 'string' ? text.slice(0, 1500) : ''
}

/** How full the plan is, so a rewrite can be kept short when you are near the limit. */
const planPercent = async ($: EngineInterface): Promise<number> => {
  const usage = await $.session.usage().catch(() => undefined)

  return Math.max(0, ...(usage?.rateLimits ?? []).map(one => one.percentUsed))
}

type Rewritten = { isOk: true; text: string; assumptions: string[]; tokens: number } | { isOk: false; why: string }

const rewrite = async ($: EngineInterface, draft: string, chosen: Style): Promise<Rewritten> => {
  const notes = await projectNotes($)
  const reply = await $.model.complete({
    model: MODEL,
    system: SYSTEM(chosen, notes !== ''),
    prompt: `${notes ? `<project_notes>\n${notes}\n</project_notes>\n\n` : ''}Rewrite this rough prompt:\n\n<draft>\n${draft}\n</draft>`,
    maxTokens: 2048,
    timeoutMs: 60000,
  })
  if (!reply.isAnswered) {
    const why =
      reply.reason === 'aborted' ? 'it took too long' : reply.reason === 'empty-reply' ? 'the reply was empty' : 'the API returned an error'

    return { isOk: false, why }
  }
  const cleaned = reply.text
    .trim()
    .replace(/^<(?:draft|prompt|rewritten[_ -]?prompt)>\s*/i, '')
    .replace(/\s*<\/(?:draft|prompt|rewritten[_ -]?prompt)>$/i, '')
    .trim()
  const { text, assumptions } = split(cleaned)
  const tokens = (reply.usage?.input_tokens ?? 0) + (reply.usage?.output_tokens ?? 0)

  return text ? { isOk: true, text, assumptions, tokens } : { isOk: false, why: 'the reply was empty' }
}

const showChanges = async ($: EngineInterface, entry: Rewrite | undefined, isOpen?: boolean) => {
  const lines = entry
    ? ['Added or changed by the rewrite:', ...(entry.changes.length ? entry.changes.map(one => `+ ${clip(one, 110)}`) : ['(nothing new: only wording and clarity)']),
      ...(entry.assumptions.length ? ['', 'Assumptions it made (check these are right):', ...entry.assumptions.map(one => `? ${one}`)] : [])]
    : ['No rewrite yet.']
  await update($, panel, old => ({ isOpen: isOpen ?? old.isOpen, lines }))
}

let detailedWarnedFor = ''

const rewriteBox = async ($: EngineInterface, isForced = false) => {
  if ((await read($, status)) === 'working') return
  const box = await $.prompt.read()
  if (!box.text.trim()) {
    $.ui.toast('Prompt Master: type a rough prompt in the message box first.')

    return
  }
  if (isVague(box.text)) {
    $.ui.toast('Too short to rewrite well. Say what you want done, where, and how you will know it is right.')

    return
  }
  if (!isForced && isDetailed(box.text)) {
    // Second press on the same text means "yes, rewrite it anyway".
    if (detailedWarnedFor !== box.text) {
      detailedWarnedFor = box.text
      $.ui.toast('This prompt is already detailed, so it is fine to send as it is. Press Prompt Master again to rewrite it anyway.')

      return
    }
  }
  detailedWarnedFor = ''

  // Near the limit a short rewrite is kinder to your usage.
  const percent = await planPercent($)
  const chosen = percent >= 80 && (await read($, style)) === 'detailed' ? 'short' : await read($, style)

  await update($, status, () => 'working')
  let result: Rewritten
  try {
    result = await rewrite($, box.text, chosen)
  } finally {
    await update($, status, () => 'idle')
  }

  if (!result.isOk) {
    $.ui.toast(`Prompt Master couldn't rewrite your prompt: ${result.why}. Your draft is unchanged.`)

    return
  }
  // Never overwrite what the person typed while Haiku was working.
  const now = await $.prompt.read()
  if (now.text !== box.text) {
    $.ui.toast('Prompt Master: your draft changed while rewriting, so it was left as is.')

    return
  }
  const filled = await $.prompt.fill({ text: result.text, mode: 'replace' })
  if (!filled.isFilled) {
    $.ui.toast("Prompt Master couldn't put the rewrite in the message box.")

    return
  }
  const entry: Rewrite = { before: box.text, after: filled.text, changes: changesOf(box.text, filled.text), assumptions: result.assumptions }
  await update($, history, old => [entry, ...old].slice(0, KEEP))
  await $.store.set('history', (await read($, history)).slice(0, KEEP)).catch(() => undefined)
  await showChanges($, entry)
  const why = chosen !== (await read($, style)) ? ` (short, because your limit is ${Math.round(percent)}% used)` : ''
  const cost = result.tokens ? ` Used about ${result.tokens} tokens.` : ''
  const warn = result.assumptions.length ? ` It made ${result.assumptions.length} assumption${result.assumptions.length === 1 ? '' : 's'}: check "What changed".` : ''
  $.ui.toast(`Prompt rewritten${why}.${cost}${warn} Read it over, then press Enter to send.`)
}

const undo = async ($: EngineInterface) => {
  const [top, ...rest] = await read($, history)
  if (!top) return
  // Only undo while the box still holds the rewrite: never throw away new typing.
  const box = await $.prompt.read()
  if (box.text !== top.after) {
    await update($, history, () => [])
    $.ui.toast('Prompt Master: you have edited the rewrite since, so Undo was skipped.')

    return
  }
  const filled = await $.prompt.fill({ text: top.before, mode: 'replace' })
  if (filled.isFilled) {
    await update($, history, () => rest)
    await showChanges($, undefined, false)
  } else {
    $.ui.toast("Prompt Master couldn't restore your draft.")
  }
}

const settings = async ($: EngineInterface): Promise<string> =>
  [
    `Style: ${STYLE_NAMES[await read($, style)]} (/prompt-master style detailed|short|steps)`,
    `Project notes (reads CLAUDE.md): ${(await get($, 'project', true)) ? 'on' : 'off'} (/prompt-master project on|off)`,
    'Near your limit (80%+) a detailed rewrite is made short automatically.',
    'Library: /prompt-master save <name>, list, use <name>, delete <name>. History: /prompt-master history, restore <number>.',
    '/prompt-master force rewrites a prompt that is already detailed.',
  ].join('\n')

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    // $.state outlives a reload: never leave the button stuck on "Rewriting…".
    await update($, status, () => 'idle')
    const saved = await get<Style>($, 'style', 'detailed')
    await update($, style, () => (STYLES.includes(saved) ? saved : 'detailed'))
    await update($, history, () => [])
    await $.command.register({
      name: 'prompt-master',
      description: 'Rewrite your draft into a better prompt. Also: style, save, list, use, history, settings',
      argumentHint: '[<rough prompt> | force | style | save | list | use | history | settings]',
    })

    return next(e)
  })

  // Backup for the button, plus the settings and library commands.
  on('command.run', { command: 'prompt-master' }, async ($, e) => {
    const args = e.args.trim()
    const [word = '', ...restWords] = args.split(/\s+/)
    const rest = restWords.join(' ').trim()
    const sub = word.toLowerCase()
    if (!args) {
      // No text after the command: rewrite whatever is in the message box (this is what the Pacer button runs).
      await rewriteBox($)

      return { text: 'Prompt Master: see the message box.' }
    }
    if (sub === 'force') {
      await rewriteBox($, true)

      return { text: 'Prompt Master: see the message box.' }
    }
    // Used by Pacer's row, which carries the buttons when both are installed.
    if (sub === 'state') return { text: (await read($, status)) === 'working' ? 'busy' : (await read($, history)).length ? 'undo' : 'idle' }
    if (sub === 'undo') {
      await undo($)

      return { text: 'Prompt Master: see the message box.' }
    }
    if (sub === 'changes') {
      await showChanges($, (await read($, history))[0], !(await read($, panel)).isOpen)

      return { text: 'Prompt Master: see the changes above the message box.' }
    }
    if (sub === 'settings') return { text: await settings($) }
    if (sub === 'style') {
      const wanted = rest.toLowerCase() as Style
      if (!STYLES.includes(wanted)) return { text: `Styles: ${STYLES.join(', ')}. Now: ${await read($, style)}.` }
      await update($, style, () => wanted)
      await $.store.set('style', wanted)

      return { text: `Rewrites will be ${STYLE_NAMES[wanted].toLowerCase()}.` }
    }
    if (sub === 'project') {
      if (rest !== 'on' && rest !== 'off') return { text: 'Use /prompt-master project on or off.' }
      await $.store.set('project', rest === 'on')

      return { text: `Project notes are ${rest}.` }
    }
    const library = await get<Record<string, string>>($, 'library', {})
    if (sub === 'save') {
      if (!rest) return { text: 'Give it a name: /prompt-master save <name>.' }
      const box = (await $.prompt.read()).text.trim()
      const text = box || (await read($, history))[0]?.after || ''
      if (!text) return { text: 'Nothing to save: type or rewrite a prompt first.' }
      await $.store.set('library', { ...library, [rest]: text })

      return { text: `Saved "${rest}".` }
    }
    if (sub === 'list') {
      const names = Object.keys(library)

      return { text: names.length ? names.map(name => `${name}: ${clip(library[name] ?? '', 70)}`).join('\n') : 'The library is empty. Save one with /prompt-master save <name>.' }
    }
    if (sub === 'use') {
      const text = library[rest]
      if (!text) return { text: `No saved prompt called "${rest}". See /prompt-master list.` }
      await $.prompt.fill({ text, mode: 'replace' })

      return { text: `"${rest}" is in the message box.` }
    }
    if (sub === 'delete') {
      const { [rest]: _gone, ...kept } = library
      await $.store.set('library', kept)

      return { text: `Deleted "${rest}".` }
    }
    if (sub === 'history' || sub === 'restore') {
      const items = await read($, history)
      if (sub === 'history') {
        return { text: items.length ? items.map((one, i) => `${i + 1}. ${clip(one.before, 40)} -> ${clip(one.after, 60)}`).join('\n') : 'No rewrites yet this session.' }
      }
      const picked = items[Number.parseInt(rest, 10) - 1]
      if (!picked) return { text: 'Use /prompt-master restore <number> from /prompt-master history.' }
      await $.prompt.fill({ text: picked.after, mode: 'replace' })

      return { text: 'That rewrite is in the message box.' }
    }

    const result = await rewrite($, args, await read($, style))
    if (!result.isOk) return { text: `Prompt Master couldn't rewrite it: ${result.why}.` }
    const filled = await $.prompt.fill({ text: result.text, mode: 'replace' })
    if (filled.isFilled) {
      const entry: Rewrite = { before: args, after: filled.text, changes: changesOf(args, filled.text), assumptions: result.assumptions }
      await update($, history, old => [entry, ...old].slice(0, KEEP))
      await showChanges($, entry)
    }

    return {
      text: filled.isFilled
        ? 'The rewritten prompt is in the message box. Read it over, then press Enter to send.'
        : `Rewritten prompt:\n\n${result.text}`,
    }
  })

  // Pacer's Compact button asks for a Haiku-written summary by putting a marker in the instructions.
  on('session.compact', async ($, e, next) => {
    if (!e.instructions?.includes(HAIKU_MARKER)) return next(e)
    const reply = await $.model.complete({
      model: MODEL,
      system: SUMMARY_SYSTEM,
      prompt: `Summarise this conversation:\n\n<conversation>\n${transcriptText(e.messages ?? [])}\n</conversation>`,
      maxTokens: 4000,
      timeoutMs: 120000,
    })
    if (!reply.isAnswered || !reply.text.trim()) return { skip: 'Haiku could not write the summary, so nothing was changed' }

    return { messages: [{ role: 'user' as const, text: `Summary of our conversation so far (written by Haiku to save usage):\n\n${reply.text.trim()}`, toolUses: [] }] }
  }).catch(($, e, next) => next(e))

  // A short, vague draft gets a quiet hint; nothing is ever changed or held.
  on('prompt.change', async ($, e, next) => {
    const wanted = e.text.startsWith('/') ? '' : isVague(e.text) ? 'Short draft: Prompt Master can turn it into a clear request.' : ''
    if (wanted !== (await read($, hint))) await update($, hint, () => wanted)

    return next(e)
  }).catch(($, e, next) => next(e))

  // Once a prompt is sent, there is nothing left to undo.
  on('prompt.submit', async ($, e, next) => {
    // Never let this mod stand in the way of sending a prompt.
    await update($, history, () => []).catch(() => undefined)
    await update($, hint, () => '').catch(() => undefined)
    await update($, panel, () => ({ isOpen: false, lines: [] })).catch(() => undefined)

    return next(e)
  })

  // A row of its own above the message box.
  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    if (e.props.hasSurvey) return next(e)
    const isBusy = (await read($, status)) === 'working'
    const items = await read($, history)
    const hasUndo = !isBusy && items.length > 0
    const state = await read($, panel)
    const shown = await read($, hint)
    const current = await read($, style)
    const { Box, Button, Text } = $.ui.resolve(e)
    // With Pacer installed its row carries the Prompt Master button; this row then only shows what is needed.
    const commands = await $.command.list().catch(() => [])
    const hasPacer = commands.some(one => one.name === 'pacer')
    // With Pacer the buttons are in its row, so this row only shows the changes panel and the hint.
    const hasPanel = hasUndo && state.isOpen
    if (hasPacer && !isBusy && !hasPanel && !shown) return next(e)

    return (
      <Box flexDirection="column">
        {!hasPacer && (
          <Box flexDirection="row" gap={1}>
            <Button key="rewrite" label={isBusy ? 'Rewriting…' : 'Prompt Master'} onPress={() => rewriteBox($)} />
            {!isBusy && (
              <Button
                key="style"
                label={`Style: ${STYLE_NAMES[current]}`}
                onPress={async () => {
                  const wanted = nextStyle(await read($, style))
                  await update($, style, () => wanted)
                  await $.store.set('style', wanted)
                }}
              />
            )}
            {hasUndo && <Button key="undo" label="Undo" onPress={() => undo($)} />}
            {hasUndo && <Button key="changes" label={state.isOpen ? 'Hide changes' : 'What changed'} onPress={() => showChanges($, items[0], !state.isOpen)} />}
          </Box>
        )}
        {hasPacer && isBusy && <Text dimColor>Prompt Master: rewriting…</Text>}
        {shown && !isBusy && <Text dimColor>{shown}</Text>}
        {state.isOpen && hasUndo && state.lines.map((line, index) => <Text key={String(index)} dimColor={line === ''}>{line || ' '}</Text>)}
      </Box>
    )
  })
}
