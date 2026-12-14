"""Pronúncia em IPA de palavras russas a partir da grafia com o acento tônico (кни́ги → [ˈknʲiɡʲɪ]).

Regras na convenção do Wiktionary (módulo ru-pron), que é de onde vem o IPA dos lemas no dicionário:
redução das vogais átonas (ɐ, ə, ɪ, ʊ), consoantes moles antes de е ё и ю я ь, ensurdecimento no fim da palavra e
assimilação de sonoridade, grafias lidas de outro jeito (что, -ого, -ться, сч, стн…), ɫ para o л duro, ɵ para
o ё depois de consoante mole e "(j)" para o j que some na fala rápida.

Uso como módulo: `ipa("сказа́ла")` → "[skɐˈzalə]". `ipa(..., genitive_adj=True)` lê o -ого/-его final como
[-əvə]/[-ɪvə] (adjetivos e pronomes no genitivo). Devolve None se a palavra tem mais de uma vogal e nenhuma tônica.

Como script, compara com o IPA do Wiktionary para os lemas do dicionário:
    python3 tools/ru_ipa.py [dict-out/leitor-dict.sqlite] [--erros N]
"""
from __future__ import annotations

import re
import sys

ACUTE, GRAVE = "́", "̀"
VOWELS = "аеёиоуыэюя"
SOFT_VOWELS = "еёиюя"
CONS = {
    "б": "b", "в": "v", "г": "ɡ", "д": "d", "ж": "ʐ", "з": "z", "к": "k", "л": "l", "м": "m", "н": "n",
    "п": "p", "р": "r", "с": "s", "т": "t", "ф": "f", "х": "x", "ц": "t͡s", "ч": "t͡ɕ", "ш": "ʂ", "щ": "ɕː",
    "й": "j",
}
ALWAYS_HARD = {"ʐ", "ʂ", "t͡s"}
ALWAYS_SOFT = {"t͡ɕ", "ɕː", "j"}
VOICED = {"b": "p", "v": "f", "ɡ": "k", "d": "t", "z": "s", "ʐ": "ʂ"}
DEVOICED = {v: k for k, v in VOICED.items()}
VOICELESS = set(DEVOICED) | {"x", "t͡s", "t͡ɕ", "ɕː"}
OBSTRUENTS = set(VOICED) | VOICELESS
SONORANTS = {"m", "n", "r", "l", "j"}

# grafias lidas de outro jeito (aplicadas à palavra sem acentos, posições preservadas por tamanho igual)
WHOLE_WORD = {
    "что": "што", "чтобы": "штобы", "ничто": "ништо", "нечто": "нешто", "чтоб": "штоб",
    "конечно": "конешно", "скучно": "скушно", "нарочно": "нарошно", "сегодня": "севодня",
    "сегодняшний": "севодняшний", "итого": "итово", "его": "ево",
}
CLUSTERS = [  # (grafia, como se lê) — a substituição pode encurtar a palavra
    ("стлив", "слив"), ("вств", "ств"), ("стн", "сн"), ("здн", "зн"), ("лнц", "нц"), ("рдц", "рц"), ("рдч", "рч"),
    ("ндск", "нск"), ("нтск", "нск"), ("сч", "щ"), ("зч", "щ"), ("жч", "щ"), ("сщ", "щ"), ("зщ", "щ"),
    ("гк", "хк"), ("гч", "хч"), ("тск", "цк"), ("дск", "цк"), ("тс", "ц"), ("дс", "ц"), ("тц", "ц"), ("дц", "ц"),
    ("тч", "чч"), ("дч", "чч"), ("сж", "жж"), ("зж", "жж"), ("сш", "шш"), ("зш", "шш"),
]


def _letters(word: str) -> tuple[list[str], int | None]:
    """Letras minúsculas e o índice da vogal tônica (pelo acento, pelo ё ou por ser a única vogal)."""
    out: list[str] = []
    stress = None
    for ch in word.lower():
        if ch in (ACUTE, GRAVE):
            if ch == ACUTE and out and out[-1] in VOWELS:
                stress = len(out) - 1
            continue
        out.append(ch)
    if stress is None:
        yo = [i for i, c in enumerate(out) if c == "ё"]
        vs = [i for i, c in enumerate(out) if c in VOWELS]
        if yo:
            stress = yo[0]
        elif len(vs) == 1:
            stress = vs[0]
    return out, stress


