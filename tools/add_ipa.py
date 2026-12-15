"""Acrescenta a pronúncia (IPA) de cada forma ao dicionário do app (tools/ru_ipa.py).

- SQLite: coluna `forms.ipa` (NULL quando a forma não tem tônica conhecida) e o índice `ix_fl` (formas de um lema).
- Pedaços JSON (web/NNN.json): 4º elemento de cada forma, `[lema, tônica, etiquetas, ipa]` (ausente sem IPA).
  Versões antigas do app ignoram o 4º elemento.

O build completo (tools/build_dict_app.py) chama `add_ipa` no fim. Para atualizar um dicionário já montado
(por exemplo, o do Release) sem refazer tudo:

    python3 tools/add_ipa.py dict-out/leitor-dict.sqlite dict-out/web dict-out/v2

grava em dict-out/v2/: bukvar-dict.sqlite, web/, bukvar-dict.sqlite.gz e dict-web.tar.gz (os arquivos do Release).
"""
from __future__ import annotations

import gzip
import json
import re
import shutil
import sqlite3
import sys
import tarfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from ru_ipa import ipa  # noqa: E402

VERSION = 2
# classes cujo -ого/-его no genitivo (e acusativo animado) se lê [-əvə]/[-ɪvə]
GEN_ADJ_POS = {"adj", "pron", "num", "det"}


def form_ipa(stressed: str, tags: list[str], lemma_pos: str | None) -> str | None:
    gen = lemma_pos in GEN_ADJ_POS and any("genitive" in t or "accusative" in t for t in tags)
    return ipa(stressed, genitive_adj=gen)


def add_ipa(db_path: Path, web: Path | None) -> None:
    db = sqlite3.connect(db_path)
    cols = [r[1] for r in db.execute("PRAGMA table_info(forms)")]
    if "ipa" not in cols:
        db.execute("ALTER TABLE forms ADD COLUMN ipa TEXT")
    pos = {}
    # chave → grafia com ё, quando todos os verbetes de verdade da chave têm ё (еще́ na tabela de formas, ещё no
    # verbete). Chaves com palavras diferentes (все/всё, небо/нёбо) ficam de fora; verbetes que só dizem
    # "alternative spelling of ещё" não contam.
    spellings: dict[str, list[str]] = {}
    for k, p, st, senses in db.execute("SELECT key, pos, stressed, senses FROM entries ORDER BY rowid"):
        pos.setdefault(k, p)
        first = (json.loads(senses or "[]") or [[""]])[0][0] or ""
        if not re.match(r"(alternative|obsolete|archaic|pre-reform) (spelling|form) of", first):
            spellings.setdefault(k, []).append(st)
    yo = {k: v[0] for k, v in spellings.items() if v and all("ё" in s.lower() for s in v)}
    rows = db.execute("SELECT rowid, key, lemma_key, stressed, tags FROM forms").fetchall()
    done = 0
    batch = []
    for rowid, fk, lk, stressed, tags in rows:
        if lk == fk and "ё" not in stressed.lower() and fk in yo:
            stressed = yo[fk]
        x = form_ipa(stressed, json.loads(tags or "[]"), pos.get(lk))
        if x:
            done += 1
        batch.append((x, rowid))
    db.executemany("UPDATE forms SET ipa = ? WHERE rowid = ?", batch)
    db.execute("INSERT OR REPLACE INTO meta VALUES ('version', ?)", (str(VERSION),))
    db.execute("INSERT OR REPLACE INTO meta VALUES ('ipa', ?)",
               ("forms.ipa: pronúncia gerada por tools/ru_ipa.py a partir da tônica (convenção do Wiktionary)",))
    # formas de um lema (o KOReader sublinha na página as palavras do baralho em qualquer forma)
    db.execute("CREATE INDEX IF NOT EXISTS ix_fl ON forms(lemma_key)")
    db.commit()
    print(f"IPA: {done} de {len(rows)} formas ({100 * done / len(rows):.1f}%)")

    if web is None:
        db.execute("VACUUM")
        db.close()
        return
    meta = json.loads((web / "meta.json").read_text())
    q = db.execute
    added = 0
    for p in sorted(web.glob("[0-9a-f][0-9a-f][0-9a-f].json")):
        sh = json.loads(p.read_bytes())
        for fk, lst in sh["f"].items():
            by_lemma = {lk: x for lk, x in q("SELECT lemma_key, ipa FROM forms WHERE key = ?", (fk,))}
            for item in lst:
                lk = item[0] or fk
                x = by_lemma.get(lk)
                del item[3:]
                if x:
                    item.append(x)
                    added += 1
        p.write_bytes(json.dumps(sh, ensure_ascii=False, separators=(",", ":")).encode())
    meta["version"] = VERSION
    (web / "meta.json").write_text(json.dumps(meta, ensure_ascii=False))
    db.execute("VACUUM")
    db.close()
    print(f"pedaços: IPA em {added} formas")


def main() -> None:
    if len(sys.argv) != 4:
        sys.exit(__doc__)
    src_db, src_web, out = Path(sys.argv[1]), Path(sys.argv[2]), Path(sys.argv[3])
    if out.exists():
        shutil.rmtree(out)
    out.mkdir(parents=True)
    db = out / "bukvar-dict.sqlite"
    shutil.copyfile(src_db, db)
    shutil.copytree(src_web, out / "web")
    add_ipa(db, out / "web")
    with open(db, "rb") as f, gzip.open(out / "bukvar-dict.sqlite.gz", "wb", 9) as g:
        shutil.copyfileobj(f, g)
    with tarfile.open(out / "dict-web.tar.gz", "w:gz") as t:
        t.add(out / "web", arcname="web")
    for n in ("bukvar-dict.sqlite", "bukvar-dict.sqlite.gz", "dict-web.tar.gz"):
        print(f"{n}: {(out / n).stat().st_size / 1e6:.0f} MB")


if __name__ == "__main__":
    main()
