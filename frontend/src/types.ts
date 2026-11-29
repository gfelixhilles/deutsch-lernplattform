// TypeScript mirrors of the backend response schemas (backend/models.py).

export interface Lesson {
  id: number
  title: string
  grammar_topic: string
  level: string
  pdf_file_path: string | null
  // Filled for lessons Gemini generated from the curriculum (no PDF).
  // The *_json fields are JSON text, parsed in LessonEbookReader.
  reading_text?: string | null // plain text, no picture markers
  reading_sections_json?: string | null // ReadingSection[]
  vocabulary_json?: string | null // VocabularyItem[]
  grammar_explanation_pt_br?: string | null // GitHub-flavoured Markdown
  grammar_diagram_mermaid?: string | null // Mermaid flowchart source
  wikimedia_images_json?: string | null // WikimediaImage[]
  ai_illustrations_json?: string | null // AIIllustration[]
}

export interface ReadingSection {
  subheading: string
  /** Paragraphs separated by blank lines; pictures are placed with [WIKIPEDIA_IMG_1] / [AI_ILLUSTRATION_2] markers */
  german_text: string
  historical_note_pt_br: string
}

export interface VocabularyItem {
  word: string
  article_gender: 'der' | 'die' | 'das' | 'none'
  plural: string
  translation_pt_br: string
  example_sentence: string
}

/** A real image from Wikimedia Commons, with what its caption must credit. */
export interface WikimediaImage {
  marker: string // "WIKIPEDIA_IMG_1"
  title: string
  image_url: string
  page_url: string
  description: string
  artist: string
  license: string
}

/** An SVG illustration written by Gemini (sanitised by the backend). */
export interface AIIllustration {
  marker: string // "AI_ILLUSTRATION_1"
  title: string
  svg_code: string
  caption_pt_br: string
}

export type ExerciseType = 'gap-fill' | 'translation' | 'true-false' | 'multiple-choice' | 'scrambled' | 'free-writing'

export interface Exercise {
  id: number
  lesson_id: number
  exercise_type: ExerciseType
  question_text: string
  /** multiple-choice: the 4 choices */
  options?: string[] | null
  /** scrambled (Schüttelsatz): the word chips, already shuffled */
  scrambled_words?: string[] | null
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
  /** For free-writing: a sample answer (Musterlösung) */
  correct_answer: string
  /** The rule behind the answer, in Portuguese (only known after answering) */
  explanation_pt_br?: string | null
  /** free-writing: the AI tutor's correction; is_correct = score >= 6 */
  correction?: FreeTextCorrection | null
  // Auto-progression: set on the answer that completes a curriculum lesson with 100%.
  lesson_completed?: boolean
  next_lesson_id?: number | null
  curriculum_finished?: boolean
  generation_error?: string | null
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

// ---------------------------------------------------------------------------
// Spaced repetition (SM-2)
// ---------------------------------------------------------------------------

/** 1 Errei (Again) · 2 Difícil (Hard) · 3 Bom (Good) · 4 Fácil (Easy) */
export type SrsRating = 1 | 2 | 3 | 4

export interface ReviewCard {
  id: number
  lesson_id: number
  lesson_title: string
  card_type: 'vocabulary' | 'grammar'
  front_prompt: string // first line = the prompt, further lines = hints
  back_answer: string // first line = the answer, then example sentence / "Regra: …"
  answer_key: string // what the active-recall input is compared with
  ease_factor: number
  interval_days: number
  repetitions: number
  next_review_at: string
  /** Days until the next review for each rating, keys "1".."4" */
  interval_preview: Record<string, number>
}

export interface SrsStats {
  due_count: number
  total_cards: number
  mastered_count: number // interval >= 21 days
  new_count: number
  next_due_at: string | null // earliest upcoming review when nothing is due
}

export interface SrsDue extends SrsStats {
  cards: ReviewCard[]
}

export interface ReviewResponse {
  card: ReviewCard
  stats: SrsStats
  next_card: ReviewCard | null
}