def _respell(letters: list[str], stress: int | None, genitive_adj: bool) -> tuple[list[str], int | None]:
    """Troca grafias que se leem diferente, mantendo o índice da vogal tônica."""
    s = "".join(letters)
    if s in WHOLE_WORD:
        new = WHOLE_WORD[s]
        return list(new), stress if len(new) == len(s) else stress
    if genitive_adj and re.search(r"[ое]го$", s) and len(s) > 3:
        s = s[:-2] + "в" + s[-1]
    # ться/тся: [t͡sə]; depois de vogal tônica, [t͡sːə]
    m = re.search(r"ть?ся$", s)
    if m:
        before_stressed = stress is not None and stress == m.start() - 1
        s = s[: m.start()] + ("цца" if before_stressed else "ца")
    for a, b in CLUSTERS:
        while a in s:
            i = s.index(a)
            # o que muda fica antes do final comum (стлив → слив: "лив" não muda de lugar relativo)
            tail = 0
            while tail < min(len(a), len(b)) and a[-1 - tail] == b[-1 - tail]:
                tail += 1
            if stress is not None and stress >= i + len(a) - tail:
                stress -= len(a) - len(b)
            s = s[:i] + b + s[i + len(a):]
    return list(s), stress


def _phones(letters: list[str], stress: int | None) -> list[dict]:
    """Sequência de segmentos: consoantes {c, soft} e vogais {v, stressed, after_soft, after_hush}."""
    segs: list[dict] = []
    n = len(letters)
    for i, ch in enumerate(letters):
        nxt = letters[i + 1] if i + 1 < n else ""
        prev = letters[i - 1] if i > 0 else ""
        if ch in CONS:
            c = CONS[ch]
            soft = c in ALWAYS_SOFT or (c not in ALWAYS_HARD and nxt != "" and (nxt in SOFT_VOWELS or nxt == "ь"))
            segs.append({"c": c, "soft": soft})
        elif ch in ("ь", "ъ"):
            # ь/ъ antes de vogal mole: [j]
            if nxt != "" and nxt in SOFT_VOWELS:
                segs.append({"c": "j", "soft": True, "sep": True})
        elif ch in VOWELS:
            # е ё ю я no começo, depois de vogal ou de ь/ъ: [j] + vogal (и só depois de ь)
            starts = i == 0 or prev in VOWELS
            if ch in "еёюя" and starts:
                # o [j] some na fala antes de е/я átonos, no começo da palavra ou depois de vogal (não de и)
                segs.append({"c": "j", "soft": True,
                             "opt": i != stress and ch in "ея" and (i == 0 or i - 1 == stress) and prev != "и"})
            elif ch == "и" and prev == "ь":
                pass  # o [j] já veio do ь
            last = segs[-1] if segs and "c" in segs[-1] else None
            # -ое, -ее, -ая… finais: [əjə]; mas -ые, -ие: [ɨje], [ɪje]
            after_vowel_j = ch == "е" and starts and i > 0 and prev not in ("и", "ы")
            after_soft = bool(last and last["soft"]) and not (last and last["c"] in ALWAYS_HARD)
            segs.append({
                "v": ch, "stressed": i == stress, "after_soft": after_soft,
                "after_hush": bool(last and last["c"] in ALWAYS_HARD),
                "after_chsch": bool(last and last["c"] in ("t͡ɕ", "ɕː")),
                "after_vowel": i > 0 and prev in VOWELS,
                "after_cons": last is not None, "initial": i == 0, "final": i == n - 1,
                "after_vowel_j": after_vowel_j,
            })
    return segs


def _vowel(seg: dict, pretonic1: bool, next_soft: bool) -> str:
    v = seg["v"]
    if seg["stressed"]:
        if v in "ая":
            return "æ" if (seg["after_soft"] and next_soft) else "a"
        if v == "о":
            return "ɵ" if seg.get("after_chsch") else "o"
        if v == "ё":
            return "o" if seg["after_hush"] else "ɵ"
        if v in "ую":
            return "ʉ" if (seg["after_soft"] and next_soft) else "u"
        if v == "ы":
            return "ɨ"
        if v == "и":
            return "ɨ" if seg["after_hush"] else "i"
        if v == "э":
            return "ɛ"
        if v == "е":
            return "ɛ" if seg["after_hush"] else "e"
    # átonas
    if v in "ую":
        return "ʉ" if (seg["after_soft"] and next_soft) else "ʊ"
    if v == "ы":
        return "ɨ"
    if v == "и":
        return "ɨ" if seg["after_hush"] else "ɪ"
    if seg["after_hush"]:
        if v in "еэ":
            return "ɨ"
        return "ɐ" if pretonic1 else "ə"
    if seg["after_soft"]:
        if seg["final"]:
            return "e" if (v == "е" and not seg.get("after_vowel_j")) else "ə"
        return "ɪ"
    if v in "еэ":
        return "ɪ"
    if pretonic1 or seg["initial"] or seg.get("before_pretonic1"):
        return "ɐ"
    return "ə"


