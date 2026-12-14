"""Converte o dicionário do Bukvar (bukvar-dict.sqlite) num dicionário StarDict para o KOReader.

Não é usado pelo app nem pelo site: só lê o SQLite e grava em stardict-out/.

O que o KOReader mostra ao tocar numa palavra:
  - forma flexionada (книги): um verbete curto com a tônica da forma, a gramática em português e o lema
    (com link), e o verbete completo do lema (кни́га — livro), pela mesma entrada do índice;
  - lema (книга): tônica, classe, IPA e os sentidos em português (inglês ao lado, menor).
A busca funciona com a grafia do texto: sem acento, com acento tônico (livros didáticos) e com ё.

Saída:
  stardict-out/bukvar-ru-pt/bukvar-ru-pt.{ifo,idx,dict.dz,css}
  stardict-out/bukvar-ru-pt.zip   (para copiar para koreader/data/dict/ no aparelho)

Uso:
  python3 tools/build_stardict.py [caminho/do/bukvar-dict.sqlite(.gz)]

Sem argumento, procura dict-out/bukvar-dict.sqlite (ou .gz, ou o antigo leitor-dict.sqlite).
Só usa a biblioteca padrão do Python.
"""
from __future__ import annotations

import collections
import gzip
import html
import json
import shutil
import sqlite3
import struct
import sys
import tempfile
import time
import zipfile
import zlib
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "stardict-out"
NAME = "bukvar-ru-pt"
BOOKNAME = "Bukvar: russo → português"
MAX_LEMMAS = 4  # como o app (dict.ts: lemmas.slice(0, 4))

STRESS = ("́", "̀")

# --------------------------------------------------------- iguais a src/lib/text.ts e dict.ts


def key(s: str) -> str:
    s = s.lower()
    for ch in STRESS:
        s = s.replace(ch, "")
    return s.replace("ё", "е").strip()


TAGS_PT = {
    "nominative": "nominativo", "genitive": "genitivo", "dative": "dativo", "accusative": "acusativo",
    "instrumental": "instrumental", "prepositional": "preposicional", "vocative": "vocativo",
    "partitive": "genitivo partitivo", "locative": "locativo",
    "singular": "singular", "plural": "plural",
    "masculine": "masculino", "feminine": "feminino", "neuter": "neutro",
    "perfective": "perfectivo", "imperfective": "imperfectivo",
    "present": "presente", "past": "passado", "future": "futuro",
    "first-person": "1ª pessoa", "second-person": "2ª pessoa", "third-person": "3ª pessoa",
    "imperative": "imperativo", "infinitive": "infinitivo", "active": "voz ativa", "passive": "voz passiva",
    "animate": "animado", "inanimate": "inanimado", "comparative": "comparativo", "superlative": "superlativo",
    "short-form": "forma curta", "diminutive": "diminutivo", "augmentative": "aumentativo",
    "colloquial": "coloquial", "obsolete": "obsoleto", "archaic": "arcaico", "rare": "raro",
    "reflexive": "reflexivo", "possessive": "possessivo", "relational": "relacional",
}
ORDER = list(TAGS_PT)

POS_PT = {
    "noun": "substantivo", "verb": "verbo", "adj": "adjetivo", "adv": "advérbio", "prep": "preposição",
    "conj": "conjunção", "pron": "pronome", "particle": "partícula", "num": "numeral", "intj": "interjeição",
    "name": "nome próprio", "phrase": "expressão", "prep_phrase": "locução", "det": "determinante",
    "suffix": "sufixo", "prefix": "prefixo", "abbrev": "abreviação", "proverb": "provérbio",
    "participle": "particípio", "adverbial participle": "gerúndio (деепричастие)",
}


def tags_pt(tags: str) -> list[str]:
    s = [t for t in dict.fromkeys(tags.split(",")) if t]
    pos = None
    if "participle" in s:
        pos = POS_PT["adverbial participle"] if "adverbial" in s else POS_PT["participle"]
        s = [t for t in s if t not in ("participle", "adverbial")]
    out = [TAGS_PT[t] for t in sorted((t for t in s if t in TAGS_PT), key=ORDER.index)]
    return [pos, *out] if pos else out


