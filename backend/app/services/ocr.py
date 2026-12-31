"""The words in a screenshot, read by PaddleOCR as Abhilekh does it: the same packages, model and settings.
Run as a program of its own (services/extraction.py starts it), because Paddle in the backend's process would hold
up the website for seconds at a time and keep its memory:

    python ocr.py SCREENSHOT     the last line printed is JSON: [[x1, y1, x2, y2, text, score], ...]

Imports nothing from the app."""
import json
import os
import sys
from pathlib import Path

NOT_WORKING = 3  # exit code: the OCR itself is missing or broken, not the screenshot
MODEL = os.environ.get("OCR_MODEL") or "PP-OCRv6_medium"
MODEL_DIR = os.environ.get("OCR_MODEL_DIR", "")  # shared weights; a model not there is downloaded once


def _model(part: str) -> dict:
    name = f"{MODEL}_{part[:3]}"  # detection -> _det, recognition -> _rec
    folder = Path(MODEL_DIR) / name
    if MODEL_DIR and (folder / "inference.yml").is_file():
        return {f"text_{part}_model_name": name, f"text_{part}_model_dir": str(folder)}
    return {f"text_{part}_model_name": name}


def main(path: str):
    try:
        import numpy as np
        from paddleocr import PaddleOCR
        from PIL import Image

        engine = PaddleOCR(
            **_model("detection"), **_model("recognition"),
            use_doc_orientation_classify=False, use_doc_unwarping=False, use_textline_orientation=False,
            text_det_thresh=0.2, text_det_box_thresh=0.4, text_det_unclip_ratio=2.0,  # Abhilekh's, tried on real pages
            device="cpu", enable_mkldnn=False, cpu_threads=int(os.environ.get("OCR_CPU_THREADS") or 4))
    except Exception as e:  # not installed, weights missing
        print(f"{e.__class__.__name__}: {e}", file=sys.stderr)
        sys.exit(NOT_WORKING)
    grey = np.asarray(Image.open(path).convert("L"))
    found = []
    for page in engine.predict(np.stack([grey] * 3, axis=-1)) or []:
        for box, text, score in zip(page["rec_boxes"], page["rec_texts"], page["rec_scores"]):
            found.append([*(float(v) for v in box), text, float(score)])
    print("\n" + json.dumps(found))


if __name__ == "__main__":
    main(sys.argv[1])
