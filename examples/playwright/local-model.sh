#!/usr/bin/env bash
# Optional CPU inference for the public checkout example. No external inference service.
set -euo pipefail
cd "$(mktemp -d)"
fetch() {
  curl --proto '=https' --proto-redir '=https' --fail --location --silent --show-error \
    --retry 2 --max-time 180 "$1" -o "$2"
  echo "$3  $2" | sha256sum --check
}
fetch https://github.com/ggml-org/llama.cpp/releases/download/b7950/llama-b7950-bin-ubuntu-x64.tar.gz \
  server.tar.gz a163f7fbfed56b46c0a91f03b0bcf6b1fd14fbe70f36f1d2edd89a2c33e14c2d
tar -xzf server.tar.gz
fetch https://huggingface.co/Qwen/Qwen2.5-1.5B-Instruct-GGUF/resolve/91cad51170dc346986eccefdc2dd33a9da36ead9/qwen2.5-1.5b-instruct-q4_k_m.gguf \
  model.gguf 6a1a2eb6d15622bf3c96857206351ba97e1af16c30d7a74ee38970e434e9407e
bin=$(find . -type f -name llama-server -print -quit)
test -n "$bin"
LD_LIBRARY_PATH="$(dirname "$bin")" "$bin" -m model.gguf --alias local-qwen --host 127.0.0.1 \
  --port 8080 -c 8192 -t 3 -np 1 -n 600 --no-warmup >server.log 2>&1 &
pid=$!
for i in {1..60}; do
  kill -0 "$pid" || { echo "Inference server exited"; exit 1; }
  if curl -fs http://127.0.0.1:8080/health >/dev/null; then exit 0; fi
  sleep 1
done
exit 1
