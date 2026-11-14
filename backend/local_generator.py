"""Free, offline exercise generator - no AI, no API key, no costs.

How it works:
1. Extract the text of the PDF with pypdf.
2. Cut it into sentences and keep the ones that look like normal German sentences.
3. Guess the lesson's grammar topic from keywords ("Akkusativ", "Modalverben", ...).
4. In each sentence, blank out ONE word that practises that topic - e.g. an
   inflected article ("den"), a pronoun ("mir"), a modal verb ("kann") - and add
   a hint in parentheses ("(ein)", "(ich)", "(können)").

Limits (that's what the Claude button is for):
- Only gap-fill exercises (translations need a model that writes English).
- Sentences come from the PDF itself.
- Scanned PDFs (images of pages) contain no text, so nothing can be extracted.
"""

import io
import re
from pathlib import Path
from typing import Callable, Optional

from pypdf import PdfReader
from pypdf.errors import PdfReadError

from generator import GeneratedExercise, GeneratedLesson, GenerationError

# ---------------------------------------------------------------------------
# Word lists: which words can become a gap, and which hint the learner gets.
# Each category maps a lower-case word to its hint.
# ---------------------------------------------------------------------------

DEF_ARTICLES = {w: "bestimmter Artikel" for w in ("den", "dem", "des")}

INDEF_ARTICLES = {
    f"{base}{ending}": base
    for base in ("ein", "kein")
    for ending in ("e", "en", "em", "er", "es")
}

POSSESSIVES = {
    **{f"{base}{ending}": base for base in ("mein", "dein", "sein", "unser") for ending in ("e", "en", "em", "er", "es")},
    **{f"ihr{ending}": "ihr" for ending in ("e", "en", "em", "er", "es")},
    **{f"eur{ending}": "euer" for ending in ("e", "en", "em", "er", "es")},
}

PRONOUNS = {
    "mich": "ich", "mir": "ich", "dich": "du", "dir": "du", "ihn": "er", "ihm": "er",
    "uns": "wir", "euch": "ihr", "ihnen": "sie",
}

REFLEXIVE = {"sich": "Reflexivpronomen"}


def _conjugations(infinitive: str, forms: str) -> dict[str, str]:
    return {form: infinitive for form in forms.split()}


MODALS = {
    **_conjugations("können", "kann kannst könnt konnte konntest konnten"),
    **_conjugations("müssen", "muss musst müsst musste musstest mussten"),
    **_conjugations("wollen", "will willst wollt wollte wolltest wollten"),
    **_conjugations("dürfen", "darf darfst dürft durfte durftest durften"),
    **_conjugations("sollen", "soll sollst sollt sollte solltest sollten"),
    **_conjugations("möchten", "möchte möchtest möchtet"),
}

AUXILIARIES = {
    **_conjugations("sein", "bin bist ist sind seid war warst waren wart"),
    **_conjugations("haben", "habe hast hat habt hatte hattest hatten"),
    **_conjugations("werden", "werde wirst wird werdet wurde wurdest wurden"),
}

PREPOSITIONS = {
    w: "Präposition"
    for w in (
        "mit nach bei seit von zu aus für durch gegen ohne um auf an über unter vor hinter "
        "neben zwischen wegen trotz während zum zur beim vom im am ins"
    ).split()
}

CONJUNCTIONS = {w: "Konjunktion" for w in "weil dass obwohl wenn ob damit denn sondern deshalb trotzdem".split()}

CATEGORIES: dict[str, dict[str, str]] = {
    "def_article": DEF_ARTICLES,
    "indef_article": INDEF_ARTICLES,
    "possessive": POSSESSIVES,
    "pronoun": PRONOUNS,
    "reflexive": REFLEXIVE,
    "modal": MODALS,
    "auxiliary": AUXILIARIES,
    "preposition": PREPOSITIONS,
    "conjunction": CONJUNCTIONS,
}

# Keyword found in the PDF -> (topic name shown in the form, categories to practise, most important first)
TOPICS: list[tuple[tuple[str, ...], str, list[str]]] = [
    (("akkusativ",), "Akkusativ", ["indef_article", "def_article", "possessive", "pronoun"]),
    (("dativ",), "Dativ", ["def_article", "indef_article", "possessive", "pronoun"]),
    (("genitiv",), "Genitiv", ["def_article", "indef_article", "possessive"]),
    (("modalverb",), "Modalverben", ["modal"]),
    (("perfekt",), "Perfekt", ["auxiliary"]),
    (("präteritum",), "Präteritum", ["auxiliary", "modal"]),
    (("präposition",), "Präpositionen", ["preposition", "def_article"]),
    (("reflexiv",), "Reflexive Verben", ["reflexive", "pronoun"]),
    (("possessiv",), "Possessivartikel", ["possessive"]),
    (("personalpronom", "pronomen"), "Personalpronomen", ["pronoun"]),
    (("nebensatz", "nebensätze", "konjunktion"), "Nebensätze", ["conjunction"]),
    (("artikel",), "Artikel", ["indef_article", "def_article"]),
]
# Prepositions and conjunctions are often ambiguous, so they're only used when they ARE the topic.
DEFAULT_CATEGORIES = ["indef_article", "possessive", "pronoun", "modal", "def_article", "auxiliary"]

# Used to tell German sentences from English ones (and from tables / word lists).
GERMAN_HINTS = set(
    "ich du er sie es wir ihr der die das den dem des ein eine einen einem ist sind bin hat habe "
    "nicht und mit zu auf für von im in ist kann muss wird auch noch sehr heute gern".split()
)
ENGLISH_HINTS = set("the is are and of to you he she we they this that with have has".split())

