# Journal (blog) API

No images anywhere. Post bodies are sanitized HTML (allow-list: h2, h3, p, strong, em, b, i, ul, ol, li, br, a, div.note).
Dates are ISO-8601 UTC strings. Errors: `{ "error": string }` (400 adds `details`), 404 for not found, 409 for duplicate slug.

## Public (no auth)

### GET /journal/categories
Only non-hidden categories, ordered by sortOrder.
```json
{ "categories": [ { "id": "…", "slug": "beginners-guides", "name": "Beginner's Guides" } ] }
```

### GET /journal/posts?category=<slug>&page=<n>
- `category` optional (omit = all). Unknown/hidden category slug returns an empty result.
- Only PUBLISHED posts with publishedAt <= now, in non-hidden categories, newest first.
- 12 posts per page; `page` starts at 1.
- `latest` = newest post of the selection, only on page 1 (otherwise `null`); it is NOT repeated in `items`.
  `items` = 12 posts per page excluding `latest`: page 1 = posts #2-#13 (newest first), page 2 = #14-#25, etc.
- `total` = total posts in the selection (including latest). `hasMore` = more items exist after this page.
```json
{
  "latest": Post | null,
  "items": [ Post ],
  "total": 27,
  "page": 1,
  "pageSize": 12,
  "hasMore": true
}
```
Post (list card):
```json
{ "slug": "…", "title": "…", "summary": "…", "publishedAt": "2026-12-28T00:00:00.000Z",
  "category": { "slug": "…", "name": "…" } }
```

### GET /journal/posts/:slug
Draft, scheduled (future date), or hidden-category posts return 404 `{ "error": "Post not found" }`.
```json
{
  "post": { "slug", "title", "summary", "body": "<p>…</p>", "metaDescription": "…",
            "publishedAt": "…", "updatedAt": "…", "category": { "slug", "name" } },
  "readNext": [ Post, Post ]
}
```
`readNext`: up to 2 other posts from the same category, topped up with the latest other posts. `metaDescription` is "" when unset (frontend should fall back to summary).

## Admin (AdminGuard, admin cookie)

### GET /admin/journal/posts?status=all|published|scheduled|draft&q=<title search>
```json
{
  "counts": { "all": 5, "published": 2, "scheduled": 1, "draft": 2 },
  "posts": [ AdminPostRow ]
}
```
Counts ignore `status` and `q` (always overall). AdminPostRow:
```json
{ "id": "…", "slug": "…", "title": "…", "status": "DRAFT|PUBLISHED",
  "displayStatus": "draft|published|scheduled", "publishedAt": "…", "updatedAt": "…",
  "category": { "id": "…", "slug": "…", "name": "…", "hidden": false } }
```
Ordered by publishedAt desc.

### GET /admin/journal/posts/:id
```json
{ "post": { "id", "slug", "title", "summary", "body", "categoryId", "status", "displayStatus",
            "publishedAt", "metaDescription", "createdAt", "updatedAt",
            "category": { "id", "slug", "name", "hidden" } } }
```

### POST /admin/journal/posts
Body: `{ title (req), summary?, body?, categoryId (req), status? "DRAFT"|"PUBLISHED" (default DRAFT), publishedAt? (ISO; default now), slug? (default slugify(title)), metaDescription? }`
Returns `{ "post": <same as GET :id> }` (201). 409 `{error}` if slug exists. Publishing needs non-empty summary and body (400).
Scheduled = status PUBLISHED with future publishedAt.

### PATCH /admin/journal/posts/:id
Any subset of the POST fields. Returns `{ "post": … }`.

### DELETE /admin/journal/posts/:id
`{ "ok": true }`

### GET /admin/journal/categories
```json
{ "categories": [ { "id", "slug", "name", "hidden", "sortOrder", "posts": 3 } ] }
```
### POST /admin/journal/categories
Body `{ name, hidden?, sortOrder? }` -> `{ "category": {…same row} }`; 409 on duplicate slug.
### PATCH /admin/journal/categories/:id
Body `{ name?, hidden?, sortOrder? }` (slug never changes) -> `{ "category": {…} }`. No delete.
