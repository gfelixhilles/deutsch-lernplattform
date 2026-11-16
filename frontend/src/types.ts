// TypeScript mirrors of the backend response schemas (backend/models.py).

export interface Lesson {
  id: number
  title: string
  grammar_topic: string
  level: string
  pdf_file_path: string | null
}

export type ExerciseType = 'gap-fill' | 'translation' | 'true-false' | 'scrambled'

export interface Exercise {
  id: number
  lesson_id: number
  exercise_type: ExerciseType
  question_text: string
}

export interface LessonWithExercises extends Lesson {
  exercises: Exercise[]
}

export interface AttemptResult {
  id: number
  exercise_id: number
  user_answer: string
  is_correct: boolean
  timestamp: string
  correct_answer: string
}

/** One try ("Versuch") of a lesson: each exercise can be answered once per trial. */
export interface Trial {
  id: number
  lesson_id: number
  started_at: string
  exercise_count: number
  answers: AttemptResult[]
}

/** Gemini's correction of a free German text (POST /api/exercises/correct-free-text). */
export interface FreeTextCorrection {
  corrected_text: string
  score: number // 0..10
  feedback_pt_br: string
}

// ---- Lesson upload ----------------------------------------------------------

export interface ExerciseDraft {
  exercise_type: ExerciseType
  question_text: string
  correct_answer: string
}

/** Draft lesson from POST /api/lessons/generate/{local|ai}. Empty strings / null = not detected. */
export interface GeneratedLesson {
  title: string
  grammar_topic: string
  level: string | null
  exercises: ExerciseDraft[]
}

export interface NewLesson {
  title: string
  grammar_topic: string
  level: string
  exercises: ExerciseDraft[]
  pdf: File | null
}

// ---- Progress statistics (GET /api/stats, see backend/stats.py) ------------

export interface Totals {
  lessons: number
  exercises: number
  attempts: number
  correct_attempts: number
  accuracy: number | null // 0..1
  exercises_attempted: number
  exercises_mastered: number
  lessons_completed: number // latest try perfect
  lessons_to_retry: number // latest try had mistakes
}

export interface Streak {
  current_days: number
  longest_days: number
  active_days: number
  last_activity: string | null
}

export interface DayActivity {
  date: string // YYYY-MM-DD in your local calendar
  attempts: number
  correct: number
}

export interface GroupAccuracy {
  key: string
  attempts: number
  correct: number
  accuracy: number | null
}

export interface TrialSummary {
  id: number
  started_at: string
  answered: number
  correct: number
  total: number
  complete: boolean
}

export type LessonStatus = 'not-started' | 'in-progress' | 'needs-retry' | 'perfect'

export interface LessonProgress {
  id: number
  title: string
  level: string
  grammar_topic: string
  exercise_count: number
  exercises_attempted: number
  exercises_mastered: number
  attempts: number
  accuracy: number | null
  last_activity: string | null
  trials: number
  last_trial: TrialSummary | null
  status: LessonStatus
}

export interface TopicMistake {
  exercise_id: number
  lesson_id: number
  question_text: string
  user_answer: string
  correct_answer: string
}

export interface TopicFocus {
  topic: string
  exercises: number
  open_mistakes: number
  attempts: number
  correct: number
  accuracy: number | null
  lessons: { id: number; title: string; level: string; status: LessonStatus; last_trial: TrialSummary | null }[]
  mistakes: TopicMistake[]
}

export interface WeakExercise {
  exercise_id: number
  lesson_id: number
  lesson_title: string
  question_text: string
  correct_answer: string
  attempts: number
  wrong: number
  accuracy: number
}

export interface RecentAttempt {
  id: number
  exercise_id: number
  lesson_id: number
  lesson_title: string
  question_text: string
  user_answer: string
  correct_answer: string
  is_correct: boolean
  timestamp: string
}

export interface Stats {
  totals: Totals
  streak: Streak
  activity: DayActivity[]
  by_level: GroupAccuracy[]
  by_type: GroupAccuracy[]
  lessons: LessonProgress[]
  focus_topics: TopicFocus[]
  weak_exercises: WeakExercise[]
  recent_attempts: RecentAttempt[]
}
