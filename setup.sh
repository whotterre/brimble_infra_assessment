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

need_install=0

for cmd in git curl docker unzip; do
   if ! command -v "$cmd" >/dev/null 2>&1; then
      need_install=1
      break
   fi
done

if [ "$need_install" -eq 1 ]; then
   echo "Some tooling is missing. Installing required dependencies..."
   if command -v apt-get >/dev/null 2>&1; then
      $SUDO apt-get update
      $SUDO apt-get install -y git curl ca-certificates docker.io unzip
   elif command -v apk >/dev/null 2>&1; then
      $SUDO apk update
      $SUDO apk add --no-cache git curl ca-certificates bash docker-cli unzip
   else
      echo "Unsupported package manager. Install git, curl, docker, and unzip manually."
      exit 1
   fi
else
   echo "Core tooling already present. Skipping package install."
fi

# Ensure git is installed.
if ! command -v git >/dev/null 2>&1; then
    echo "Git install failed."
    exit 1
else
   echo "Git already installed: $(git --version)"
fi

if ! command -v docker >/dev/null 2>&1; then
   echo "Docker CLI install failed."
   exit 1
else
   echo "Docker CLI installed: $(docker --version)"
fi

# Install Railpack only if missing.
if ! command -v railpack >/dev/null 2>&1; then
   echo "Railpack not found. Installing..."
   curl -sSL https://railpack.com/install.sh | sh
else
   echo "Railpack already installed: $(railpack --version 2>/dev/null || echo 'version unavailable')"
fi

echo "All done!"




