import type { ExerciseType } from './types'

export const LEVELS = ['A1', 'A2', 'B1', 'B2', 'C1', 'C2'] as const

export const EXERCISE_TYPES: ExerciseType[] = ['gap-fill', 'translation', 'true-false']

export const TYPE_LABELS: Record<string, string> = {
  'gap-fill': 'Lückentext',
  translation: 'Übersetzung',
  'true-false': 'Wahr/Falsch',
  scrambled: 'Schüttelsatz',
}

export const TYPE_INSTRUCTIONS: Record<string, string> = {
  'gap-fill': 'Fill in the gap.',
  translation: 'Translate into German.',
  'true-false': 'Is the statement true or false?',
  scrambled: 'Write the whole sentence in the right order, starting with the word marked →.',
}
