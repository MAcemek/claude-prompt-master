import { expect, test } from 'claude-code/testing'

const BAND = {
  plugin: 'prompt-master',
  component: 'AbovePrompt',
  props: { hasSurvey: false, isWorking: false, isCollapsed: false, maxRows: 6, bodyColumns: 80, scroll: { offset: 0, bodyRows: 6 }, view: {} },
} as const

const USAGE = { input_tokens: 300, output_tokens: 120 } as never

for (const surface of ['terminal', 'desktop'] as const) {
  test(`${surface}: clicking the button rewrites the draft, and Undo brings it back`, async ($, on) => {
    let box = 'make login page better'
    const asked: { model: string; prompt: string; system?: string }[] = []
    on('prompt.read', () => ({ value: { text: box, cursor: box.length } }))
    on('prompt.fill', (_, e) => {
      box = e.text

      return { isFilled: true, text: box, cursor: box.length }
    })
    on('model.complete', (_, e) => {
      asked.push({ model: e.model, prompt: e.prompt, system: e.system })

      return { value: { isAnswered: true, text: '  Improve the login page: clearer errors.  ', usage: USAGE } }
    })

    const ui = await $.ui.mount({ ...BAND, surface })
    expect(await ui.find({ type: 'Button', key: 'rewrite' })).toBeDefined()
    expect(await ui.find({ type: 'Button', key: 'undo' })).toBeUndefined()

    await ui.press({ key: 'rewrite' })

    expect(asked.length).toBe(1)
    expect(asked[0]?.model).toBe('haiku')
    expect(asked[0]?.prompt).toContain('make login page better')
    expect(asked[0]?.system).toContain('rewritten prompt only')
    expect(box).toBe('Improve the login page: clearer errors.')
    await ui.unmount()

    const after = await $.ui.mount({ ...BAND, surface })
    expect(await after.find({ type: 'Button', key: 'undo' })).toBeDefined()
    await after.press({ key: 'undo' })
    expect(box).toBe('make login page better')
    await after.unmount()
  })
}

test('an empty draft makes no model call', async ($, on) => {
  let calls = 0
  on('prompt.read', () => ({ value: { text: '   ', cursor: 0 } }))
  on('model.complete', () => {
    calls += 1

    return { value: { isAnswered: true, text: 'x', usage: USAGE } }
  })

  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
  await ui.press({ key: 'rewrite' })
  expect(calls).toBe(0)
  await ui.unmount()
})

test('a draft edited while Haiku works is left alone', async ($, on) => {
  let box = 'first draft of the login page'
  let fills = 0
  on('prompt.read', () => ({ value: { text: box, cursor: box.length } }))
  on('prompt.fill', (_, e) => {
    fills += 1

    return { isFilled: true, text: e.text, cursor: e.text.length }
  })
  on('model.complete', () => {
    box = 'first draft of the login page, plus more typing'

    return { value: { isAnswered: true, text: 'rewritten', usage: USAGE } }
  })

  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
  await ui.press({ key: 'rewrite' })
  expect(fills).toBe(0)
  expect(box).toBe('first draft of the login page, plus more typing')
  await ui.unmount()
})

test('a failed call leaves the draft unchanged', async ($, on) => {
  let fills = 0
  on('prompt.read', () => ({ value: { text: 'draft of the settings page', cursor: 5 } }))
  on('prompt.fill', (_, e) => {
    fills += 1

    return { isFilled: true, text: e.text, cursor: 0 }
  })
  on('model.complete', () => ({ value: { isAnswered: false, reason: 'empty-reply', usage: USAGE } }) as never)

  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
  await ui.press({ key: 'rewrite' })
  expect(fills).toBe(0)
  await ui.unmount()
})

test('Undo leaves alone a rewrite the person has edited since', async ($, on) => {
  let box = 'rough idea for the app'
  on('prompt.read', () => ({ value: { text: box, cursor: box.length } }))
  on('prompt.fill', (_, e) => {
    box = e.text

    return { isFilled: true, text: box, cursor: box.length }
  })
  on('model.complete', () => ({ value: { isAnswered: true, text: 'Detailed.', usage: USAGE } }))

  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
  await ui.press({ key: 'rewrite' })
  expect(box).toBe('Detailed.')
  box = 'Detailed. And my own extra line.'
  await ui.press({ key: 'undo' })
  expect(box).toBe('Detailed. And my own extra line.')
  await ui.unmount()
})

