#!/usr/bin/env python3
"""Download a public Gemini share page and extract its code artifacts.

Used once to import the shared Flex Printing Shop HTML app into the project.
The extracted files are written to gemini-import/ for review.
"""
import json
import os
import re
import urllib.request

URL = "https://gemini.google.com/share/f6c00b9f4821788dd04791f7882e1018?skid=f4af7f18-5418-42ed-9735-f3cb926327fa"
OUT_DIR = "gemini-import"

CANDIDATES = [
    ("android-chrome", "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36"),
    ("desktop-chrome", "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"),
    ("googlebot", "Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)"),
]


def fetch(url: str, ua: str) -> str:
    req = urllib.request.Request(
        url,
        headers={
            "User-Agent": ua,
            "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
            "Accept-Language": "en-GB,en;q=0.9,ur;q=0.8",
        },
    )
    with urllib.request.urlopen(req, timeout=150) as resp:
        return resp.read().decode("utf-8", "replace")


def markers(html: str) -> str:
    title_match = re.search(r"<title[^>]*>(.*?)</title>", html, re.S)
    title = title_match.group(1).strip()[:60] if title_match else ""
    return (
        f"len={len(html)} title={title!r} codeArtifact={html.count('codeImmersiveArtifact')} "
        f"sharedConv={html.count('sharedConversation')} events={html.count('events')}"
    )


def decode_js_string(s: str, i: int):
    """Decode a JS/JSON string literal starting at the opening quote s[i]."""
    if s[i] != '"':
        raise ValueError("not a string")
    out = []
    i += 1
    while i < len(s):
        c = s[i]
        if c == '"':
            return "".join(out), i + 1
        if c == "\\":
            if i + 1 >= len(s):
                break
            n = s[i + 1]
            if n in '"\\/':
                out.append(n)
                i += 2
            elif n == "n":
                out.append("\n")
                i += 2
            elif n == "t":
                out.append("\t")
                i += 2
            elif n == "r":
                out.append("\r")
                i += 2
            elif n == "b":
                out.append("\b")
                i += 2
            elif n == "f":
                out.append("\f")
                i += 2
            elif n == "u" and i + 6 <= len(s):
                cp = int(s[i + 2:i + 6], 16)
                i += 6
                if 0xD800 <= cp <= 0xDBFF and s[i:i + 2] == "\\u" and i + 6 <= len(s):
                    lo = int(s[i + 2:i + 6], 16)
                    if 0xDC00 <= lo <= 0xDFFF:
                        cp = 0x10000 + ((cp - 0xD800) << 10) + (lo - 0xDC00)
                        i += 6
                out.append(chr(cp))
            elif n == "x" and i + 4 <= len(s):
                out.append(chr(int(s[i + 2:i + 4], 16)))
                i += 4
            else:
                out.append(n)
                i += 2
            continue
        out.append(c)
        i += 1
    raise ValueError("unterminated string")


def tolerant_json_loads(text: str):
    """json.loads that also accepts JS-style \\xHH escapes and raw control characters."""
    try:
        return json.loads(text, strict=False)
    except Exception:
        fixed = re.sub(r"\\x([0-9a-fA-F]{2})", r"\\u00\1", text)
        return json.loads(fixed, strict=False)


def add_artifact(sink: dict, art_id: str, code: str) -> None:
    if not code or len(code) < 50:
        return
    key = (art_id, len(code), code[:80], code[-40:])
    if key in sink["keys"]:
        return
    sink["keys"].add(key)
    sink["artifacts"].append({"id": art_id, "code": code})


def add_query(sink: dict, text: str) -> None:
    if text and text not in sink["queries"]:
        sink["queries"].append(text)


def walk(obj, sink: dict) -> None:
    if isinstance(obj, dict):
        art = obj.get("codeImmersiveArtifact")
        if isinstance(art, dict) and isinstance(art.get("code"), str):
            art_id = str(obj.get("artifactId") or art.get("artifactId") or f"artifact-{len(sink['artifacts']) + 1}")
            add_artifact(sink, art_id, art["code"])
        chip = obj.get("immersiveEntryChip")
        if isinstance(chip, dict) and chip.get("title"):
            title = [str(chip.get("artifactId", "")), str(chip.get("title"))]
            if title not in sink["titles"]:
                sink["titles"].append(title)
        req = obj.get("request")
        if isinstance(req, dict):
            q = req.get("query")
            if isinstance(q, dict) and isinstance(q.get("text"), str):
                add_query(sink, q["text"])
        for value in obj.values():
            walk(value, sink)
    elif isinstance(obj, list):
        for value in obj:
            walk(value, sink)
    elif isinstance(obj, str):
        if "codeImmersiveArtifact" in obj or '"request"' in obj:
            s = obj.strip()
            if s[:1] in "{[":
                try:
                    walk(tolerant_json_loads(s), sink)
                except Exception as exc:
                    if len(sink.setdefault("errors", [])) < 8:
                        sink["errors"].append(f"string json failed len={len(s)}: {type(exc).__name__}: {str(exc)[:150]}")
                    regex_artifacts(s, sink)


