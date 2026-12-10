"""The only LLM code in the app: read a screenshot, return the people in it. Nothing else."""
import base64
import json
import os
import urllib.error
import urllib.request
from dataclasses import dataclass

OLLAMA_BASE_URL = os.environ.get("OLLAMA_BASE_URL", "http://localhost:11434").rstrip("/")
OLLAMA_MODEL = os.environ.get("OLLAMA_MODEL", "qwen2.5vl:7b")
OLLAMA_TIMEOUT = float(os.environ.get("OLLAMA_TIMEOUT", "120"))

PROMPT = """This is a screenshot from LinkedIn. It may show one profile or a list of people (e.g. search results).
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
Set "unclear" to true if the image is blurry, cut off, or you are not sure you read it correctly."""

PLACEHOLDERS = {"john doe", "jane doe", "jane smith", "john smith"}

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
    """Ollama couldn't be reached / timed out / errored. Keep the upload pending and retry later."""


class BadOutput(Exception):
    """Ollama answered but not with usable JSON."""


@dataclass
class Person:
    name: str
    designation: str
    company: str


def extract(image: bytes) -> tuple[list[Person], bool]:
    body = json.dumps({
        "model": OLLAMA_MODEL,
        "messages": [{"role": "user", "content": PROMPT, "images": [base64.b64encode(image).decode()]}],
        "format": SCHEMA,
        "stream": False,
        "options": {"temperature": 0},
    }).encode()
    req = urllib.request.Request(f"{OLLAMA_BASE_URL}/api/chat", body, {"Content-Type": "application/json"})
    try:
        with urllib.request.urlopen(req, timeout=OLLAMA_TIMEOUT) as res:
            reply = json.load(res)
    except (urllib.error.URLError, TimeoutError, ConnectionError, json.JSONDecodeError) as e:
        raise LLMUnavailable(str(e)) from e
    return parse(reply.get("message", {}).get("content", ""))


def parse(content: str) -> tuple[list[Person], bool]:
    try:
        data = json.loads(content)
        people = [Person(*(str(p.get(k) or "").strip() for k in ("name", "designation", "company")))
                  for p in data["people"]]
        people = [p for p in people if p.name]
        unclear = bool(data.get("unclear"))
    except (ValueError, KeyError, TypeError, AttributeError) as e:
        raise BadOutput(f"Couldn't understand the reader's answer: {content[:200]!r}") from e
    names = [p.name.lower() for p in people]
    # When the model doesn't really see the image it makes up stock people (John Doe @ TechCorp) or
    # loops, listing the same people again. Treat that as a bad answer: retried, then left for the officer.
    # ponytail: a fixed list of stock names; extend it if the model invents others.
    if len(set(names)) < len(names) or PLACEHOLDERS & set(names):
        raise BadOutput("The reader listed people who aren't in the screenshot. Add them by hand if it keeps failing.")
    return people, unclear
