"""Read UTF-8 text from stdin and return character and line counts."""
import json
import sys

text = sys.stdin.read()
print(json.dumps({"characters": len(text), "lines": len(text.splitlines())}))