def regex_artifacts(text: str, sink: dict) -> None:
    for m in re.finditer(r'"code"\s*:\s*"', text):
        try:
            value, _ = decode_js_string(text, m.end() - 1)
        except Exception:
            continue
        head = value[:300]
        if "<" not in head and not value.lstrip().startswith("```"):
            continue
        pre = text[max(0, m.start() - 4000):m.start()]
        ids = re.findall(r'"artifactId"\s*:\s*"([^"]+)"', pre)
        add_artifact(sink, ids[-1] if ids else "artifact-regex", value)
    for m in re.finditer(r'"query"\s*:\s*\{', text):
        chunk = text[m.end():m.end() + 2500]
        tm = re.search(r'"text"\s*:\s*"', chunk)
        if not tm:
            continue
        try:
            q, _ = decode_js_string(chunk, tm.end() - 1)
        except Exception:
            continue
        if len(q) < 2000:
            add_query(sink, q)


def strip_fences(code: str):
    body = code
    fenced = False
    m = re.match(r"\s*```[A-Za-z0-9_+-]*\r?\n", body)
    if m:
        fenced = True
        body = body[m.end():]
    if fenced and body.rstrip().endswith("```"):
        body = body.rstrip()[:-3]
    return body, fenced


def main() -> None:
    os.makedirs(OUT_DIR, exist_ok=True)
    diag_lines = []
    best_name = ""
    best_html = ""
    import time

    attempts = 0
    while attempts < 9 and best_html.count("codeImmersiveArtifact") == 0:
        for name, ua in CANDIDATES:
            attempts += 1
            if attempts > 9:
                break
            try:
                candidate = fetch(URL, ua)
            except Exception as exc:
                diag_lines.append(f"{name} try {attempts}: fetch failed: {type(exc).__name__} {exc}")
                continue
            diag_lines.append(f"{name} try {attempts}: {markers(candidate)}")
            print("candidate", name, "try", attempts, markers(candidate))
            score = (candidate.count("codeImmersiveArtifact"), len(candidate))
            best_score = (best_html.count("codeImmersiveArtifact"), len(best_html))
            if not best_html or score > best_score:
                best_html = candidate
                best_name = name
            if candidate.count("codeImmersiveArtifact") > 0:
                break
        if best_html.count("codeImmersiveArtifact") == 0:
            time.sleep(2)

    html = best_html
    sink = {"artifacts": [], "queries": [], "titles": [], "keys": set()}
    errors = []

    blocks = []
    for m in re.finditer(r"<script\b[^>]*>", html):
        start = m.end()
        end = html.find("</script>", start)
        if end == -1:
            continue
        block = html[start:end]
        if "codeImmersiveArtifact" in block or "sharedConversation" in block:
            blocks.append(block)
    if not blocks:
        blocks = [html]
    print("candidate script blocks:", [len(b) for b in blocks])

    for block in blocks:
        try:
            walk(tolerant_json_loads(block), sink)
        except Exception as exc:
            errors.append(f"script json error: {type(exc).__name__}: {str(exc)[:200]}")
            count = 0
            for m in re.finditer(r'"chunk"\s*:\s*"', block):
                try:
                    chunk, _ = decode_js_string(block, m.end() - 1)
                except Exception as inner:
                    errors.append(f"chunk decode failed at {m.start()}: {inner}")
                    continue
                try:
                    walk(tolerant_json_loads(chunk), sink)
                except Exception as inner:
                    if count < 3:
                        errors.append(f"chunk json failed len={len(chunk)}: {type(inner).__name__}: {str(inner)[:200]}")
                    regex_artifacts(chunk, sink)
                count += 1
            regex_artifacts(block, sink)
    errors.extend(sink.get("errors", []))
    if not sink["artifacts"]:
        regex_artifacts(html, sink)

    lines = [f"page characters: {len(html)} (chosen {best_name})", "candidates:"] + ["  " + d for d in diag_lines]
    lines += [f"errors ({len(errors)}):"] + ["  " + e for e in errors[:10]]
    lines += [f"titles: {sink['titles']}", f"queries ({len(sink['queries'])}):"]
    for i, q in enumerate(sink["queries"], 1):
        lines.append(f"  {i}. {q[:400]}")

    artifacts = sink["artifacts"]
    lines.append(f"artifacts ({len(artifacts)}):")
    meta = []
    for i, art in enumerate(artifacts, 1):
        body, fenced = strip_fences(art["code"])
        name = re.sub(r"[^A-Za-z0-9_.-]+", "_", art["id"]).strip("_") or f"artifact-{i}"
        if not name.lower().endswith(".html"):
            name += ".html"
        path = os.path.join(OUT_DIR, f"{i:02d}-{name}")
        with open(path, "w", encoding="utf-8") as f:
            f.write(body)
        meta.append({
            "index": i,
            "id": art["id"],
            "path": path,
            "characters": len(body),
            "lines": body.count("\n") + 1,
            "fenced": fenced,
        })
        lines.append(f"  #{i} {path} chars={len(body)} lines={body.count(chr(10)) + 1} fenced={fenced}")
        lines.append("    start: " + repr(body[:120]))
        lines.append("    end:   " + repr(body[-80:]))

    with open(os.path.join(OUT_DIR, "summary.txt"), "w", encoding="utf-8") as f:
        f.write("\n".join(lines) + "\n")
    with open(os.path.join(OUT_DIR, "summary.json"), "w", encoding="utf-8") as f:
        json.dump({"queries": sink["queries"], "titles": sink["titles"], "artifacts": meta}, f, ensure_ascii=False, indent=2)
    print("\n".join(lines))


if __name__ == "__main__":
    main()
