"""Leitor de russo: servidor local (tudo offline)."""
from __future__ import annotations

import csv
import hashlib
import io
import json
import os
import random
import re
import shutil
import sqlite3
import threading
import time
import uuid
import wave
from pathlib import Path

import pymorphy3
from fastapi import FastAPI, File, HTTPException, UploadFile
from fastapi.responses import FileResponse, RedirectResponse, Response
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / "data"
BOOKS = ROOT / "books"
WEB = ROOT / "web"
AUDIO_CACHE = DATA / "audio_cache"
for d in (DATA, BOOKS, AUDIO_CACHE):
    d.mkdir(exist_ok=True)

app = FastAPI(title="Leitor de russo")
morph = pymorphy3.MorphAnalyzer()

# --------------------------------------------------------------------------- db
APP_DB = DATA / "app.db"
_db_lock = threading.Lock()


def app_db() -> sqlite3.Connection:
    db = sqlite3.connect(APP_DB, check_same_thread=False)
    db.row_factory = sqlite3.Row
    return db


with app_db() as _db:
    _db.executescript(
        """
        CREATE TABLE IF NOT EXISTS books (
            id TEXT PRIMARY KEY, title TEXT, filename TEXT,
            page INTEGER DEFAULT 1, zoom REAL DEFAULT 1.3, added REAL);
        CREATE TABLE IF NOT EXISTS words (
            id INTEGER PRIMARY KEY AUTOINCREMENT, lemma TEXT, form TEXT,
            stressed TEXT, meaning TEXT, sentence TEXT, sentence_pt TEXT,
            book_id TEXT, page INTEGER, created REAL);
        CREATE TABLE IF NOT EXISTS reviews (
            id INTEGER PRIMARY KEY AUTOINCREMENT, word_id INTEGER, ts REAL,
            grade INTEGER, was_new INTEGER, before TEXT);
        """
    )
    _cols = {r[1] for r in _db.execute("PRAGMA table_info(words)")}
    for _c, _t in [("state", "TEXT DEFAULT 'new'"), ("due", "REAL DEFAULT 0"),
                   ("ivl", "REAL DEFAULT 0"), ("ease", "REAL DEFAULT 2.5"),
                   ("step", "INTEGER DEFAULT 0"), ("reps", "INTEGER DEFAULT 0"),
                   ("lapses", "INTEGER DEFAULT 0")]:
        if _c not in _cols:
            _db.execute(f"ALTER TABLE words ADD COLUMN {_c} {_t}")

DICT_DB = DATA / "dict.sqlite"
_dict = sqlite3.connect(DICT_DB, check_same_thread=False) if DICT_DB.exists() else None


def key(s: str) -> str:
    return s.lower().replace("́", "").replace("̀", "").replace("ё", "е").strip()


# ----------------------------------------------------------------- gramática PT
GRAMMEMES = {
    "NOUN": "substantivo", "ADJF": "adjetivo", "ADJS": "adjetivo (forma curta)",
    "COMP": "comparativo", "VERB": "verbo", "INFN": "verbo (infinitivo)",
    "PRTF": "particípio", "PRTS": "particípio (forma curta)",
    "GRND": "gerúndio (деепричастие)", "NUMR": "numeral", "ADVB": "advérbio",
    "NPRO": "pronome", "PRED": "predicativo", "PREP": "preposição",
    "CONJ": "conjunção", "PRCL": "partícula", "INTJ": "interjeição",
    "nomn": "nominativo", "gent": "genitivo", "datv": "dativo", "accs": "acusativo",
    "ablt": "instrumental", "loct": "preposicional", "voct": "vocativo",
    "gen2": "genitivo partitivo", "acc2": "acusativo 2", "loc2": "locativo",
    "sing": "singular", "plur": "plural",
    "masc": "masculino", "femn": "feminino", "neut": "neutro", "ms-f": "comum de dois",
    "perf": "perfectivo", "impf": "imperfectivo",
    "pres": "presente", "past": "passado", "futr": "futuro",
    "1per": "1ª pessoa", "2per": "2ª pessoa", "3per": "3ª pessoa",
    "impr": "imperativo", "actv": "voz ativa", "pssv": "voz passiva",
    "anim": "animado", "inan": "inanimado",
    "tran": "transitivo", "intr": "intransitivo",
}


