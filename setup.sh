#!/usr/bin/env bash

set -euo pipefail

SUDO=""
if [ "$(id -u)" -ne 0 ]; then
   if command -v sudo >/dev/null 2>&1; then
      SUDO="sudo"
   else
      echo "sudo is required when not running as root."
      exit 1
   fi
fi

echo "Setting stuff up..."

echo "Updating repos..."
if command -v apt-get >/dev/null 2>&1; then
   $SUDO apt-get update
   $SUDO apt-get install -y git curl ca-certificates
elif command -v apk >/dev/null 2>&1; then
   $SUDO apk update
   $SUDO apk add --no-cache git curl ca-certificates bash
else
   echo "Unsupported package manager. Install git and curl manually."
   exit 1
fi

# Ensure git is installed.
if ! command -v git >/dev/null 2>&1; then
    echo "Git install failed."
    exit 1
else
   echo "Git already installed: $(git --version)"
fi

# Install Railpack
curl -sSL https://railpack.com/install.sh | sh
echo "All done!"




