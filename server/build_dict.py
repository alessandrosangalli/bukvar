"""Converte o dump JSONL do kaikki.org (Wiktionary inglês, russo) em SQLite.

Uso:  curl -s URL | python server/build_dict.py data/dict.sqlite
"""
import json
import sqlite3
import sys

ACCENTS = "́̀"


def key(s: str) -> str:
    s = s.lower()
    for a in ACCENTS:
        s = s.replace(a, "")
    return s.replace("ё", "е").strip()


def main(path: str) -> None:
    db = sqlite3.connect(path)
    db.executescript(
        """
        DROP TABLE IF EXISTS entries; DROP TABLE IF EXISTS forms;
        CREATE TABLE entries (key TEXT, word TEXT, data TEXT);
        CREATE TABLE forms (key TEXT, lemma_key TEXT, stressed TEXT, tags TEXT);
        """
    )
    n = 0
    for line in sys.stdin:
        try:
            e = json.loads(line)
        except json.JSONDecodeError:
            continue
        if e.get("lang_code") != "ru":
            continue
        word = e.get("word", "")
        wkey = key(word)
        canonical = word
        forms = []
        for f in e.get("forms", []):
            tags = f.get("tags", [])
            form = f.get("form", "")
            if not form or "table-tags" in tags or "inflection-template" in tags:
                continue
            if "canonical" in tags:
                canonical = form
                continue
            if "romanization" in tags or not any("Ѐ" <= c <= "ӿ" for c in form):
                continue
            forms.append((key(form), wkey, form, ",".join(tags)))
        senses = []
        form_of = []
        for s in e.get("senses", []):
            g = s.get("glosses") or s.get("raw_glosses")
            if not g:
                continue
            senses.append({"gloss": g[-1], "tags": s.get("tags", [])})
            for fo in s.get("form_of", []) or []:
                if fo.get("word"):
                    form_of.append(fo["word"])
        if not senses:
            continue
        ipa = [x["ipa"] for x in e.get("sounds", []) if "ipa" in x][:2]
        audio = [x.get("ogg_url") or x.get("mp3_url") for x in e.get("sounds", [])
                 if x.get("ogg_url") or x.get("mp3_url")][:2]
        data = {
            "word": word,
            "stressed": canonical,
            "pos": e.get("pos"),
            "ipa": ipa,
            "audio": audio,
            "senses": senses[:10],
            "form_of": form_of[:3],
        }
        db.execute("INSERT INTO entries VALUES (?,?,?)",
                   (wkey, word, json.dumps(data, ensure_ascii=False)))
        db.executemany("INSERT INTO forms VALUES (?,?,?,?)", forms)
        n += 1
        if n % 20000 == 0:
            print(n, "entradas", file=sys.stderr, flush=True)
            db.commit()
    db.execute("CREATE INDEX idx_entries ON entries(key)")
    db.execute("CREATE INDEX idx_forms ON forms(key)")
    db.commit()
    print("pronto:", n, "entradas", file=sys.stderr)


if __name__ == "__main__":
    main(sys.argv[1])