def tag_pt(tag) -> list[str]:
    out = []
    for attr in ("POS", "case", "number", "gender", "aspect", "tense", "person",
                 "mood", "voice", "transitivity", "animacy"):
        g = getattr(tag, attr, None)
        if g and g in GRAMMEMES:
            out.append(GRAMMEMES[g])
    return out


# ------------------------------------------------------------------- tradução
# Motor padrão: Argos Translate (russo → inglês → português), offline.
# Opcional: NLLB-200 600M (LEITOR_MOTOR=nllb). Testado com o livro de boxe, o
# NLLB-600M perdeu trechos de frases e foi 3-5x mais lento, por isso fica desligado.
# Toda tradução fica salva em data/app.db (tabela mt_cache): da segunda vez é instantânea.
_tr_lock = threading.Lock()
NLLB_DIR = DATA / "models" / "nllb-600m-int8"
NLLB_CODES = {"ru": "rus_Cyrl", "en": "eng_Latn", "pt": "por_Latn"}
_nllb = None
_argos: dict = {}

with app_db() as _db:
    _db.executescript(
        """
        CREATE TABLE IF NOT EXISTS mt_cache (
            engine TEXT, src TEXT, dst TEXT, text TEXT, result TEXT, created REAL,
            PRIMARY KEY (engine, src, dst, text));
        CREATE TABLE IF NOT EXISTS mine (
            kind TEXT, key TEXT, text TEXT, original TEXT, updated REAL,
            PRIMARY KEY (kind, key));
        """
    )


def engine() -> str:
    if os.environ.get("LEITOR_MOTOR") == "nllb" and (NLLB_DIR / "model.bin").exists():
        return "nllb"
    return "argos"


def _nllb_translate(texts: list[str], src: str, dst: str) -> list[str]:
    global _nllb
    if _nllb is None:
        import ctranslate2
        import sentencepiece as spm
        # o tokenizador "rápido" do transformers troca « — » por <unk>; o
        # SentencePiece original não tem esse problema
        _nllb = (
            ctranslate2.Translator(str(NLLB_DIR), device="cpu", compute_type="int8",
                                   intra_threads=4),
            spm.SentencePieceProcessor(model_file=str(NLLB_DIR / "sentencepiece.bpe.model")),
        )
    tr, sp = _nllb
    batch = [sp.encode(t, out_type=str) + ["</s>", NLLB_CODES[src]] for t in texts]
    res = tr.translate_batch(batch, target_prefix=[[NLLB_CODES[dst]]] * len(batch),
                             beam_size=4, max_decoding_length=400,
                             no_repeat_ngram_size=4)
    return [sp.decode(r.hypotheses[0][1:]) for r in res]


def _argos_translate(text: str, src: str, dst: str) -> str:
    import argostranslate.translate as at
    def get(a, b):
        if (a, b) not in _argos:
            langs = {l.code: l for l in at.get_installed_languages()}
            _argos[(a, b)] = langs[a].get_translation(langs[b])
        return _argos[(a, b)]
    if src == "ru" and dst == "pt":
        return get("en", "pt").translate(get("ru", "en").translate(text))
    return get(src, dst).translate(text)


def translate_many(texts: list[str], src: str = "ru", dst: str = "pt") -> list[str]:
    """Traduz uma lista, usando e alimentando o cache em disco."""
    eng = engine()
    texts = [t.strip() for t in texts]
    out: dict[str, str] = {}
    with app_db() as db:
        for t in set(texts):
            r = db.execute("SELECT result FROM mt_cache WHERE engine=? AND src=? AND dst=? AND text=?",
                           (eng, src, dst, t)).fetchone()
            if r:
                out[t] = r[0]
    missing = [t for t in dict.fromkeys(texts) if t and t not in out]
    if missing:
        with _tr_lock:
            if eng == "nllb":
                done = []
                for i in range(0, len(missing), 8):
                    done += _nllb_translate(missing[i:i + 8], src, dst)
            else:
                done = [_argos_translate(t, src, dst) for t in missing]
        with _db_lock, app_db() as db:
            db.executemany("INSERT OR REPLACE INTO mt_cache VALUES (?,?,?,?,?,?)",
                           [(eng, src, dst, t, r, time.time()) for t, r in zip(missing, done)])
        out.update(zip(missing, done))
    return [out.get(t, "") for t in texts]


