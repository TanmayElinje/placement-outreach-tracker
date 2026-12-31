"""The only LLM code in the app: read a screenshot, return the people in it. Nothing else.
Two steps, as in Abhilekh: PaddleOCR (ocr.py) turns the screenshot into text, and Nemotron, a text-only model on
a vLLM server, picks the people out of it. The image itself never leaves the app."""
import json
import logging
import os
import re
import subprocess
import sys
import tempfile
from dataclasses import dataclass
from pathlib import Path

import httpx

from .ocr import NOT_WORKING

log = logging.getLogger(__name__)
READER_URL = os.environ.get("READER_URL", "http://127.0.0.1:8010").rstrip("/").removesuffix("/v1")
READER_MODEL = os.environ.get("READER_MODEL", "nemotron-batch")
READER_API_KEY = os.environ.get("READER_API_KEY", "")
READER_TIMEOUT = float(os.environ.get("READER_TIMEOUT") or 120)
OCR_PROGRAM = str(Path(__file__).with_name("ocr.py"))
OCR_TIMEOUT = 600  # seconds; the first run may download the model
MAX_CHARS = 12_000  # far more than one screenshot holds; keeps a request inside the model's context
# LinkedIn's buttons sit beside the headline, so they'd land in the middle of one that wraps onto a second line.
BUTTONS = {"connect", "message", "follow", "+ follow", "+follow", "following", "pending", "more"}
# The OCR often joins these to the name before them: "Karishma MahajanShe/Her".
PRONOUNS = re.compile(r"\(?(?:She|He|They)/(?:Her|Him|They|Them)(?:/\w+)?\)?")
# "Davinder, Vaishnav and 41 other mutual connections": real names, but not whom the screenshot is about.
MUTUAL = re.compile(r"^.*(?:\band\s+\d+\s+others?\b|\bother\s+mutual\b|\bmutual\s+connections?\b).*$", re.I | re.M)
# The line under a profile's headline: "Company + 1 more", "Company + 1 more · School" or "Company · School".
COMPANY_LINE = re.compile(
    r"^(.+?)\s*(?:\+\s*\d+\s+more\b|·.*(?:universit|institut|college|school|vidya|academy|\bI[IT]T\b)).*$", re.I | re.M)
LOW_SCORE = 0.8  # average OCR confidence (0 to 1) below which the officer is asked to check

PROMPT = """Below is the text of a screenshot from LinkedIn, read by OCR, top to bottom. Text side by side on
the screen is on one line, separated by " | ". A blank line is a gap on the screen. It may show one profile or a list
of people (e.g. search results). A long headline may carry on over the next lines:
read it whole. Ignore buttons, menus, ads, mutual connections, the phone's status bar and the viewer's own name.
List every person shown. For each person give:
- name: their full name
- designation: their current job title
- company: their current company
A headline like "Talent Acquisition Lead at Infosys" means designation "Talent Acquisition Lead", company "Infosys".
The company is only where they work now. Never use a school, college, university, institute they studied at, or a
location (city, state, country) as the company. On a profile, when the headline has no "at Company", the
company is on the line under the headline, which reads "Company · School" or "Company + 1 more · School"
(e.g. "Acme Analytics + 1 more · City University" means company "Acme Analytics"). Use that line.
If you cannot see their employer anywhere, use "".
Use "" for anything you cannot see. Do not guess or invent people.
Copy names and companies exactly as they are in the text. Leave out marks like "• 2nd" and "(She/Her)".
Set "unclear" to true if the text is garbled or cut off, or you are not sure who works where."""

SCHEMA = {
    "type": "object",
    "properties": {
        "people": {"type": "array", "items": {
            "type": "object",
            "properties": {k: {"type": "string"} for k in ("name", "designation", "company")},
            "required": ["name", "designation", "company"]}},
        "unclear": {"type": "boolean"},
    },
    "required": ["people", "unclear"],
}


class LLMUnavailable(Exception):
    """The model couldn't be reached / timed out / errored. Keep the upload pending and retry later."""


class BadOutput(Exception):
    """The model answered but not with usable JSON, or with people who aren't in the screenshot."""


@dataclass
class Person:
    name: str
    designation: str
    company: str


