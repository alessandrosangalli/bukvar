"""Monta o dicionário russo → português usado pelo app (celular, navegador e, no futuro, KOReader).

Entradas:
  data/dict.sqlite      Wiktionary (kaikki.org), gerado por server/build_dict.py
  data/gloss_pt.sqlite  definições traduzidas para o português (tools/translate_glosses.py)
  pymorphy3             completa formas flexionadas que o Wiktionary não lista e ordena os lemas

Saídas (em dict-out/):
  bukvar-dict.sqlite    dicionário canônico, fácil de ler em qualquer linguagem (KOReader: lua-ljsqlite3);
                        desde a versão 2, com a pronúncia (IPA) de cada forma (tools/add_ipa.py)
  web/meta.json + web/NNN.json   o mesmo conteúdo em pedaços, para o app buscar só o que precisa

Uso: .venv/bin/python tools/build_dict_app.py
"""
from __future__ import annotations

import collections
import gzip
import json
import re
import shutil
import sqlite3
from pathlib import Path

import pymorphy3

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "dict-out"
SHARDS = 1024
VERSION = 2  # 2: pronúncia (IPA) de cada forma (tools/add_ipa.py)
MAX_SENSES = 6


def key(s: str) -> str:
    return s.lower().replace("́", "").replace("̀", "").replace("ё", "е").strip()


def fnv1a(s: str) -> int:
    """Igual a fnv1a() em src/lib/text.ts."""
    h = 0x811C9DC5
    for ch in s:
        h ^= ord(ch)
        h = (h * 0x01000193) & 0xFFFFFFFF
    return h


def fix_pt(en: str, pt: str | None) -> str | None:
    """O Argos traduz o "to" do infinitivo inglês como "para" ("to seem" → "para parecer")."""
    if not pt:
        return None
    if en.lower().startswith("to "):
        pt = re.sub(r"(^|[,;]\s*)para (?=\w)", r"\1", pt)
    return pt


def clean(g: str) -> str:
    return re.sub(r"\s+", " ", g).strip()


# pymorphy (OpenCorpora) → as mesmas etiquetas em inglês do Wiktionary
OC = {
    "nomn": "nominative", "gent": "genitive", "datv": "dative", "accs": "accusative",
    "ablt": "instrumental", "loct": "prepositional", "voct": "vocative", "gen2": "partitive",
    "acc2": "accusative", "loc2": "locative", "sing": "singular", "plur": "plural",
    "masc": "masculine", "femn": "feminine", "neut": "neuter", "pres": "present",
    "past": "past", "futr": "future", "1per": "first-person", "2per": "second-person",
    "3per": "third-person", "impr": "imperative", "INFN": "infinitive", "PRTF": "participle",
    "PRTS": "participle,short-form", "GRND": "adverbial,participle", "ADJS": "short-form",
    "COMP": "comparative", "actv": "active", "pssv": "passive", "perf": "perfective",
    "impf": "imperfective", "anim": "animate", "inan": "inanimate",
}
DROP_TAGS = {"dated", "error-unknown-tag", "error-unrecognized-form", "alternative", "also",
             "uppercase", "lowercase", "pronunciation-spelling", "misspelling", "count-form"}


def oc_tags(tag) -> str:
    out = []
    for g in str(tag).replace(" ", ",").split(","):
        if g in OC:
            out += OC[g].split(",")
    return ",".join(dict.fromkeys(out))