# divide um trecho em frases (o NLLB traduz melhor frase por frase)
SENT_SPLIT = re.compile(r"(?<=[.!?…])\s+(?=[«\"(\[—–-]?\s*[A-ZА-ЯЁ0-9])")


def translate(text: str, src: str = "ru", dst: str = "pt") -> str:
    text = text.strip()
    if not text:
        return ""
    parts = [p for p in SENT_SPLIT.split(text) if p.strip()]
    return " ".join(translate_many(parts, src, dst))


def norm_sentence(s: str) -> str:
    return re.sub(r"\s+", " ", key(s))


def get_mine(kind: str, k: str) -> str | None:
    with app_db() as db:
        r = db.execute("SELECT text FROM mine WHERE kind=? AND key=?", (kind, k)).fetchone()
    return r[0] if r else None


# ------------------------------------------------------------------ dicionário
def dict_entries(lemma: str) -> list[dict]:
    if not _dict:
        return []
    rows = _dict.execute("SELECT data FROM entries WHERE key=?", (key(lemma),)).fetchall()
    return [json.loads(r[0]) for r in rows]


def stressed_form(form: str, lemma: str) -> str | None:
    if not _dict:
        return None
    rows = _dict.execute(
        "SELECT stressed FROM forms WHERE key=? AND lemma_key=?", (key(form), key(lemma))
    ).fetchall()
    if rows:
        return rows[0][0]
    return None


_P = r"(?:[^()]|\([^()]*\))*"  # aceita um nível de parênteses aninhados
CYR_PAREN = re.compile(r"\s*\(" + _P + r"[Ѐ-ӿ]" + _P + r"\)")


def clean_gloss(g: str) -> str:
    return re.sub(r"\s+", " ", g).strip()


@app.get("/api/lookup")
def lookup(word: str):
    word = word.strip().strip("¬-")
    parses = morph.parse(word)
    seen = set()
    analyses = []
    for p in parses:
        if p.score < 0.02 and analyses:
            continue
        lemma = p.normal_form
        sig = (lemma, str(p.tag))
        if sig in seen:
            continue
        seen.add(sig)
        analyses.append({"lemma": lemma, "grammar": tag_pt(p.tag), "score": round(p.score, 3)})
    lemmas = []
    for a in analyses:
        if a["lemma"] not in lemmas:
            lemmas.append(a["lemma"])
    if key(word) not in [key(l) for l in lemmas]:
        lemmas.append(word.lower())  # o próprio verbete (ex.: formas com entrada própria)

    entries = []
    for lemma in lemmas[:4]:
        for e in dict_entries(lemma):
            senses = [s for s in e["senses"] if "form-of" not in s.get("tags", [])]
            if not senses:
                # verbete que só diz "forma de X": útil apenas se não houver mais nada
                if any(x["lemma"] != lemma for x in entries) or len(lemmas) > 1:
                    continue
                senses = e["senses"]
            entries.append({
                "lemma": lemma,
                "stressed": e["stressed"],
                "pos": e["pos"],
                "ipa": e["ipa"],
                "audio": e["audio"],
                "senses_en": [clean_gloss(s["gloss"]) for s in senses[:6]],
            })
    # traduz as definições em lote (uma chamada só)
    if entries:
        flat = [g for e in entries for g in e["senses_en"]]
        # trechos em russo dentro da definição (ex.: "(perfective: подели́ться)")
        # não passam pelo tradutor, que os estragaria; voltam intactos no fim
        kept = [" ".join(CYR_PAREN.findall(g)) for g in flat]
        bare = [CYR_PAREN.sub("", g).strip(" ,;") or g for g in flat]
        pt = translate_many(bare, "en", "pt")
        pt = [f"{t} {k}".strip() if k else t for t, k in zip(pt, kept)]
        # se ainda sobrou russo solto (ex.: "alternative spelling of боксёр"), o
        # tradutor o estragaria: nesses casos mostra só a definição original
        pt = [None if re.search(r"[Ѐ-ӿ]", b) else t for t, b in zip(pt, bare)]
        i = 0
        for e in entries:
            e["senses_pt"] = pt[i:i + len(e["senses_en"])]
            i += len(e["senses_en"])

    stressed = None
    for l in lemmas:
        stressed = stressed_form(word, l)
        if stressed:
            break
    if not stressed:
        for e in entries:
            if key(e["stressed"]) == key(word):
                stressed = e["stressed"]
                break
    main_lemma = analyses[0]["lemma"] if analyses else word.lower()
    return {
        "word": word,
        "stressed": stressed,
        "analyses": analyses[:4],
        "entries": entries,
        "fallback_pt": None if entries else translate(word),
        "mine": get_mine("word", key(main_lemma)),
        "engine": engine(),
    }


