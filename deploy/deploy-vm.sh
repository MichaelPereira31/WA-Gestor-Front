#!/usr/bin/env bash
# Deploy rápido do Painel Web + Loja Pública (/c/:slug) para a VM sem rodar Node/Vite na VM.
# Compila dist-web/ localmente (~6s), empacota em nginx:alpine e envia por SSH para o Docker da VM.
#
# Uso:
#   ./deploy/deploy-vm.sh <usuario@ip_da_vm> [porta_na_vm] [caminho_chave_ssh]
# Exemplo:
#   ./deploy/deploy-vm.sh opc@163.176.130.9 3000 ~/Downloads/chave.key

set -euo pipefail

VM_HOST="${1:-}"
WEB_PORT="${2:-3000}"
SSH_KEY="${3:-}"
IMAGE_NAME="wa-gestor-web:prod"
CONTAINER_NAME="wa-gestor-web"

if [[ -z "$VM_HOST" ]]; then
  echo "Uso: $0 <usuario@ip_da_vm> [porta_na_vm] [caminho_chave_ssh]"
  echo "Ex.: $0 opc@163.176.130.9 3000 ~/.ssh/chave.key"
  exit 1
fi

SSH_OPTS=(-o StrictHostKeyChecking=accept-new)
if [[ -n "$SSH_KEY" ]]; then
  SSH_OPTS+=(-i "$SSH_KEY")
fi

ROOT_DIR="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT_DIR"

echo "==> 1/4 Verificando arquitetura e Docker da VM ($VM_HOST)..."
VM_INFO="$(ssh "${SSH_OPTS[@]}" "$VM_HOST" '
  arch=$(uname -m)
  if docker ps >/dev/null 2>&1; then dcmd="docker"; else dcmd="sudo docker"; fi
  echo "$arch|$dcmd"
')"
VM_ARCH_RAW="${VM_INFO%%|*}"
VM_DOCKER="${VM_INFO#*|}"
case "$VM_ARCH_RAW" in
  x86_64|amd64)  PLATFORM="linux/amd64" ;;
  aarch64|arm64) PLATFORM="linux/arm64" ;;
  *) echo "Arquitetura não suportada na VM: $VM_ARCH_RAW"; exit 1 ;;
esac
echo "    VM: $VM_ARCH_RAW ($PLATFORM) · comando: $VM_DOCKER"

echo "==> 2/4 Compilando dist-web/ e landing page localmente..."
npm run build:web

LANDING_DIR="${LANDING_DIR:-$ROOT_DIR/../wa-gestor-landing}"
HAS_LANDING=0
if [[ -f "$LANDING_DIR/package.json" ]]; then
  echo "    Compilando landing page em $LANDING_DIR..."
  npm --prefix "$LANDING_DIR" run build
  HAS_LANDING=1
else
  echo "    Aviso: pasta da landing ($LANDING_DIR) não encontrada; subindo apenas o painel web."
fi

echo "==> 3/4 Montando imagem nginx:alpine ($IMAGE_NAME)..."
TMP_CTX="$(mktemp -d)"
trap 'rm -rf "$TMP_CTX"' EXIT
cp -r dist-web "$TMP_CTX/dist-web"
mkdir -p "$TMP_CTX/landing"
if [[ "$HAS_LANDING" -eq 1 ]]; then
  cp -r "$LANDING_DIR/dist/." "$TMP_CTX/landing/"
fi
cp nginx.conf "$TMP_CTX/nginx.conf"

cat > "$TMP_CTX/Dockerfile" <<'EOF'
FROM nginx:alpine
COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY dist-web /usr/share/nginx/html
COPY landing /usr/share/nginx/landing
EXPOSE 80
CMD ["nginx", "-g", "daemon off;"]
EOF

DOCKER_BUILDKIT=0 docker build --platform "$PLATFORM" -t "$IMAGE_NAME" "$TMP_CTX"

echo "==> 4/4 Enviando imagem e subindo $CONTAINER_NAME na porta $WEB_PORT..."
docker save "$IMAGE_NAME" | gzip -c | ssh "${SSH_OPTS[@]}" "$VM_HOST" "gunzip | $VM_DOCKER load"

ssh "${SSH_OPTS[@]}" "$VM_HOST" "
  set -e
  $VM_DOCKER rm -f $CONTAINER_NAME >/dev/null 2>&1 || true
  $VM_DOCKER run -d \
    --name $CONTAINER_NAME \
    --restart unless-stopped \
    -p $WEB_PORT:80 \
    $IMAGE_NAME
  $VM_DOCKER ps --filter name=$CONTAINER_NAME
"

VM_IP="${VM_HOST#*@}"
echo ""
echo "Pronto! Site + Painel Web / Loja Pública no ar em: http://$VM_IP:$WEB_PORT"
echo "  - Landing page:        http://$VM_IP:$WEB_PORT/"
echo "  - Login / Painel Web:  http://$VM_IP:$WEB_PORT/app"
echo "  - Catálogo público:    http://$VM_IP:$WEB_PORT/c/teste"
echo "  - Agendamento público: http://$VM_IP:$WEB_PORT/agendar/teste"
echo "Lembre-se de liberar a porta $WEB_PORT no firewall/Security List da VM e incluir http://$VM_IP:$WEB_PORT em CORS_ALLOWED_ORIGINS na API (para o painel web logado)."
