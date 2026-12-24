import { expect, test } from 'vitest'
import { type Version, counts, lines, titleOf, wayBack } from './model'

const said = (a: string, b: string) => lines(a, b).map((l) => `${l.n ?? ''}${{ gone: '-', new: '+', same: ' ', cut: '~' }[l.kind]}${l.text}`)

test('two places that changed stay two places, with their own line numbers', () => {
  expect(said('a\nb\nc\nd\ne\nf\ng\nh\ni', 'a\nB\nc\nd\ne\nf\ng\nh\nnew\ni')).toEqual(['1 a', '2-b', '2+B', '3 c', '4 d', '~2 lines the same', '7 g', '8 h', '9+new', '10 i'])
})

test('a reworded line shows which part differs, a new one does not', () => {
  const [gone, came] = lines('use the old name here', 'use the new name here')
  expect([gone!.text.slice(...gone!.mark!), came!.text.slice(...came!.mark!)]).toEqual(['old', 'new'])
  expect(lines('abc', 'something else entirely')[0]!.mark).toBeUndefined()
})

test('the old text can be rebuilt from red and grey, the new one from green and grey', () => {
  const [a, b] = ['x\n\ny\nz\nz\nq', 'y\nx\nz\n\nq\nq']
  const all = lines(a, b)
  const of = (kind: string) => all.filter((l) => l.kind === kind || l.kind === 'same').map((l) => l.text).join('\n')
  expect([of('gone'), of('new')]).toEqual([a, b])
})

const version = (number: number, undoes: number | null = null, undone = false): Version => ({ id: number * 10, number, at: number, undone, undoes, outside: false, changes: [{ id: number, setup: 'p', name: 'p', items: [{ control: 'skill', key: 's', before: 'inherit', after: 'off' }], files: [] }] })

test('every version offers the one step that turns it around', () => {
  const [one, two, three] = [version(1), version(2, 1), version(3, 2)]
  expect(wayBack(one, [one], null)).toEqual({ label: 'Undo', how: 'only', id: 10 })
  // Taken back by version 2: putting it back means taking back version 2, from either place.
  expect(wayBack(one, [two, one], null)).toEqual({ label: 'Redo', how: 'only', id: 20 })
  expect(wayBack(two, [two, one], null)).toEqual({ label: 'Redo', how: 'only', id: 20 })
  expect(wayBack(one, [three, two, one], null)).toEqual({ label: 'Undo', how: 'only', id: 30 })
  expect(wayBack(two, [three, two, one], null)).toEqual({ label: 'Use this version', how: 'only', id: 30 })
  expect([counts(one, [one]), counts(one, [two, one]), counts(one, [three, two, one])]).toEqual([true, false, true])
})

test('a version ahead is redone, one on another line is gone to', () => {
  const [one, two] = [version(1), version(2, null, true)]
  expect(wayBack(two, [two, one], 20)).toEqual({ label: 'Redo', how: 'redo', id: 20 })
  expect(wayBack(two, [two, one], null)).toEqual({ label: 'Use this version', how: 'goto', id: 20 })
})

test('names are words, not file names', () => {
  expect(titleOf({ kind: 'memory', name: 'feedback_a_question_is_not_an_order' })).toBe('A question is not an order')
  expect(titleOf({ kind: 'memory', name: 'MEMORY.md' })).toBe('MEMORY.md')
  expect(titleOf({ kind: 'instructions', name: 'rules/ask-first.md' })).toBe('rules/ask-first')
  expect(titleOf({ kind: 'hook', name: 'memory-check.sh' })).toBe('memory-check')
})
