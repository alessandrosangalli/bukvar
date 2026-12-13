"""Exporta os dados do leitor antigo (data/app.db) para um JSON que o app novo importa
(Ajustes → Cópia de segurança → Importar).

Vão: livros (título e página; o PDF você escolhe de novo no app), vocabulário com o estado dos
flashcards, histórico de revisões e suas traduções (✏️).

Uso: .venv/bin/python tools/exportar_legado.py [saída.json]
"""
import json
import sqlite3
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SRS = ("state", "due", "ivl", "ease", "step", "reps", "lapses")


def ms(t):
    return int((t or 0) * 1000)


def srs(row):
    s = {k: row[k] for k in SRS}
    s["due"] = ms(s["due"])
    s["state"] = s["state"] or "new"
    return s


def main(out: str) -> None:
    db = sqlite3.connect(ROOT / "data/app.db")
    db.row_factory = sqlite3.Row
    now = int(time.time() * 1000)
    data = {"v": 1, "app": "leitor-russo", "updatedAt": now, "books": {}, "words": {}, "mine": {}, "reviews": {},
            "settings": {"newLimit": 20, "updated": 0}}
    for b in db.execute("SELECT * FROM books"):
        data["books"][b["id"]] = {
            "id": b["id"], "title": b["title"], "driveId": None, "size": None, "page": b["page"] or 1,
            "zoom": 1, "added": ms(b["added"]), "updated": now}
    for w in db.execute("SELECT * FROM words"):
        wid = f"legado{w['id']}"
        data["words"][wid] = {
            "id": wid, "lemma": w["lemma"], "form": w["form"] or "", "stressed": w["stressed"],
            "meaning": w["meaning"], "sentence": w["sentence"], "sentencePt": w["sentence_pt"],
            "bookId": w["book_id"], "page": w["page"], "created": ms(w["created"]), "srs": srs(w), "updated": now}
    for r in db.execute("SELECT * FROM reviews"):
        before = json.loads(r["before"])
        before["due"] = ms(before["due"])
        rid = f"legado{r['id']}"
        data["reviews"][rid] = {"id": rid, "wordId": f"legado{r['word_id']}", "ts": ms(r["ts"]), "grade": r["grade"],
                                "wasNew": bool(r["was_new"]), "before": before, "updated": now}
    for m in db.execute("SELECT * FROM mine"):
        data["mine"][f"{m['kind']}:{m['key']}"] = {"kind": m["kind"], "key": m["key"], "text": m["text"],
                                                   "original": m["original"], "updated": ms(m["updated"])}
    Path(out).write_text(json.dumps(data, ensure_ascii=False, indent=1))
    print(f"{out}: {len(data['books'])} livros, {len(data['words'])} palavras, {len(data['reviews'])} revisões, "
          f"{len(data['mine'])} traduções suas")


if __name__ == "__main__":
    main(sys.argv[1] if len(sys.argv) > 1 else "leitor-legado.json")
