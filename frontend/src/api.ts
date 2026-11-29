// All HTTP calls to the FastAPI backend live here.
import axios from 'axios'
import type {
  AttemptResult,
  FreeTextCorrection,
  GeneratedLesson,
  Lesson,
  LessonWithExercises,
  NewLesson,
  ReviewResponse,
  SrsDue,
  SrsRating,
  Stats,
  Trial,
} from './types'

export const API_BASE_URL = import.meta.env.VITE_API_URL ?? 'http://localhost:8000'

const client = axios.create({ baseURL: `${API_BASE_URL}/api` })

export async function fetchLessons(): Promise<Lesson[]> {
  const { data } = await client.get<Lesson[]>('/lessons')
  return data
}

export async function fetchLesson(id: number): Promise<LessonWithExercises> {
  const { data } = await client.get<LessonWithExercises>(`/lessons/${id}`)
  return data
}

/** Save ONE answer within a lesson trial (a second answer to the same exercise is refused with 409). */
export async function submitAttempt(trialId: number, exerciseId: number, userAnswer: string): Promise<AttemptResult> {
  const { data } = await client.post<AttemptResult>('/attempts', {
    trial_id: trialId,
    exercise_id: exerciseId,
    user_answer: userAnswer,
  })
  return data
}

/** Start a new try of a lesson (all exercises can be answered again). */
export async function startTrial(lessonId: number): Promise<Trial> {
  const { data } = await client.post<Trial>(`/lessons/${lessonId}/trials`)
  return data
}

/** The latest try of a lesson with its answers (to resume after a reload), or null. */
export async function fetchLatestTrial(lessonId: number): Promise<Trial | null> {
  const { data } = await client.get<Trial | null>(`/lessons/${lessonId}/trials/latest`)
  return data
}

/** Upload a new lesson (multipart form: text fields + optional PDF + exercises as JSON). */
export async function createLesson(lesson: NewLesson): Promise<LessonWithExercises> {
  const form = new FormData()
  form.append('title', lesson.title)
  form.append('grammar_topic', lesson.grammar_topic)
  form.append('level', lesson.level)
  form.append('exercises', JSON.stringify(lesson.exercises))
  if (lesson.pdf) form.append('pdf', lesson.pdf)
  // axios sets the multipart Content-Type (with boundary) automatically for FormData.
  const { data } = await client.post<LessonWithExercises>('/lessons', form)
  return data
}

/** Where draft exercises come from: free rule-based generator, or Claude (costs tokens). */
export type GeneratorSource = 'local' | 'ai'

/**
 * Turn a PDF into a draft lesson (title, topic, level, exercises).
 * Nothing is saved — the result pre-fills the upload form.
 */
export async function generateFromPdf(
  source: GeneratorSource,
  pdf: File,
  count: number,
  level?: string,
): Promise<GeneratedLesson> {
  const form = new FormData()
  form.append('pdf', pdf)
  form.append('count', String(count))
  if (level && source === 'ai') form.append('level', level)
  const { data } = await client.post<GeneratedLesson>(`/lessons/generate/${source}`, form)
  return data
}

/**
 * Gemini reads the lesson's PDF and ADDS new exercises to it (they are saved).
 * `count` is per type: 5 -> 5 gap-fill + 5 true/false. Returns the updated lesson.
 */
export async function generateLessonExercises(lessonId: number, count = 5): Promise<LessonWithExercises> {
  const { data } = await client.post<LessonWithExercises>(`/lessons/${lessonId}/generate-exercises`, { count })
  return data
}

/** Gemini corrects a German text: corrected version, score 0-10 and feedback in Portuguese. */
export async function correctFreeText(text: string): Promise<FreeTextCorrection> {
  const { data } = await client.post<FreeTextCorrection>('/exercises/correct-free-text', { text })
  return data
}

export async function fetchStats(): Promise<Stats> {
  // JS reports minutes WEST of UTC; the backend wants minutes EAST.
  const tzOffset = -new Date().getTimezoneOffset()
  const { data } = await client.get<Stats>('/stats', { params: { tz_offset_minutes: tzOffset } })
  return data
}

/** Spaced repetition: the cards due now (oldest first) plus deck statistics. */
export async function fetchSrsDue(): Promise<SrsDue> {
  const { data } = await client.get<SrsDue>('/srs/due')
  return data
}

/** Rate one flashcard (SM-2); returns its new schedule, the updated stats and the next due card. */
export async function reviewCard(cardId: number, rating: SrsRating): Promise<ReviewResponse> {
  const { data } = await client.post<ReviewResponse>(`/srs/review/${cardId}`, { rating })
  return data
}

/** Pull the human-readable message out of a FastAPI error response. */
export function errorMessage(err: unknown, fallback: string): string {
  if (axios.isAxiosError(err)) {
    const detail = err.response?.data?.detail
    if (typeof detail === 'string') return detail
    if (Array.isArray(detail) && detail[0]?.msg) return detail[0].msg
  }
  return fallback
}

/** Turn a stored relative path like "pdfs/x.pdf" into a full URL. */
export function pdfUrl(path: string): string {
  return `${API_BASE_URL}/files/${path}`
}