def tag_sets(sets: list[str]) -> list[str]:
    """Junta etiquetas sem caso a outras mais completas (ex.: "genitive" e "genitive,singular")."""
    uniq = list(dict.fromkeys(t for t in sets if t))

    def covered(t: str) -> bool:
        a = set(t.split(","))
        return any(u != t and len(u.split(",")) > len(a) and a <= set(u.split(",")) for u in uniq)

    return [t for t in uniq if not covered(t)]


# ------------------------------------------------------------------------ verbetes
esc = html.escape


def link(lemma_key: str, label: str) -> str:
    return f'<a href="bword://{esc(lemma_key)}">{esc(label)}</a>'


def entry_html(e: tuple) -> str:
    stressed, pos, ipa, senses_json = e
    head = f"<b>{esc(stressed)}</b>"
    if pos:
        head += f" <i>{esc(POS_PT.get(pos, pos))}</i>"
    if ipa:
        head += f' <span class="ipa">{esc(ipa)}</span>'
    items = []
    for en, pt in json.loads(senses_json or "[]"):
        if pt:
            items.append(f'<li>{esc(pt)} <span class="en">({esc(en)})</span></li>')
        else:
            items.append(f'<li><span class="en">{esc(en)}</span></li>')
    return f"<p>{head}</p>" + (f"<ol>{''.join(items)}</ol>" if items else "")


def form_html(form_stressed: str, analyses: list[tuple[str, str, str | None, list[list[str]]]]) -> str:
    """Verbete curto de uma forma flexionada: tônica, gramática e de que lema vem."""
    lines = []
    for lemma_key, lemma_label, pos, grammar in analyses:
        lemma = link(lemma_key, lemma_label) if lemma_label else ""
        what = f" <i>({esc(POS_PT.get(pos, pos))})</i>" if pos else ""
        gram = "; ".join(" ".join(g) for g in grammar)
        txt = f"de {lemma}{what}" if lemma else ""
        if gram:
            txt = f"{txt}: {esc(gram)}" if txt else esc(gram)
        if txt:
            lines.append(f"<li>{txt}</li>")
    body = f"<ul class=\"forma\">{''.join(lines)}</ul>" if lines else ""
    return f'<p class="forma"><b>{esc(form_stressed)}</b></p>{body}'


CSS = """\
.ipa { color: #555; }
.en { color: #666; font-size: 0.85em; }
p.forma { margin-bottom: 0; }
ul.forma { margin-top: 0.2em; padding-left: 1.2em; }
"""

# ------------------------------------------------------------------ formato StarDict


def sd_sort_key(word: str) -> tuple[bytes, bytes]:
    """Ordem do StarDict: g_ascii_strcasecmp e, no empate, strcmp (bytes UTF-8)."""
    b = word.encode("utf-8")
    return (bytes(c + 32 if 65 <= c <= 90 else c for c in b), b)