class TextIn(BaseModel):
    text: str


@app.post("/api/translate")
def api_translate(body: TextIn):
    text = re.sub(r"¬\s*", "", body.text)
    text = re.sub(r"\s+", " ", text).strip()
    if len(text) > 5000:
        raise HTTPException(400, "Trecho muito longo (máx. 5000 caracteres)")
    t0 = time.time()
    return {"text": text, "pt": translate(text), "mine": get_mine("sentence", norm_sentence(text)),
            "engine": engine(), "seconds": round(time.time() - t0, 2)}


class MineIn(BaseModel):
    kind: str          # "word" (chave = forma de dicionário) ou "sentence"
    key: str
    text: str          # vazio = apagar
    original: str | None = None


@app.put("/api/mine")
def save_mine(m: MineIn):
    if m.kind not in ("word", "sentence"):
        raise HTTPException(400, "tipo inválido")
    k = key(m.key) if m.kind == "word" else norm_sentence(m.key)
    with _db_lock, app_db() as db:
        if m.text.strip():
            db.execute("INSERT OR REPLACE INTO mine VALUES (?,?,?,?,?)",
                       (m.kind, k, m.text.strip(), m.original or m.key, time.time()))
        else:
            db.execute("DELETE FROM mine WHERE kind=? AND key=?", (m.kind, k))
    return {"ok": True}


@app.get("/api/mine")
def list_mine():
    with app_db() as db:
        return [dict(r) for r in db.execute("SELECT * FROM mine ORDER BY updated DESC")]


# ----------------------------------------------- gravações nativas (Wikimedia)
NATIVE = DATA / "native_audio"
NATIVE.mkdir(exist_ok=True)


@app.get("/api/native")
def native_audio(url: str):
    """Baixa a gravação do Wikimedia Commons uma vez; depois serve do disco."""
    if not url.startswith("https://upload.wikimedia.org/"):
        raise HTTPException(400, "fonte não permitida")
    ext = Path(url).suffix.lower() if Path(url).suffix.lower() in (".ogg", ".mp3", ".oga", ".wav") else ".ogg"
    out = NATIVE / (hashlib.sha1(url.encode()).hexdigest() + ext)
    if not out.exists():
        import urllib.request
        req = urllib.request.Request(url, headers={"User-Agent": "LeitorRusso/1.0 (leitor pessoal offline)"})
        try:
            with urllib.request.urlopen(req, timeout=15) as r:
                data = r.read(5_000_000)
        except Exception as e:  # noqa: BLE001
            raise HTTPException(502, f"Sem internet para baixar a gravação: {e}") from e
        out.write_bytes(data)
    media = {".mp3": "audio/mpeg", ".wav": "audio/wav"}.get(ext, "audio/ogg")
    return FileResponse(out, media_type=media)


# ------------------------------------------------------------------------ áudio
VOICES = {p.stem: p for p in (DATA / "voices").glob("*.onnx")}
_voice_cache: dict = {}
_tts_lock = threading.Lock()


def _voice(name: str):
    if name not in _voice_cache:
        try:
            from piper_tts import PiperVoice  # type: ignore
        except ImportError:
            from piper import PiperVoice
        _voice_cache[name] = PiperVoice.load(str(VOICES[name]))
    return _voice_cache[name]


@app.get("/api/voices")
def voices():
    return sorted(VOICES)


