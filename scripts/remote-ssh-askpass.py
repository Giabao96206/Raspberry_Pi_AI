#!/usr/bin/python3
"""OpenSSH password input without command-line secrets or terminal logging."""
import os
import sys

if len(sys.argv) == 2 and "password" in sys.argv[1].lower():
    sys.stdout.write(os.environ.get("PASS_WIN", ""))
else:
    sys.exit(1)