def ocr(image: bytes) -> list[list]:
    """The pieces of text in it: [x1, y1, x2, y2, text, score 0 to 1]. Read by ocr.py in a process of its own."""
    fd, path = tempfile.mkstemp()
    try:
        with os.fdopen(fd, "wb") as f:
            f.write(image)
        run = subprocess.run([sys.executable, OCR_PROGRAM, path], capture_output=True, encoding="utf-8",
                             errors="replace", timeout=OCR_TIMEOUT, env={**os.environ, "PYTHONIOENCODING": "utf-8"})
    except (OSError, subprocess.TimeoutExpired) as e:  # the machine's trouble, not the screenshot's: it waits
        raise LLMUnavailable(f"OCR: {e.__class__.__name__}") from e
    finally:
        os.unlink(path)
    if run.returncode == NOT_WORKING:
        raise LLMUnavailable(f"OCR isn't working (run setup again?): {run.stderr[-300:]}")
    if run.returncode:
        log.warning("OCR failed: %s", run.stderr[-500:])
        raise BadOutput("Couldn't read the text in this screenshot. Add the people by hand if it keeps failing.")
    return json.loads(run.stdout.strip().splitlines()[-1])


def layout(found: list) -> str:
    """OCR pieces -> lines: side by side joined with " | ", a blank line at each gap."""
    pieces = sorted((y1, y2, x1, text) for x1, y1, _, y2, text, _ in found
                    if text.strip() and text.strip().lower() not in BUTTONS)
    rows: list[list] = []
    for piece in pieces:
        top, bottom = piece[:2]
        # Same row: its middle is inside the first piece of the row.
        if rows and (top + bottom) / 2 < rows[-1][0][1]:
            rows[-1].append(piece)
        else:
            rows.append([piece])
    lines, last = [], None
    for row in rows:
        top, bottom = row[0][:2]
        if last is not None and top - last > bottom - top:
            lines.append("")
        lines.append(" | ".join(text for *_, text in sorted(row, key=lambda p: p[2])))
        last = bottom
    return "\n".join(lines)


def extract(image: bytes) -> tuple[list[Person], bool]:
    found = ocr(image)
    text = PRONOUNS.sub(" ", MUTUAL.sub("", layout(found)))[:MAX_CHARS].strip()
    if not text:
        return [], True
    score = sum(piece[-1] for piece in found) / len(found)
    people, unclear = parse(ask(text), text)
    if len(people) == 1 and not people[0].company and (line := COMPANY_LINE.search(text)):
        people[0].company = line[1]  # one profile, and the model missed the line that says it
    return people, unclear or score < LOW_SCORE


def ask(text: str) -> str:
    """The model's answer. The server is shared and has its own queue and key, so anything wrong between it and us
    is its trouble, not the screenshot's: the upload waits."""
    try:
        res = httpx.post(f"{READER_URL}/v1/chat/completions", timeout=READER_TIMEOUT,
                         headers={"Authorization": f"Bearer {READER_API_KEY}"} if READER_API_KEY else {},
                         json={
                             "model": READER_MODEL,
                             "messages": [{"role": "system", "content": PROMPT}, {"role": "user", "content": f"TEXT:\n{text}"}],
                             "temperature": 0,
                             "max_tokens": 2000,
                             "response_format": {"type": "json_schema", "json_schema": {"name": "people", "schema": SCHEMA}},
                             "chat_template_kwargs": {"enable_thinking": False},
                             "priority": 10,  # behind the server owner's own requests (0), as Abhilekh's are
                         })
        if res.status_code >= 400:
            raise LLMUnavailable(f"{READER_URL} answered {res.status_code}: {res.text[:200]}")
        return res.json()["choices"][0]["message"]["content"] or ""
    except (httpx.HTTPError, ValueError, KeyError, IndexError, TypeError) as e:
        raise LLMUnavailable(f"{READER_URL}: {e.__class__.__name__}: {e}") from e


def _squash(s: str) -> str:
    return re.sub(r"[\W_]+", "", s).casefold()


def parse(content: str, text: str) -> tuple[list[Person], bool]:
    """The model's answer, checked against the screenshot's text."""
    try:
        data = json.loads(content)
        people = [Person(*(str(p.get(k) or "").strip() for k in ("name", "designation", "company")))
                  for p in data["people"]]
        people = [p for p in people if p.name]
        unclear = bool(data.get("unclear"))
    except (ValueError, KeyError, TypeError, AttributeError) as e:
        raise BadOutput(f"Couldn't understand the reader's answer: {content[:200]!r}") from e
    names = [p.name.lower() for p in people]
    seen = _squash(text)

    def there(value: str) -> bool:  # word by word: the OCR may break a name over two lines, or drop a space
        return all(_squash(word) in seen for word in value.split())

    # Someone who isn't in the text was made up, and the same person twice is the model looping. Treat either as a
    # bad answer: retried, then left for the officer.
    if len(set(names)) < len(names) or not all(there(n) for n in names):
        raise BadOutput("The reader listed people who aren't in the screenshot. Add them by hand if it keeps failing.")
    for p in people:
        if not there(p.company):
            p.company, unclear = "", True
    return people, unclear
