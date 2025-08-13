FROM node:20-slim

# Minimal packages Chromium needs + common fonts (Latin, CJK, emoji)
RUN apt-get update && apt-get install -y \
    dumb-init \
    ca-certificates \
    fonts-noto \
    fonts-noto-cjk \
    fonts-noto-color-emoji \
    libatk-bridge2.0-0 libnss3 libx11-6 libx11-xcb1 libxcb1 libxcomposite1 \
    libxcursor1 libxdamage1 libxext6 libxfixes3 libxrandr2 libgbm1 libgtk-3-0 \
    libpango-1.0-0 libcups2 libxshmfence1 wget \
 && rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY package.json package-lock.json* ./
RUN npm ci --omit=dev
COPY . .

ENV NODE_ENV=production
ENV PUPPETEER_DISABLE_HEADLESS_WARNING=true

EXPOSE 3004
ENTRYPOINT ["dumb-init", "--"]
CMD ["npm", "start"]
