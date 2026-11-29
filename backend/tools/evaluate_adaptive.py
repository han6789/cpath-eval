"""Evaluate an explicitly supplied scalar export; no database, .env or network access."""

import argparse
import json
from pathlib import Path
import sys

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from app.algorithms.adaptive_evaluation import (  # noqa: E402
    MAX_INPUT_BYTES,
    EvaluationInputError,
    evaluate,
    load_input,
)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("input", type=Path, help="Curated JSON, schema adaptive-evaluation.v1")
    parser.add_argument("--output", type=Path, help="New aggregate JSON file; existing files are never overwritten")
    args = parser.parse_args()
    try:
        with args.input.open("rb") as stream:
            content = stream.read(MAX_INPUT_BYTES + 1)
        if len(content) > MAX_INPUT_BYTES:
            raise EvaluationInputError("input exceeds 32 MiB")
        data = load_input(content.decode("utf-8"))
        result = json.dumps(evaluate(data), ensure_ascii=False, indent=2, allow_nan=False) + "\n"
        if args.output:
            with args.output.open("x", encoding="utf-8", newline="\n") as stream:
                stream.write(result)
        else:
            print(result, end="")
    except (OSError, UnicodeError):
        parser.exit(2, "Cannot read input or create a new report; check paths, encoding and permissions.\n")
    except EvaluationInputError as error:
        parser.exit(2, f"Invalid evaluation input: {error}\n")


if __name__ == "__main__":
    main()
