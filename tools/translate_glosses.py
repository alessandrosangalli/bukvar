"""Pré-traduz para o português (Argos, offline) as definições em inglês do dicionário.

Resultado em data/gloss_pt.sqlite (gloss -> pt). Pode ser interrompido e retomado.
Uso: .venv/bin/python tools/translate_glosses.py [processos]
"""
import json, re, sqlite3, sys, time
from multiprocessing import Pool
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
_P = r"(?:[^()]|\([^()]*\))*"
CYR_PAREN = re.compile(r"\s*\(" + _P + r"[Ѐ-ӿ]" + _P + r"\)")
_tr = None


def clean(g):
    return re.sub(r"\s+", " ", g).strip()


PKG = Path.home() / ".local/share/argos-translate/packages/translate-en_pt-1_9"


def load():
    """O mesmo modelo do Argos, chamado direto em lotes (sem o stanza, que é lento)."""
    global _tr
    if _tr is None:
        import ctranslate2
        import sentencepiece as spm
        _tr = (ctranslate2.Translator(str(PKG / "model"), device="cpu", inter_threads=1, intra_threads=8),
               spm.SentencePieceProcessor(model_file=str(PKG / "sentencepiece.model")))
    return _tr


def split(g):
    """Igual ao servidor: trechos em russo entre parênteses não passam pelo tradutor."""
    kept = " ".join(CYR_PAREN.findall(g)).strip()
    bare = CYR_PAREN.sub("", g).strip(" ,;") or g
    return kept, bare


def work(batch):
    tr, sp = load()
    jobs = []
    out = []
    for g in batch:
        kept, bare = split(g)
        if re.search(r"[Ѐ-ӿ]", bare):
            out.append((g, None))  # russo solto: o tradutor estragaria
        else:
            jobs.append((g, kept, bare))
    if jobs:
        res = tr.translate_batch([sp.encode(b, out_type=str) for _, _, b in jobs],
                                 beam_size=4, max_decoding_length=256, max_batch_size=64)
        for (g, kept, _), r in zip(jobs, res):
            pt = "".join(r.hypotheses[0]).replace("▁", " ").strip()
            out.append((g, f"{pt} {kept}".strip() if kept else pt))
    return out


def main():
    procs = int(sys.argv[1]) if len(sys.argv) > 1 else 3
    src = sqlite3.connect(ROOT / "data/dict.sqlite")
    out = sqlite3.connect(ROOT / "data/gloss_pt.sqlite")
    out.execute("CREATE TABLE IF NOT EXISTS gloss (en TEXT PRIMARY KEY, pt TEXT)")
    done = {r[0] for r in out.execute("SELECT en FROM gloss")}
    todo = set()
    for (d,) in src.execute("SELECT data FROM entries"):
        e = json.loads(d)
        senses = [s for s in e["senses"] if "form-of" not in s.get("tags", [])]
        for s in senses[:6]:
            g = clean(s["gloss"])
            if g and g not in done:
                todo.add(g)
    # aproveita o cache do servidor antigo
    app = sqlite3.connect(ROOT / "data/app.db")
    for t, r in app.execute("SELECT text, result FROM mt_cache WHERE engine='argos' AND src='en' AND dst='pt'"):
        if t in todo:
            out.execute("INSERT OR REPLACE INTO gloss VALUES (?,?)", (t, r)); todo.discard(t)
    out.commit()
    todo = sorted(todo)
    print(f"{len(done)} prontas, {len(todo)} a traduzir com {procs} processos", flush=True)
    t0 = time.time()
    batches = [todo[i:i + 64] for i in range(0, len(todo), 64)]
    i = 0
    with Pool(procs) as pool:
        for res in pool.imap_unordered(work, batches):
            out.executemany("INSERT OR REPLACE INTO gloss VALUES (?,?)", res)
            i += len(res)
            if i // 64 % 20 == 0:
                out.commit()
                rate = i / (time.time() - t0)
                print(f"{i}/{len(todo)}  {rate:.0f}/s  faltam ~{(len(todo) - i) / rate / 60:.0f} min", flush=True)
    out.commit()
    print("pronto", flush=True)


if __name__ == "__main__":
    main()
