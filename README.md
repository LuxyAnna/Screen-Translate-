# Node.js + React

Dự án full-stack gồm:

- **server/** — API Express (port 3001)
- **client/** — React + Vite (port 5173)

## Cài đặt

```bash
cd node-react-app
npm install
npm install --prefix server
npm install --prefix client
```

## Chạy development

```bash
npm run dev
```

Mở trình duyệt: http://localhost:5173

## Scripts

| Lệnh | Mô tả |
|------|--------|
| `npm run dev` | Chạy cả server và client |
| `npm run build` | Build frontend production |
| `npm run start` | Chạy server production |

## API

- `GET /api/health` — Kiểm tra server
- `GET /api/hello` — Tin nhắn mẫu từ backend