def main() -> None:
    src = sqlite3.connect(ROOT / "data/dict.sqlite")
    gl = dict(sqlite3.connect(ROOT / "data/gloss_pt.sqlite").execute("SELECT en, pt FROM gloss"))
    morph = pymorphy3.MorphAnalyzer()

    # ------------------------------------------------------------ verbetes
    entries: dict[str, list] = collections.defaultdict(list)
    extra_forms: list[tuple[str, str, str, str]] = []
    missing_pt = 0
    for k, word, d in src.execute("SELECT key, word, data FROM entries"):
        e = json.loads(d)
        senses = [s for s in e["senses"] if "form-of" not in s.get("tags", [])]
        if not senses:
            # verbete que só diz "forma de X": vira uma ligação forma → lema
            for lemma in e.get("form_of", []):
                tags = sorted({t for s in e["senses"] for t in s.get("tags", [])} - {"form-of"} - DROP_TAGS)
                extra_forms.append((k, key(lemma), e["stressed"], ",".join(tags)))
            continue
        out_senses = []
        for s in senses[:MAX_SENSES]:
            en = clean(s["gloss"])
            pt = fix_pt(en, gl.get(en))
            if en not in gl:
                missing_pt += 1
            out_senses.append([en, pt])
        entries[k].append({
            "s": e["stressed"], "p": e["pos"],
            "i": (e.get("ipa") or [None])[0], "a": (e.get("audio") or [None])[0],
            "g": out_senses,
        })
    print(f"verbetes: {sum(map(len, entries.values()))} em {len(entries)} chaves; sem tradução: {missing_pt}")

    # -------------------------------------------------------------- formas
    # (chave da forma, chave do lema) → {tônica, conjuntos de etiquetas}
    forms: dict[tuple[str, str], dict] = {}

    CASES = {"nominative", "genitive", "dative", "accusative", "instrumental", "prepositional",
             "vocative", "partitive", "locative"}

    def add(fk: str, lk: str, stressed: str, tags: str) -> None:
        if re.search(r"[a-z]", lk):  # lema com sobra do Wiktionary (ex.: "стать pf")
            return
        ts = [t for t in tags.split(",") if t and t not in DROP_TAGS]
        # linhas-resumo das tabelas juntam vários casos e números: não informam nada
        if len(CASES.intersection(ts)) >= 3 or {"singular", "plural"} <= set(ts):
            ts = []
        tags = ",".join(ts)
        f = forms.setdefault((fk, lk), {"s": stressed, "t": []})
        # prefere a grafia com acento tônico
        if "́" not in f["s"] and "́" in stressed:
            f["s"] = stressed
        if tags and tags not in f["t"]:
            f["t"].append(tags)

    for fk, lk, stressed, tags in src.execute("SELECT key, lemma_key, stressed, tags FROM forms"):
        add(fk, lk, stressed, tags or "")
    for fk, lk, stressed, tags in extra_forms:
        add(fk, lk, stressed, tags)
    for k, es in entries.items():  # o próprio lema
        add(k, k, es[0]["s"], "")
    n_wikt = len(forms)

    # pymorphy: formas de lemas com verbete que o Wiktionary não lista (sem tônica)
    have = {fk for fk, _ in forms}
    n_morph = 0
    for word, tag, nf, _pid, _idx in morph.dictionary.iter_known_words(""):
        fk, lk = key(word), key(nf)
        if lk not in entries or fk in have or (fk, lk) in forms:
            continue
        add(fk, lk, word, oc_tags(tag))
        n_morph += 1
    print(f"formas: {n_wikt} do Wiktionary + {n_morph} do pymorphy")

    # ordem dos lemas de cada forma: a análise mais provável do pymorphy primeiro
    by_form: dict[str, list[tuple[str, dict]]] = collections.defaultdict(list)
    for (fk, lk), f in forms.items():
        by_form[fk].append((lk, f))
    for fk, lst in by_form.items():
        if len(lst) > 1:
            score = collections.defaultdict(float)
            for p in morph.parse(fk):
                score[key(p.normal_form)] += p.score
            lst.sort(key=lambda x: (-score.get(x[0], 0), x[0] not in entries, x[0] != fk))

    # ------------------------------------------------------------- SQLite
    if OUT.exists():
        shutil.rmtree(OUT)
    (OUT / "web").mkdir(parents=True)
    db = sqlite3.connect(OUT / "bukvar-dict.sqlite")
    db.executescript("""
        CREATE TABLE meta (k TEXT PRIMARY KEY, v TEXT);
        CREATE TABLE entries (key TEXT, stressed TEXT, pos TEXT, ipa TEXT, audio TEXT,
                              senses TEXT);  -- JSON: [[inglês, português|null], ...]
        CREATE TABLE forms (key TEXT, lemma_key TEXT, rank INTEGER, stressed TEXT,
                            tags TEXT);       -- JSON: ["genitive,singular", ...]
    """)
    db.executemany("INSERT INTO meta VALUES (?,?)", [
        ("version", str(VERSION)), ("source", "Wiktionary via kaikki.org (CC BY-SA); pymorphy3 (OpenCorpora)"),
        ("key", "minúsculas, sem acento tônico (U+0301/U+0300), ё→е"),
    ])
    db.executemany("INSERT INTO entries VALUES (?,?,?,?,?,?)", [
        (k, e["s"], e["p"], e["i"], e["a"], json.dumps(e["g"], ensure_ascii=False))
        for k, es in entries.items() for e in es])
    db.executemany("INSERT INTO forms VALUES (?,?,?,?,?)", [
        (fk, lk, r, f["s"], json.dumps(f["t"], ensure_ascii=False))
        for fk, lst in by_form.items() for r, (lk, f) in enumerate(lst)])
    db.executescript("CREATE INDEX ix_e ON entries(key); CREATE INDEX ix_f ON forms(key); "
                     "CREATE INDEX ix_fl ON forms(lemma_key); VACUUM;")
    db.close()

    # ------------------------------------------------------------- pedaços
    # compacto: [lema ("" = a própria forma), tônica, [índices das etiquetas]]
    # tônica = posições do acento (U+0301) quando a forma só difere da chave por ele; senão o texto
    tag_ix: dict[str, int] = {}

    def stress(fk: str, st: str):
        low = st.lower()
        if low.replace("\u0301", "") == fk:
            return [i for i, ch in enumerate(low) if ch == "\u0301"]
        return st

    shards: list[dict] = [{"f": {}, "e": {}} for _ in range(SHARDS)]
    for fk, lst in by_form.items():
        shards[fnv1a(fk) % SHARDS]["f"][fk] = [
            [("" if lk == fk else lk), stress(fk, f["s"]), [tag_ix.setdefault(t, len(tag_ix)) for t in f["t"]]]
            for lk, f in lst]
    for k, es in entries.items():
        shards[fnv1a(k) % SHARDS]["e"][k] = es
    total = 0
    for i, sh in enumerate(shards):
        b = json.dumps(sh, ensure_ascii=False, separators=(",", ":")).encode()
        (OUT / "web" / f"{i:03x}.json").write_bytes(b)
        total += len(b)
    (OUT / "web" / "meta.json").write_text(json.dumps(
        {"version": VERSION, "shards": SHARDS, "tags": list(tag_ix)}, ensure_ascii=False))
    # pronúncia de cada forma (forms.ipa e 4º elemento nos pedaços)
    from add_ipa import add_ipa
    add_ipa(OUT / "bukvar-dict.sqlite", OUT / "web")
    gz = sum(len(gzip.compress(p.read_bytes(), 6)) for p in (OUT / "web").glob("*.json"))
    print(f"pedaços: {total / 1e6:.0f} MB ({gz / 1e6:.0f} MB comprimidos); "
          f"sqlite: {(OUT / 'bukvar-dict.sqlite').stat().st_size / 1e6:.0f} MB")


if __name__ == "__main__":
    main()