test('/prompt-master <text> puts the rewrite in the box', async ($, on) => {
  let box = ''
  on('command.register', () => ({ value: { command: 'prompt-master' } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('prompt.fill', (_, e) => {
    box = e.text

    return { isFilled: true, text: box, cursor: box.length }
  })
  on('model.complete', (_, e) => ({
    value: { isAnswered: true, text: `Rewritten: ${e.prompt.includes('add dark mode') ? 'ok' : 'missing'}`, usage: USAGE },
  }))

  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  const ran = await $.command.run({ command: 'prompt-master', args: 'add dark mode' } as never)
  expect(box).toBe('Rewritten: ok')
  expect(ran.text).toContain('message box')
})

const setup = (on: any, text: string) => {
  const state = { box: text, calls: [] as { system?: string; prompt: string }[] }
  on('prompt.read', () => ({ value: { text: state.box, cursor: state.box.length } }))
  on('prompt.fill', (_: any, e: any) => {
    state.box = e.text

    return { isFilled: true, text: e.text, cursor: e.text.length }
  })

  return state
}

test('a one-word draft gets a hint and no model call', async ($, on) => {
  const state = setup(on, 'login')
  on('model.complete', (_: any, e: any) => {
    state.calls.push(e)

    return { value: { isAnswered: true, text: 'x', usage: USAGE } }
  })
  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
  await ui.press({ key: 'rewrite' })
  expect(state.calls).toHaveLength(0)
  await ui.unmount()
})

test('an already detailed prompt is not rewritten unless forced', async ($, on) => {
  const long = 'Add a dark mode toggle to the settings page of the app. '.repeat(9) + '\nCheck it with the existing tests and add one new test.'
  const state = setup(on, long)
  on('command.register', () => ({ value: { command: 'prompt-master' } }))
  on('model.complete', (_: any, e: any) => {
    state.calls.push(e)

    return { value: { isAnswered: true, text: 'Rewritten.', usage: USAGE } }
  })
  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
  await ui.press({ key: 'rewrite' })
  expect(state.calls).toHaveLength(0)
  await ui.unmount()
  await $.command.run({ command: 'prompt-master', args: 'force' } as never)
  expect(state.calls).toHaveLength(1)
})

test('assumptions are split off the rewrite and shown', async ($, on) => {
  const state = setup(on, 'make the checkout page faster please')
  on('model.complete', () => ({
    value: { isAnswered: true, text: 'Make the checkout page load faster.\nASSUMPTIONS: target under 2s; keep current design', usage: USAGE },
  }))
  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
  await ui.press({ key: 'rewrite' })
  expect(state.box).toBe('Make the checkout page load faster.')
  await ui.unmount()
  const after = await $.ui.mount({ ...BAND, surface: 'desktop' })
  await after.press({ key: 'changes' })
  expect(await after.find({ type: 'Text', text: /target under 2s/ })).toBeDefined()
  await after.unmount()
})

test('near the limit a detailed rewrite is made short', async ($, on) => {
  const state = setup(on, 'make the checkout page faster please')
  on('session.usage', () => ({ value: { rateLimits: [{ kind: 'five_hour', percentUsed: 88 }], context: { window: 200000 }, startedAt: 0 } }))
  on('model.complete', (_: any, e: any) => {
    state.calls.push(e)

    return { value: { isAnswered: true, text: 'Short.', usage: USAGE } }
  })
  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
  await ui.press({ key: 'rewrite' })
  expect(state.calls[0]?.system).toContain('at most four sentences')
  await ui.unmount()
})

test('the library saves a prompt and brings it back', async ($, on) => {
  const state = setup(on, 'Review the pull request for security problems and list them.')
  const store = new Map<string, unknown>()
  on('store.get', (_: any, e: any) => ({ value: store.get(e.key) }))
  on('store.set', (_: any, e: any) => {
    store.set(e.key, e.value)

    return { value: undefined }
  })
  await $.command.run({ command: 'prompt-master', args: 'save review' } as never)
  state.box = ''
  const used = await $.command.run({ command: 'prompt-master', args: 'use review' } as never)
  expect(used.text).toContain('message box')
  expect(state.box).toContain('security problems')
})

test('with Pacer installed, Pacer can ask for the state and run Undo', async ($, on) => {
  const state = setup(on, 'make the checkout page faster please')
  on('model.complete', () => ({ value: { isAnswered: true, text: 'Make checkout faster.', usage: USAGE } }))
  expect((await $.command.run({ command: 'prompt-master', args: 'state' } as never)).text).toBe('idle')
  await $.command.run({ command: 'prompt-master', args: '' } as never)
  expect(state.box).toBe('Make checkout faster.')
  expect((await $.command.run({ command: 'prompt-master', args: 'state' } as never)).text).toBe('undo')
  await $.command.run({ command: 'prompt-master', args: 'undo' } as never)
  expect(state.box).toBe('make the checkout page faster please')
  expect((await $.command.run({ command: 'prompt-master', args: 'state' } as never)).text).toBe('idle')
})

test('a compaction asked for by Pacer is summarised by Haiku', async ($, on) => {
  let asked = ''
  on('model.complete', (_: any, e: any) => {
    asked = `${e.model}|${e.prompt}`

    return { value: { isAnswered: true, text: 'We fixed the login page.', usage: USAGE } }
  })
  const out = await $.session.compact({ instructions: '[pacer:haiku-compact] Keep the goal.' } as never)
  expect(asked).toContain('haiku|')
  expect((out as any).messages[0].text).toContain('We fixed the login page.')
})