def ipa(word: str, genitive_adj: bool = False) -> str | None:
    words = [w for w in re.split(r"\s+", word.strip()) if w]
    if len(words) != 1 or "-" in word:
        return None
    letters, stress = _letters(words[0])
    if stress is None and sum(c in VOWELS for c in letters) > 1:
        return None
    letters, stress = _respell(letters, stress, genitive_adj)
    segs = _phones(letters, stress)
    vowel_idx = [i for i, s in enumerate(segs) if "v" in s]
    stressed_seg = next((i for i in vowel_idx if segs[i]["stressed"]), None)
    pre1 = None
    if stressed_seg is not None:
        before = [i for i in vowel_idx if i < stressed_seg]
        pre1 = before[-1] if before else None
        # vogal colada à pretônica (вообрази́ть: [vɐɐ…]) também fica [ɐ]
        if pre1 is not None and pre1 - 1 >= 0 and "v" in segs[pre1 - 1]:
            segs[pre1 - 1]["before_pretonic1"] = True

    # consoantes: sonoridade (da direita para a esquerda) e palatalização por assimilação
    cons = [i for i, s in enumerate(segs) if "c" in s]
    for k in range(len(cons) - 1, -1, -1):
        i = cons[k]
        c = segs[i]["c"]
        nxt = segs[i + 1] if i + 1 < len(segs) else None
        if c in OBSTRUENTS:
            if nxt is None:
                segs[i]["c"] = VOICED.get(c, c)
            elif "c" in nxt and nxt["c"] in OBSTRUENTS:
                if nxt["c"] in VOICELESS:
                    segs[i]["c"] = VOICED.get(c, c)
                elif nxt["c"] not in ("v",):
                    segs[i]["c"] = DEVOICED.get(c, c)
        if nxt is not None and "c" in nxt and not segs[i]["soft"]:
            if nxt["soft"] and (nxt["c"] in ("t", "d", "s", "z") or (c == "z" and nxt["c"] == "n")) and c in ("s", "z"):
                segs[i]["soft"] = True
            if c == "n" and (nxt["c"] in ("t͡ɕ", "ɕː") or (nxt["soft"] and nxt["c"] in ("t", "d"))):
                segs[i]["soft"] = True
            if c in ("t", "d") and nxt["soft"] and nxt["c"] == "n":
                segs[i]["soft"] = True

    out: list[str] = []
    for i, s in enumerate(segs):
        if "c" in s:
            c = s["c"]
            if c == "j":
                txt = "(j)" if s.get("opt") else "j"
            elif c == "l":
                txt = "lʲ" if s["soft"] else "ɫ"
            elif c == "d" and i + 1 < len(segs) and segs[i + 1].get("c") == "ʐ":
                txt = "d͡ʐ"  # дж: [d͡ʐʐ], como o Wiktionary
            elif c == "t" and i + 1 < len(segs) and segs[i + 1].get("c") == "ʂ":
                txt = "t͡ʂ"  # тш: [t͡ʂʂ]
            elif c in ALWAYS_SOFT or c in ALWAYS_HARD or not s["soft"]:
                txt = c
            else:
                txt = c + "ʲ"
            # consoante dobrada: longa [Cː] logo depois da vogal tônica; nos outros lugares o Wiktionary marca
            # a duração como opcional, (ː), e aqui ela fica de fora
            if out and c != "j" and _base(out[-1]) == _base(txt) and not out[-1].endswith("ː"):
                after_stress = bool(segs[i - 2:i - 1]) and segs[i - 2].get("stressed", False)
                sibilant = c in ("s", "z", "ʐ", "ʂ", "t͡ɕ")  # рассерди́ться, безжи́зненный, сза́ду, -дческий
                out[-1] = txt + ("ː" if (after_stress or sibilant) and c != "l" else "")
                continue
            out.append(txt)
        else:
            nxt = next((segs[j] for j in range(i + 1, len(segs)) if "c" in segs[j] or "v" in segs[j]), None)
            next_soft = bool(nxt and "c" in nxt and nxt["soft"])
            out.append(_vowel(s, i == pre1, next_soft))
        s["out"] = len(out) - 1

    # acento antes do início da sílaba tônica
    # monossílabos: o Wiktionary só marca o acento quando a palavra vem com ele escrito (да́)
    if stressed_seg is not None and (sum("v" in s for s in segs) > 1 or ACUTE in word):
        vpos = segs[stressed_seg]["out"]
        onset = vpos
        while onset - 1 >= 0 and out[onset - 1][0] not in "aæoɵuʉɨieɛɐəɪʊ(" and _joins(out, onset):
            onset -= 1
        # um (j) opcional fica fora: [ˈ(j)a] → mantém junto
        if onset - 1 >= 0 and out[onset - 1] == "(j)":
            onset -= 1
        out.insert(onset, "ˈ")
    return "[" + "".join(out) + "]"