@app.get("/api/tts")
def tts(text: str, voice: str = "ru_RU-irina-medium", slow: bool = False):
    text = re.sub(r"¬\s*", "", text).strip()[:2000]
    if voice not in VOICES:
        raise HTTPException(404, "voz não encontrada")
    h = hashlib.sha1(f"{voice}|{slow}|{text}".encode()).hexdigest()
    out = AUDIO_CACHE / f"{h}.wav"
    if not out.exists():
        try:
            from piper import SynthesisConfig
            cfg = SynthesisConfig(length_scale=1.35 if slow else 1.0)
        except ImportError:
            cfg = None
        with _tts_lock:
            v = _voice(voice)
            tmp = out.with_suffix(".tmp")
            with wave.open(str(tmp), "wb") as w:
                v.synthesize_wav(text, w, syn_config=cfg) if cfg else v.synthesize_wav(text, w)
            tmp.rename(out)
    return FileResponse(out, media_type="audio/wav")


# ---------------------------------------------------------------------- livros
@app.get("/api/books")
def list_books():
    with app_db() as db:
        return [dict(r) for r in db.execute("SELECT * FROM books ORDER BY added DESC")]


@app.post("/api/books")
async def upload_book(file: UploadFile = File(...)):
    if not file.filename.lower().endswith(".pdf"):
        raise HTTPException(400, "Envie um arquivo PDF")
    bid = uuid.uuid4().hex[:12]
    dest = BOOKS / f"{bid}.pdf"
    with dest.open("wb") as f:
        shutil.copyfileobj(file.file, f)
    title = Path(file.filename).stem.replace("_", " ")
    with _db_lock, app_db() as db:
        db.execute("INSERT INTO books (id,title,filename,added) VALUES (?,?,?,?)",
                   (bid, title, dest.name, time.time()))
    return {"id": bid, "title": title}


@app.get("/api/books/{bid}")
def get_book(bid: str):
    with app_db() as db:
        r = db.execute("SELECT * FROM books WHERE id=?", (bid,)).fetchone()
    if not r:
        raise HTTPException(404)
    return dict(r)


@app.get("/api/books/{bid}/file")
def book_file(bid: str):
    b = get_book(bid)
    return FileResponse(BOOKS / b["filename"], media_type="application/pdf")


class Progress(BaseModel):
    page: int
    zoom: float | None = None


@app.put("/api/books/{bid}/progress")
def save_progress(bid: str, p: Progress):
    with _db_lock, app_db() as db:
        db.execute("UPDATE books SET page=?, zoom=COALESCE(?, zoom) WHERE id=?",
                   (p.page, p.zoom, bid))
    return {"ok": True}


@app.delete("/api/books/{bid}")
def delete_book(bid: str):
    b = get_book(bid)
    with _db_lock, app_db() as db:
        db.execute("DELETE FROM books WHERE id=?", (bid,))
    (BOOKS / b["filename"]).unlink(missing_ok=True)
    return {"ok": True}


# ----------------------------------------------------------------- vocabulário
class WordIn(BaseModel):
    lemma: str
    form: str
    stressed: str | None = None
    meaning: str | None = None
    sentence: str | None = None
    sentence_pt: str | None = None
    book_id: str | None = None
    page: int | None = None


@app.post("/api/words")
def save_word(w: WordIn):
    with _db_lock, app_db() as db:
        exists = db.execute("SELECT id FROM words WHERE lemma=? AND book_id IS ?",
                            (w.lemma, w.book_id)).fetchone()
        if exists:
            return {"id": exists[0], "duplicate": True}
        cur = db.execute(
            "INSERT INTO words (lemma,form,stressed,meaning,sentence,sentence_pt,book_id,page,created)"
            " VALUES (?,?,?,?,?,?,?,?,?)",
            (w.lemma, w.form, w.stressed, w.meaning, w.sentence, w.sentence_pt,
             w.book_id, w.page, time.time()))
        return {"id": cur.lastrowid}


class QuickIn(BaseModel):
    word: str
    meaning: str | None = None
    sentence: str | None = None