def write_dictzip(src: Path, path: Path, chunk: int = 58315) -> None:
    """dictzip: gzip comum com um índice de blocos no campo extra 'RA', para leitura aleatória.

    Cada bloco é comprimido sozinho (sem referências ao anterior) e termina num full flush; o último fecha
    o fluxo. Lê `src` aos pedaços, sem carregar tudo na memória.
    """
    total = src.stat().st_size
    n = max(1, -(-total // chunk))
    if n > 32000:
        raise SystemExit("dicionário grande demais para um único arquivo dictzip")
    sizes: list[int] = []
    crc = 0
    body = path.with_suffix(".tmp")
    with open(src, "rb") as f, open(body, "wb") as out:
        for i in range(n):
            part = f.read(chunk)
            crc = zlib.crc32(part, crc)
            c = zlib.compressobj(9, zlib.DEFLATED, -15)
            b = c.compress(part) + c.flush(zlib.Z_FINISH if i == n - 1 else zlib.Z_FULL_FLUSH)
            sizes.append(len(b))
            out.write(b)
    ra = struct.pack("<HHH", 1, chunk, n) + b"".join(struct.pack("<H", s) for s in sizes)
    extra = b"RA" + struct.pack("<H", len(ra)) + ra
    header = (b"\x1f\x8b\x08\x04" + struct.pack("<I", int(time.time())) + b"\x02\x03"
              + struct.pack("<H", len(extra)) + extra)
    with open(path, "wb") as out, open(body, "rb") as f:
        out.write(header)
        shutil.copyfileobj(f, out)
        out.write(struct.pack("<II", crc & 0xFFFFFFFF, total & 0xFFFFFFFF))
    body.unlink()


def find_db(arg: str | None) -> tuple[Path, Path | None]:
    cands = [Path(arg)] if arg else [ROOT / "dict-out" / n for n in
                                     ("bukvar-dict.sqlite", "bukvar-dict.sqlite.gz", "leitor-dict.sqlite")]
    for p in cands:
        if p.exists():
            if p.suffix == ".gz":
                tmp = Path(tempfile.mkdtemp(prefix="bukvar-dict-"))
                out = tmp / p.stem
                with gzip.open(p, "rb") as src, open(out, "wb") as dst:
                    shutil.copyfileobj(src, dst)
                return out, tmp
            return p, None
    raise SystemExit("bukvar-dict.sqlite não encontrado (gere com tools/build_dict_app.py ou baixe do Release)")


# ------------------------------------------------------------------------- main


def main() -> None:
    db_path, tmp = find_db(sys.argv[1] if len(sys.argv) > 1 else None)
    try:
        build(db_path)
    finally:
        if tmp:
            shutil.rmtree(tmp, ignore_errors=True)


def build(db_path: Path) -> None:
    """Processa uma chave por vez; o índice fica num SQLite temporário (cabe em pouca memória)."""
    db = sqlite3.connect(f"file:{db_path}?mode=ro", uri=True)
    print(f"lendo {db_path}")

    # verbetes: ~60 mil, cabem na memória
    entries: dict[str, list[tuple]] = collections.defaultdict(list)
    for k, stressed, pos, ipa, senses in db.execute(
            "SELECT key, stressed, pos, ipa, senses FROM entries ORDER BY rowid"):
        entries[k].append((stressed, pos, ipa, senses))

    if OUT.exists():
        shutil.rmtree(OUT)
    d = OUT / NAME
    d.mkdir(parents=True)
    work = OUT / "tmp"
    work.mkdir()
    raw = work / "dict.raw"
    tdb = sqlite3.connect(work / "index.sqlite")
    tdb.executescript("""
        PRAGMA journal_mode = OFF; PRAGMA synchronous = OFF;
        CREATE TABLE art (word TEXT, sk BLOB, off INTEGER, size INTEGER);
        CREATE TABLE syn (word TEXT, sk BLOB, target TEXT, r INTEGER);
    """)

    def sk(word: str) -> bytes:
        a, b = sd_sort_key(word)
        return a + b"\0" + b

    def article(k: str, fl: list[tuple[str, str, str]]) -> tuple[str | None, list[str]]:
        """Verbete da chave `k` ([forma flexionada] + [verbetes do lema]) e os lemas a mostrar junto."""
        parts, links = [], []
        others = [x for x in fl if x[0] != k]
        if others or (fl and not entries.get(k)):
            analyses = []
            seen: set[str] = set()
            for lk, _st, tags in fl:
                if lk in seen:
                    continue
                seen.add(lk)
                sets = tag_sets(json.loads(tags or "[]"))
                grammar = [g for g in (tags_pt(s) for s in sets) if g]
                if lk == k:
                    analyses.append((lk, "", None, grammar))
                else:
                    es = entries.get(lk)
                    analyses.append((lk, es[0][0] if es else lk, es[0][1] if es else None, grammar))
            form_st = next((st for _lk, st, _t in fl if any(c in st for c in STRESS)), None) or fl[0][1]
            parts.append(form_html(form_st, analyses))
            links = list(dict.fromkeys(lk for lk, _s, _t in fl if lk != k and lk in entries))[:MAX_LEMMAS]
        for e in entries.get(k, []):
            parts.append(entry_html(e))
        return ("<hr>".join(parts) if parts else None), links

    def grouped():
        """(chave, formas) para todas as chaves com formas, depois as chaves só com verbete."""
        cur = db.execute("SELECT key, lemma_key, stressed, tags FROM forms ORDER BY key, rank")
        k0, fl = None, []
        for k, lk, st, tags in cur:
            if k != k0:
                if k0 is not None:
                    yield k0, fl
                k0, fl = k, []
            fl.append((lk, st, tags))
        if k0 is not None:
            yield k0, fl

    off = 0
    arts, syns = [], []
    with_forms: set[str] = set()

    def flush():
        tdb.executemany("INSERT INTO art VALUES (?,?,?,?)", arts)
        tdb.executemany("INSERT INTO syn VALUES (?,?,?,?)", syns)
        arts.clear()
        syns.clear()

    with open(raw, "wb") as out:
        def emit(k: str, fl: list[tuple[str, str, str]]):
            nonlocal off
            text, links = article(k, fl)
            if text is None:
                return
            b = text.encode("utf-8")
            out.write(b)
            arts.append((k, sk(k), off, len(b)))
            off += len(b)
            # o lema completo aparece junto quando se toca a forma (antes do verbete da forma: r menor)
            targets = [(lk, r) for r, lk in enumerate(links)] + [(k, 99)]
            for lk, r in targets[:-1]:
                syns.append((k, sk(k), lk, r))
            # grafias do texto: com ё e com acento tônico, em minúsculas
            spellings = {st for _lk, st, _t in fl} | {e[0] for e in entries.get(k, [])}
            for v in spellings:
                low = v.lower()
                for cand in {low, low.replace("\u0301", "").replace("\u0300", "")}:
                    if cand and cand != k and key(cand) == k:
                        for t, r in targets:
                            syns.append((cand, sk(cand), t, r))
            if len(arts) >= 50000:
                flush()

        for k, fl in grouped():
            with_forms.add(k)
            emit(k, fl)
        for k in entries:
            if k not in with_forms:
                emit(k, [])
        flush()
    del with_forms

    # ------------------------------------------------------------ .idx (sem .syn)
    # As grafias alternativas entram no próprio .idx, apontando para o mesmo verbete (o StarDict aceita palavras
    # repetidas e o sdcv devolve todas). Um .syn seria relido inteiro pelo sdcv 0.5.5 a cada consulta:
    # segundos por toque num Kindle com milhões de formas.
    tdb.executescript("""
        CREATE INDEX ix_art ON art(word);
        CREATE TABLE allidx AS
            SELECT word, sk, off, size, MIN(r) AS r FROM (
                SELECT word, sk, off, size, 99 AS r FROM art
                UNION ALL
                SELECT s.word, s.sk, a.off, a.size, s.r FROM syn s JOIN art a ON a.word = s.target
            ) GROUP BY word, off;
    """)
    idx_path = d / f"{NAME}.idx"
    nwords = 0
    with open(idx_path, "wb") as f:
        for w, o, s, _sk, _r in tdb.execute("SELECT word, off, size, sk, r FROM allidx ORDER BY sk, r, off"):
            f.write(w.encode("utf-8") + b"\0" + struct.pack(">II", o, s))
            nwords += 1
    narts = tdb.execute("SELECT COUNT(*) FROM art").fetchone()[0]
    tdb.close()

    write_dictzip(raw, d / f"{NAME}.dict.dz")
    shutil.rmtree(work)
    (d / f"{NAME}.css").write_text(CSS, encoding="utf-8")
    meta = dict(db.execute("SELECT k, v FROM meta"))
    ifo = [
        "StarDict's dict ifo file",
        "version=2.4.2",
        f"bookname={BOOKNAME}",
        f"wordcount={nwords}",
        f"idxfilesize={idx_path.stat().st_size}",
        "sametypesequence=h",
        "author=Bukvar",
        f"description=Tônica, gramática e sentidos (versão {meta.get('version', '?')} do dicionário). "
        f"Fontes: {meta.get('source', 'Wiktionary e pymorphy3')}.",
        f"date={time.strftime('%Y.%m.%d')}",
        "lang=ru-pt",
    ]
    (d / f"{NAME}.ifo").write_text("\n".join(ifo) + "\n", encoding="utf-8")
    z = OUT / f"{NAME}.zip"
    with zipfile.ZipFile(z, "w", zipfile.ZIP_DEFLATED) as zf:
        for p in sorted(d.iterdir()):
            zf.write(p, f"{NAME}/{p.name}", compress_type=zipfile.ZIP_STORED if p.suffix == ".dz" else None)
    mb = lambda p: p.stat().st_size / 1e6  # noqa: E731
    print(f"{narts} verbetes, {nwords} entradas no índice; "
          f"dict.dz {mb(d / f'{NAME}.dict.dz'):.0f} MB, idx {mb(idx_path):.0f} MB; "
          f"zip {mb(z):.0f} MB → {z.relative_to(ROOT)}")


if __name__ == "__main__":
    main()
