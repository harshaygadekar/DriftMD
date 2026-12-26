"""Frozen offline heading candidate. Only id is echoed; no text is generated."""

import argparse
import json
import re
import sys


FENCE = re.compile(r"^\s*(?:`{3,}|~{3,})")
LOG = re.compile(
    r"^(?:\d{4}-\d\d-\d\d|\d\d:\d\d|"
    r"(?:DEBUG|INFO|WARN(?:ING)?|ERROR|TRACE|FATAL|EXCEPTION)\b[: ]|"
    r"(?:Installing|Downloading|Resolving|Collecting|Processing) (?:dependencies|packages|metadata)$|"
    r"(?:Build (?:failed|succeeded)|Access denied|File not found|Permission denied|Connection refused)$)",
    re.I,
)
CODE = re.compile(
    r"^(?:import|from \S+ import|return|export|const|let|var|def|class|fn|func|"
    r"git|npm|pnpm|pip|sudo|cargo|docker|kubectl|cd|curl|brew|make)\s|"
    r"^(?i:SELECT .+ FROM|INSERT INTO|DELETE FROM|ALTER TABLE|CREATE TABLE|DROP TABLE|UPDATE .+ SET|"
    r"ORDER BY|GROUP BY|INNER JOIN|LEFT JOIN|FROM .+ IMPORT)\s|"
    r"\w\(|\w+_\w+",
)


def decide(text, before, after, probability):
    words = text.split()
    if not 2 <= len(words) <= 16 or len(text) > 120 or text.strip() != text:
        return False
    if not text[0].isalpha() or text.endswith((".", ":", ",", ";", "!", "…")):
        return False
    if re.search(r"[^\w '\-.,&+/()]|__|--|//", text.removesuffix("?")):
        return False
    if LOG.match(text) or CODE.search(text) or text.isupper():
        return False
    if any(LOG.match(x.strip()) for x in before[-1:] + after[:1]):
        return False

    # Two nonblank neighbors cannot establish the full Markdown fence state.
    last_fence = next((x.strip() for x in reversed(before) if FENCE.match(x)), None)
    following = after[0].strip() if after else ""
    example = bool(FENCE.match(following) and following not in ("```", "~~~"))
    if last_fence and (last_fence not in ("```", "~~~") or len(before) == 1):
        return False
    if any(x.strip() in ("```", "~~~") for x in after) and not example:
        return False

    if not text[0].isupper() or words[0] in {"I", "We", "It", "This", "Or", "But", "If", "You"}:
        return False
    titled = all(
        word[0].isupper() or word in {"and", "a", "an", "of", "the", "in", "for", "to", "&"}
        for word in words
    )
    if titled:
        return True
    if (not before and after) or (last_fence and example and not words[0].endswith(",")):
        return True
    if last_fence and before[-1].strip() == last_fence and following[:1].isupper():
        return True
    return probability(text) >= 0.95


def predict(rows, probability):
    return [
        {"id": row["id"], "heading": decide(row["text"], row["before"], row["after"], probability)}
        for row in rows
    ]


def load_model(path):
    import torch
    from transformers import DistilBertForSequenceClassification, DistilBertTokenizerFast

    torch.set_num_threads(2)
    tokenizer = DistilBertTokenizerFast.from_pretrained(path, local_files_only=True)
    model = DistilBertForSequenceClassification.from_pretrained(
        path, local_files_only=True, use_safetensors=True
    ).eval()
    if model.config.id2label != {0: "KEEP", 1: "HEADING"}:
        raise ValueError("Expected the DriftMD binary checkpoint")

    @torch.inference_mode()
    def probability(text):
        inputs = tokenizer(text, return_tensors="pt")
        return model(**inputs).logits.softmax(1)[0, 1].item()

    return probability


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("model")
    args = parser.parse_args()
    json.dump(predict(json.load(sys.stdin), load_model(args.model)), sys.stdout)
