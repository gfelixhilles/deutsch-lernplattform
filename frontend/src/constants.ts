import type { ExerciseType } from './types'

export const LEVELS = ['A1', 'A2', 'B1', 'B2', 'C1', 'C2'] as const

export const EXERCISE_TYPES: ExerciseType[] = ['gap-fill', 'translation', 'true-false']

export const TYPE_LABELS: Record<string, string> = {
  'gap-fill': 'Lückentext',
  translation: 'Übersetzung',
  'true-false': 'Richtig/Falsch',
  'multiple-choice': 'Multiple Choice',
  scrambled: 'Schüttelsatz',
  'free-writing': 'Freies Schreiben',
}

export const TYPE_INSTRUCTIONS: Record<string, string> = {
  'gap-fill': 'Fill in the gap.',
  translation: 'Translate into German.',
  'true-false': 'Is the statement true or false?',
  'multiple-choice': 'Choose the one right answer.',
  scrambled: 'Click the words in the right order.',
  'free-writing': 'The AI tutor corrects your text — 6/10 or more passes.',
}

/** A free-writing answer counts as solved from this score on (must match backend/ai_service.py). */
export const FREE_WRITING_PASS_SCORE = 6

/** Colour of a noun's gender, used for der/die/das badges (lesson vocabulary, flashcards). */
export const GENDER_BADGE: Record<'der' | 'die' | 'das', string> = {
  der: 'bg-blue-100 text-blue-900 ring-blue-300',
  die: 'bg-rose-100 text-rose-900 ring-rose-300',
  das: 'bg-emerald-100 text-emerald-900 ring-emerald-300',
}