WORD_RE = re.compile(r"[A-Za-zÄÖÜäöüß]+")
LEVEL_RE = re.compile(r"\b(A1|A2|B1|B2|C1|C2)\b")


# ---------------------------------------------------------------------------
# Text helpers
# ---------------------------------------------------------------------------


def _extract_text(pdf_bytes: bytes) -> list[str]:
    """Return the text of each page."""
    try:
        reader = PdfReader(io.BytesIO(pdf_bytes))
        return [page.extract_text() or "" for page in reader.pages]
    except (PdfReadError, ValueError, KeyError) as exc:
        raise GenerationError(422, f"Could not read this PDF ({exc.__class__.__name__}).")


def _sentences(text: str) -> list[str]:
    """Split PDF text into clean single sentences."""
    text = re.sub(r"(\w)-\n([a-zäöüß])", r"\1\2", text)  # undo hyphenation at line ends

    # Join a line with the previous one when the sentence clearly continues: the previous line
    # has no final punctuation AND either the new line starts lower-case, or the previous line
    # is long and ends in a lower-case word ("... bei meiner Tante in" + "Berlin und ...").
    # Short lines without punctuation are treated as headings and stay separate.
    blocks: list[str] = []
    for line in (l.strip() for l in text.splitlines()):
        if not line:
            continue
        prev = blocks[-1] if blocks else ""
        continues = prev and not re.search(r"[.!?:]$", prev) and (
            line[0].islower() or (len(prev.split()) >= 6 and prev.split()[-1][0].islower())
        )
        if continues:
            blocks[-1] += " " + line
        else:
            blocks.append(line)

    result = []
    for block in blocks:
        for sentence in re.split(r"(?<=[.!?])\s+", block):
            sentence = sentence.strip()
            sentence = re.sub(r"^(\d+[.)]|[a-z]\)|[•\-–*])\s+", "", sentence)  # numbering / bullets
            if ":" in sentence:  # "Beispiel: Ich sehe den Hund." -> "Ich sehe den Hund."
                sentence = sentence.rsplit(":", 1)[1].strip()
            result.append(sentence)
    return result


def _is_usable(sentence: str) -> bool:
    if not re.match(r"^[A-ZÄÖÜ„\"]", sentence) or not re.search(r"[.!?]$", sentence):
        return False
    if re.search(r"___|\.\.\.|…|->|=|/|\d|https?:", sentence):
        return False  # existing exercises, tables, formulas, numbers, links
    words = [w.lower() for w in WORD_RE.findall(sentence)]
    if not 4 <= len(words) <= 22:
        return False
    german = sum(w in GERMAN_HINTS for w in words)
    english = sum(w in ENGLISH_HINTS for w in words)
    return german >= (1 if len(words) <= 6 else 2) and english < german


def _guess_topic(text: str) -> tuple[str, list[str]]:
    lowered = text.casefold()
    best = max(TOPICS, key=lambda t: sum(lowered.count(k) for k in t[0]))
    if sum(lowered.count(k) for k in best[0]) == 0:
        return "", DEFAULT_CATEGORIES
    return best[1], best[2]


def _guess_title(pages: list[str], filename: Optional[str]) -> str:
    for line in (pages[0] if pages else "").splitlines():
        line = line.strip()
        if 3 <= len(line) <= 80 and re.search(r"[A-Za-zÄÖÜäöü]{3}", line):
            return line
    if filename:
        return re.sub(r"[_-]+", " ", Path(filename).stem).strip().title()
    return ""


def _make_gap(sentence: str, categories: list[str]) -> Optional[tuple[str, GeneratedExercise]]:
    """Blank out the first word that belongs to the most important category."""
    matches = list(WORD_RE.finditer(sentence))
    for category in categories:
        table = CATEGORIES[category]
        for m in matches:
            word = m.group()
            hint = table.get(word.lower())
            if hint is None or hint == word.lower():
                continue  # not in this category, or the hint would give the answer away
            question = f"{sentence[: m.start()]}___{sentence[m.end():]} ({hint})"
            return category, GeneratedExercise(exercise_type="gap-fill", question_text=question, correct_answer=word)
    return None


# ---------------------------------------------------------------------------
# Public function
# ---------------------------------------------------------------------------


def generate_exercises_locally(pdf_bytes: bytes, count: int = 10, filename: Optional[str] = None) -> GeneratedLesson:
    pages = _extract_text(pdf_bytes)
    full_text = "\n".join(pages)
    if len(full_text.strip()) < 30:
        raise GenerationError(
            422,
            "No text found in this PDF - it is probably scanned (pictures of pages). "
            "Use 'Mit Claude verbessern', or add the exercises by hand.",
        )

    topic, categories = _guess_topic(full_text)

    # One candidate per sentence, grouped by category, in document order.
    seen: set[str] = set()
    by_category: dict[str, list[GeneratedExercise]] = {c: [] for c in categories}
    for sentence in _sentences(full_text):
        if sentence in seen or not _is_usable(sentence):
            continue
        seen.add(sentence)
        gap = _make_gap(sentence, categories)
        if gap:
            by_category[gap[0]].append(gap[1])

    # Round-robin over the categories so the exercises are varied.
    exercises: list[GeneratedExercise] = []
    while len(exercises) < count and any(by_category.values()):
        for category in categories:
            if by_category[category] and len(exercises) < count:
                exercises.append(by_category[category].pop(0))

    if not exercises:
        raise GenerationError(
            422,
            "Couldn't find German sentences suitable for exercises in this PDF. "
            "Try 'Mit Claude verbessern', or add the exercises by hand.",
        )

    level = LEVEL_RE.search(full_text)
    return GeneratedLesson(
        title=_guess_title(pages, filename),
        grammar_topic=topic,
        level=level.group(1) if level else None,
        exercises=exercises,
    )