@app.post("/api/words/quick")
def quick_add(q: QuickIn):
    """Adiciona uma palavra digitada à mão: o dicionário completa tônica e significado."""
    word = q.word.strip().replace("\u0301", "")
    if not re.search(r"[Ѐ-ӿ]", word):
        raise HTTPException(400, "Digite uma palavra em russo")
    r = lookup(word)
    lemma = r["analyses"][0]["lemma"] if r["analyses"] else word.lower()
    entry = next((e for e in r["entries"] if e["lemma"] == lemma), r["entries"][0] if r["entries"] else None)
    meaning = (q.meaning or "").strip() or r["mine"]
    if not meaning and entry:
        senses = list(zip(entry["senses_pt"], entry["senses_en"]))[:3]
        meaning = "; ".join(pt or en for pt, en in senses)
    meaning = meaning or r["fallback_pt"] or ""
    sentence = (q.sentence or "").strip() or None
    res = save_word(WordIn(
        lemma=lemma, form=word,
        stressed=(entry["stressed"] if entry and entry["lemma"] == lemma else None) or r["stressed"],
        meaning=meaning, sentence=sentence,
        sentence_pt=translate(sentence) if sentence else None))
    return {**res, "lemma": lemma, "meaning": meaning}


class WordEdit(BaseModel):
    stressed: str | None = None
    meaning: str | None = None
    sentence: str | None = None
    sentence_pt: str | None = None


@app.put("/api/words/{wid}")
def edit_word(wid: int, e: WordEdit):
    fields = {k: v for k, v in e.model_dump().items() if v is not None}
    if "sentence" in fields and "sentence_pt" not in fields:
        fields["sentence_pt"] = translate(fields["sentence"]) if fields["sentence"].strip() else ""
    if fields:
        with _db_lock, app_db() as db:
            db.execute(f"UPDATE words SET {', '.join(f'{k}=?' for k in fields)} WHERE id=?",
                       (*fields.values(), wid))
    return {"ok": True, **fields}


class IdsIn(BaseModel):
    ids: list[int]


@app.post("/api/words/delete")
def delete_words(b: IdsIn):
    with _db_lock, app_db() as db:
        for wid in b.ids:
            db.execute("DELETE FROM words WHERE id=?", (wid,))
            db.execute("DELETE FROM reviews WHERE word_id=?", (wid,))
    return {"ok": True, "deleted": len(b.ids)}


@app.get("/api/words")
def list_words(book_id: str | None = None):
    with app_db() as db:
        q = "SELECT * FROM words" + (" WHERE book_id=?" if book_id else "") + " ORDER BY created DESC"
        return [dict(r) for r in db.execute(q, (book_id,) if book_id else ())]


@app.delete("/api/words/{wid}")
def delete_word(wid: int):
    with _db_lock, app_db() as db:
        db.execute("DELETE FROM words WHERE id=?", (wid,))
        db.execute("DELETE FROM reviews WHERE word_id=?", (wid,))
    return {"ok": True}


# ------------------------------------------------------------- flashcards (SRS)
# Agendador no estilo do Anki (SM-2): passos de aprendizado em minutos e
# depois intervalos em dias multiplicados pela "facilidade" do cartão.
LEARN_STEPS = [60, 600]        # 1 min, 10 min
RELEARN_STEPS = [600]          # 10 min
LEARN_AHEAD = 20 * 60          # mostra aprendizado que vence nos próximos 20 min
DAY = 86400
DAY_START_HOUR = 4             # o "dia" de estudo vira às 4h da manhã
SRS_FIELDS = ("state", "due", "ivl", "ease", "step", "reps", "lapses")


def day_start(ts: float) -> float:
    """Início do dia de estudo (4h local) que contém ts."""
    lt = time.localtime(ts - DAY_START_HOUR * 3600)
    return time.mktime((lt.tm_year, lt.tm_mon, lt.tm_mday, DAY_START_HOUR, 0, 0, 0, 0, -1))


def due_in_days(days: float, now: float) -> float:
    return day_start(now) + round(days) * DAY


