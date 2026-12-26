#!/bin/bash
cd "$(dirname "$0")" || exit 1
(sleep 1; open "http://localhost:${PORT:-8766}") &
exec python3 server.py
