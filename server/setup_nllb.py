"""Baixa o NLLB-200 (600M, oficial da Meta) e converte para CTranslate2 int8.

Uso:  .venv/bin/python server/setup_nllb.py
Resultado: data/models/nllb-600m-int8 (~600 MB). O download original (~2,5 GB)
fica no cache do Hugging Face e pode ser apagado depois.
"""
from pathlib import Path

import ctranslate2
import transformers

NAME = "facebook/nllb-200-distilled-600M"
OUT = Path(__file__).resolve().parent.parent / "data" / "models" / "nllb-600m-int8"

if __name__ == "__main__":
    OUT.parent.mkdir(parents=True, exist_ok=True)
    print("Convertendo (carregando em float16 para poupar memória)…", flush=True)
    conv = ctranslate2.converters.TransformersConverter(
        NAME, load_as_float16=True, low_cpu_mem_usage=True)
    conv.convert(str(OUT), quantization="int8", force=True)
    transformers.AutoTokenizer.from_pretrained(NAME).save_pretrained(str(OUT))
    print("Pronto:", OUT, flush=True)