def schedule(c: dict, grade: int, now: float, fuzz: bool = True) -> dict:
    """grade: 1 = de novo, 2 = difícil, 3 = bom, 4 = fácil. Devolve os novos campos."""
    c = {k: c[k] for k in SRS_FIELDS}
    c["reps"] += 1
    st = c["state"]

    def graduate(days):
        days = max(1.0, days)
        if fuzz and days > 4:
            days = days * random.uniform(0.95, 1.05)
        days = float(int(days + 0.5))
        c.update(state="review", ivl=days, step=0, due=due_in_days(days, now))

    if st in ("new", "learning", "relearning"):
        steps = RELEARN_STEPS if st == "relearning" else LEARN_STEPS
        if st == "new":
            c["state"], c["step"] = "learning", 0
        step = min(c["step"], len(steps) - 1)
        if grade == 1:
            c.update(step=0, due=now + steps[0])
        elif grade == 2:
            wait = (steps[0] + steps[1]) / 2 if step == 0 and len(steps) > 1 else steps[step] * 1.5
            c["due"] = now + wait
        elif grade == 3:
            if step + 1 < len(steps):
                c.update(step=step + 1, due=now + steps[step + 1])
            else:
                graduate(c["ivl"] if st == "relearning" else 1)
        else:
            graduate(c["ivl"] + 1 if st == "relearning" else 4)
        return c

    # revisão
    late = max(0.0, (now - c["due"]) / DAY)
    ivl, ease = max(1.0, c["ivl"]), c["ease"]
    if grade == 1:
        c.update(lapses=c["lapses"] + 1, ease=max(1.3, ease - 0.2), state="relearning",
                 step=0, ivl=max(1.0, round(ivl * 0.5)), due=now + RELEARN_STEPS[0])
        return c
    hard = max(ivl + 1, (ivl + late / 4) * 1.2)
    good = max(hard + 1, (ivl + late / 2) * ease)
    easy = max(good + 1, (ivl + late) * ease * 1.3)
    if grade == 2:
        c["ease"] = max(1.3, ease - 0.15)
        new = hard
    elif grade == 3:
        new = good
    else:
        c["ease"] = ease + 0.15
        new = easy
    graduate(min(new, 36500))
    return c


def fmt_wait(seconds: float) -> str:
    if seconds < 3600:
        return f"{max(1, round(seconds / 60))} min"
    if seconds < DAY * 0.9:
        return f"{round(seconds / 3600)} h"
    d = seconds / DAY
    if d < 30:
        return f"{round(d)} d"
    if d < 365:
        return f"{d / 30:.1f} m".replace(".0 m", " m").replace(".", ",")
    return f"{d / 365:.1f} a".replace(".0 a", " a").replace(".", ",")


def preview(c: dict, now: float) -> dict:
    out = {}
    for g in (1, 2, 3, 4):
        n = schedule(c, g, now, fuzz=False)
        out[g] = fmt_wait(n["ivl"] * DAY if n["state"] == "review" else n["due"] - now)
    return out


def card_out(w: dict, now: float) -> dict:
    w = dict(w)
    w["meaning_mine"] = get_mine("word", key(w["lemma"]))
    w["sentence_mine"] = get_mine("sentence", norm_sentence(w["sentence"] or ""))
    w["preview"] = preview(w, now)
    return w


def queue_counts(db, now: float, new_limit: int) -> dict:
    today = day_start(now)
    new_done = db.execute("SELECT COUNT(*) FROM reviews WHERE was_new=1 AND ts>=?", (today,)).fetchone()[0]
    new_left = max(0, new_limit - new_done)
    n_new = db.execute("SELECT COUNT(*) FROM words WHERE state='new'").fetchone()[0]
    learn = db.execute("SELECT COUNT(*) FROM words WHERE state IN ('learning','relearning') AND due<=?",
                       (now + LEARN_AHEAD,)).fetchone()[0]
    review = db.execute("SELECT COUNT(*) FROM words WHERE state='review' AND due<=?", (now,)).fetchone()[0]
    done = db.execute("SELECT COUNT(*) FROM reviews WHERE ts>=?", (today,)).fetchone()[0]
    return {"new": min(n_new, new_left), "learn": learn, "review": review, "done_today": done,
            "new_total": n_new}


