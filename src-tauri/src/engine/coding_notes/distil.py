"""Offline DistilBERT experiment. See README.md for the two commands."""

import argparse
import json
import statistics
import time
from pathlib import Path

import torch
from transformers import DistilBertForSequenceClassification, DistilBertTokenizerFast

HERE = Path(__file__).parent
torch.set_num_threads(2)


def train(base, output):
    torch.manual_seed(42)
    lines, labels = [], []
    for label, name in enumerate(("keep", "titles")):
        for prefix in ("", "extra_"):
            examples = (HERE / f"{prefix}{name}.txt").read_text().splitlines()
            lines.extend(examples)
            labels.extend([label] * len(examples))
    seen = {line.casefold() for line in lines}
    assert len(seen) == len(lines)
    for source in ("public", "handwritten", "willison"):
        for key, _, block in json.loads((HERE / f"{source}.json").read_text()):
            assert block.splitlines()[0].strip().casefold() not in seen, key

    tokenizer = DistilBertTokenizerFast.from_pretrained(base, local_files_only=True)
    model = DistilBertForSequenceClassification.from_pretrained(
        base, local_files_only=True, use_safetensors=True,
        id2label={0: "KEEP", 1: "HEADING"}, label2id={"KEEP": 0, "HEADING": 1},
    )
    model.train()
    inputs = tokenizer(lines, padding=True, return_tensors="pt")
    targets = torch.tensor(labels)
    optimizer = torch.optim.AdamW(model.parameters(), lr=3e-5)
    for epoch in range(3):
        total = 0.0
        for idx in torch.randperm(len(lines)).split(16):
            optimizer.zero_grad(set_to_none=True)
            batch = {key: tensor[idx] for key, tensor in inputs.items()}
            loss = model(**batch, labels=targets[idx]).loss
            loss.backward()
            torch.nn.utils.clip_grad_norm_(model.parameters(), 1.0)
            optimizer.step()
            total += loss.item() * len(idx)
        print(epoch + 1, total / len(lines), flush=True)
    model.save_pretrained(output, safe_serialization=True)
    tokenizer.save_pretrained(output)


@torch.inference_mode()
def predict(output, cases):
    rows = json.loads(cases.read_text())
    start = time.perf_counter()
    tokenizer = DistilBertTokenizerFast.from_pretrained(output, local_files_only=True)
    model = DistilBertForSequenceClassification.from_pretrained(
        output, local_files_only=True, use_safetensors=True
    ).eval()
    timings = []
    counts = {}
    for source, key, text, expected, eligible, instant in rows:
        hit = instant
        if eligible:
            if timings:
                start = time.perf_counter()
            batch = tokenizer(text.splitlines()[0], return_tensors="pt")
            hit = model(**batch).logits.argmax(dim=1).item() == 1
            timings.append(1000 * (time.perf_counter() - start))
        counts.setdefault(source, [0, 0])[int(expected)] += int(hit)
        if hit != expected:
            print(key, "false positive" if hit else "miss")
    print("promoted [KEEP, HEADING]", counts)
    print("calls, first ms, warm median ms", len(timings), timings[0],
          statistics.median(timings[1:]))


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("output", type=Path)
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--train", type=Path)
    mode.add_argument("--predict", type=Path)
    args = parser.parse_args()
    if args.train:
        train(args.train, args.output)
    else:
        predict(args.output, args.predict)