def _base(p: str) -> str:
    return p.replace("ʲ", "").replace("ː", "").replace("(j)", "j").replace("ɫ", "l")


def _joins(out: list[str], onset: int) -> bool:
    """O segmento antes de `onset` entra no ataque da sílaba tônica?"""
    prev = _base(out[onset - 1])
    first = _base(out[onset])
    if onset == len(out) or first[0] in "aæoɵuʉɨieɛɐəɪʊ":
        return True  # nenhuma consoante ainda: a primeira consoante antes da vogal sempre entra
    # no começo da palavra, o grupo inteiro de consoantes é o ataque
    if all(_base(p)[0] not in "aæoɵuʉɨieɛɐəɪʊ" for p in out[:onset]):
        return True
    if first == "r" and prev in ("p", "b", "t", "d", "k", "ɡ", "f", "v", "x"):
        return True  # пр, бр, тр, др, кр, гр…
    if first in ("ɫ", "l") and prev in ("p", "b", "k", "ɡ", "f", "v", "x"):
        return True  # пл, бл, кл, гл… (тл, дл se separam)
    if first == "j" and _base(out[onset - 1])[0] not in "aæoɵuʉɨieɛɐəɪʊ":
        return True  # бь-ё: [ˈbʲjɵ]
    if prev == "m" and first == "n":
        return True  # мн
    if prev == "s" and first in ("p", "t", "k", "t͡ɕ"):
        return True  # с + oclusiva surda: ст, ск, сп… (зб, зд se separam)
    if prev == "m" and first == "l":
        return True  # мл
    return False


# ------------------------------------------------------------------ comparação com o Wiktionary
def _norm(x: str) -> str:
    x = x.strip().strip("[]/")
    x = x.replace("(ː)", "").replace("⁽ʲ⁾", "").replace("ˌ", "").replace("(j)", "j").replace("‿", "")
    return x


def _lev(a: str, b: str) -> int:
    prev = list(range(len(b) + 1))
    for i, ca in enumerate(a, 1):
        cur = [i]
        for j, cb in enumerate(b, 1):
            cur.append(min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (ca != cb)))
        prev = cur
    return prev[-1]


def _compare(db_path: str, show: int) -> None:
    import collections
    import random
    import sqlite3

    db = sqlite3.connect(f"file:{db_path}?mode=ro", uri=True)
    rows = db.execute("SELECT stressed, ipa, pos FROM entries WHERE ipa IS NOT NULL AND ipa != ''").fetchall()
    n = exact = loose = nostress = 0
    dist = 0.0
    errors = []
    kinds: collections.Counter = collections.Counter()
    for stressed, ref, pos in rows:
        if " " in stressed or "-" in stressed or " " in ref.strip("[]") or "|" in ref:
            continue
        got = ipa(stressed, genitive_adj=pos in ("adj", "pron", "num", "det"))
        if got is None:
            nostress += 1
            continue
        n += 1
        a, b = _norm(got), _norm(ref)
        if a == b:
            exact += 1
            continue
        if a.replace("ː", "") == b.replace("ː", ""):
            loose += 1
        dist += _lev(a, b) / max(len(b), 1)
        errors.append((stressed, got, ref))
        # tipo de erro grosseiro
        if a.replace("ˈ", "") == b.replace("ˈ", ""):
            kinds["só a posição do acento"] += 1
        elif ("ɛ" in b and "ɛ" not in a) or (re.search(r"[tdnszrɫlmpbfv]ɛ", b)):
            kinds["е duro (palavra estrangeira)"] += 1
        else:
            kinds["outro"] += 1
    print(f"{n} lemas comparados ({nostress} sem tônica marcada ficaram de fora)")
    print(f"idênticos ao Wiktionary: {exact} ({100 * exact / n:.1f}%)")
    print(f"idênticos ignorando consoante longa (ː): {exact + loose} ({100 * (exact + loose) / n:.1f}%)")
    print(f"diferença média nos que divergem: {100 * dist / max(len(errors), 1):.1f}% dos caracteres")
    for k, v in kinds.most_common():
        print(f"  {k}: {v}")
    random.seed(1)
    for s, g, r in random.sample(errors, min(show, len(errors))):
        print(f"  {s:24} nosso {g:28} wiktionary {r}")


if __name__ == "__main__":
    args = [a for a in sys.argv[1:] if not a.startswith("--")]
    show = 40
    if "--erros" in sys.argv:
        show = int(sys.argv[sys.argv.index("--erros") + 1])
        args = [a for a in args if a != str(show)]
    _compare(args[0] if args else "dict-out/leitor-dict.sqlite", show)
