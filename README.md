# Ratan Mandir — API (NestJS)

Backend for the Ratan Mandir storefront: catalog, auth (JWT cookies), checkout, Razorpay webhook,
GST tax invoices, admin-managed banners and image uploads (Cloudinary). PostgreSQL via Prisma.
The website lives in the separate **ratan-mandir-frontend** repo, which proxies `/api/*` to this service.

## Run locally
```bash
cp .env.example .env     # fill in DATABASE_URL, DATABASE_URL_UNPOOLED, SESSION_SECRET, ...
npm install              # also runs `prisma generate`
npx prisma migrate deploy
npm run start:dev        # http://localhost:4000
```
After changing code and running the compiled build (`npm start`), rebuild first: `npx nest build`.

## Deploy (Render)
`render.yaml` is a Blueprint: Render > New + > Blueprint > pick this repo, then fill in the secrets.
Build `npm ci --include=dev && npm run build`, start `npm run start:prod` (runs migrations, then the API).
`SESSION_SECRET` must be identical to the one set on the frontend (Vercel).

## Useful scripts
| Command | What it does |
|---|---|
| `npm run seed:banners` | Inserts the starter banners/announcement if the tables are empty |
| `npm run migrate:images` | Dry-run of moving local product images to Cloudinary (`-- --apply` to run). Set `FRONTEND_PUBLIC_DIR` to the frontend repo's `public` folder |