@app.get("/api/review/next")
def review_next(new_limit: int = 20):
    now = time.time()
    with app_db() as db:
        counts = queue_counts(db, now, new_limit)
        q = [("SELECT * FROM words WHERE state IN ('learning','relearning') AND due<=? ORDER BY due", (now,)),
             ("SELECT * FROM words WHERE state='review' AND due<=? ORDER BY due", (now,))]
        if counts["new"]:
            q.append(("SELECT * FROM words WHERE state='new' ORDER BY created", ()))
        q.append(("SELECT * FROM words WHERE state IN ('learning','relearning') AND due<=? ORDER BY due",
                  (now + LEARN_AHEAD,)))
        for sql, args in q:
            row = db.execute(sql + " LIMIT 1", args).fetchone()
            if row:
                return {"counts": counts, "card": card_out(row, now)}
        nxt = db.execute("SELECT MIN(due) FROM words WHERE state!='new'").fetchone()[0]
        return {"counts": counts, "card": None, "next_due": nxt}


@app.post("/api/review/undo")
def review_undo():
    with _db_lock, app_db() as db:
        last = db.execute("SELECT * FROM reviews ORDER BY id DESC LIMIT 1").fetchone()
        if not last:
            raise HTTPException(404, "nada para desfazer")
        before = json.loads(last["before"])
        db.execute(f"UPDATE words SET {', '.join(f'{k}=?' for k in SRS_FIELDS)} WHERE id=?",
                   (*[before[k] for k in SRS_FIELDS], last["word_id"]))
        db.execute("DELETE FROM reviews WHERE id=?", (last["id"],))
    return {"ok": True, "word_id": last["word_id"]}


class GradeIn(BaseModel):
    grade: int


@app.post("/api/review/{wid}")
def review_answer(wid: int, g: GradeIn):
    if g.grade not in (1, 2, 3, 4):
        raise HTTPException(400, "nota inválida")
    now = time.time()
    with _db_lock, app_db() as db:
        row = db.execute("SELECT * FROM words WHERE id=?", (wid,)).fetchone()
        if not row:
            raise HTTPException(404, "cartão não encontrado")
        before = {k: row[k] for k in SRS_FIELDS}
        new = schedule(dict(row), g.grade, now)
        db.execute(f"UPDATE words SET {', '.join(f'{k}=?' for k in SRS_FIELDS)} WHERE id=?",
                   (*[new[k] for k in SRS_FIELDS], wid))
        db.execute("INSERT INTO reviews (word_id, ts, grade, was_new, before) VALUES (?,?,?,?,?)",
                   (wid, now, g.grade, int(before["state"] == "new"), json.dumps(before)))
    return {"ok": True, "state": new["state"], "due": new["due"]}


@app.post("/api/words/{wid}/reset")
def reset_card(wid: int):
    with _db_lock, app_db() as db:
        db.execute("UPDATE words SET state='new', due=0, ivl=0, ease=2.5, step=0, reps=0, lapses=0 WHERE id=?", (wid,))
    return {"ok": True}


@app.get("/api/words/anki.csv")
def export_anki():
    """CSV para importar no Anki: frente = palavra + frase; verso = significado + tradução."""
    buf = io.StringIO()
    wr = csv.writer(buf)
    for w in list_words():
        front = f"<b>{w['stressed'] or w['lemma']}</b><br>{w['sentence'] or ''}"
        meaning = get_mine("word", key(w["lemma"])) or w["meaning"] or ""
        sent_pt = get_mine("sentence", norm_sentence(w["sentence"] or "")) or w["sentence_pt"] or ""
        back = f"{meaning}<br><i>{sent_pt}</i><br>({w['form']})"
        wr.writerow([front, back])
    return Response(buf.getvalue(), media_type="text/csv",
                    headers={"Content-Disposition": "attachment; filename=vocabulario-russo.csv"})


# ------------------------------------------------------------------- estáticos
@app.get("/")
def index():
    return RedirectResponse("/web/index.html")


app.mount("/web", StaticFiles(directory=WEB), name="web")


@app.on_event("startup")
def _warmup():
    """Carrega os modelos em segundo plano para a primeira consulta ser rápida."""
    def run():
        try:
            with _tr_lock:  # carrega o modelo de verdade (o cache pularia isso)
                if engine() == "nllb":
                    _nllb_translate(["Привет"], "ru", "pt")
                else:
                    _argos_translate("Привет", "ru", "pt")
            tts("привет")
            print("  Modelos carregados — pronto para ler.")
        except Exception as e:  # noqa: BLE001
            print("  Aviso ao pré-carregar modelos:", e)
    threading.Thread(target=run, daemon=True).start()
