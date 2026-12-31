# Etapa 1: Build da versão Web (Painel CRM + Loja Pública /c/:slug)
FROM node:22-alpine AS builder
WORKDIR /app

COPY package*.json ./
RUN npm ci

COPY . .

# Aceita variáveis por --build-arg OU pelo arquivo .env no diretório.
ARG VITE_API_URL
ARG VITE_SITE_URL
ARG VITE_STORE_URL

RUN npm run build:web

# Etapa 2: Servir arquivos estáticos com Nginx
FROM nginx:alpine
COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=builder /app/dist-web /usr/share/nginx/html
EXPOSE 80
CMD ["nginx", "-g", "daemon off;"]
