#!/bin/bash
cd "$(dirname "$0")"
command -v node >/dev/null || { echo "Node.js is not installed. Get it from https://nodejs.org"; read -r; exit 1; }
(sleep 1; open http://localhost:8090/) &
node server.js
